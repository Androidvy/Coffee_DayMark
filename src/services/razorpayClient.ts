export interface RazorpayStatusResponse {
  configured: boolean;
  mode: "test" | "live" | null;
  keyId: string | null;
}

export interface VerifiedRazorpayPayment {
  verified: true;
  orderId: string;
  paymentId: string;
  status: string;
  method: string;
  amount: number;
  mode: "test" | "live";
}

interface RazorpayHandlerResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayFailureEvent {
  error?: {
    description?: string;
    reason?: string;
    code?: string;
  };
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, cb: (resp: RazorpayFailureEvent) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

let scriptPromise: Promise<void> | null = null;

export function loadRazorpayScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Razorpay Checkout is only available in the browser."));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }
  if (scriptPromise) {
    return scriptPromise;
  }
  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          scriptPromise = null;
          reject(new Error("Could not load Razorpay Checkout. Check your internet connection."));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("Could not load Razorpay Checkout. Check your internet connection."));
    };
    document.body.appendChild(script);
  });
  return scriptPromise;
}

export async function fetchRazorpayStatus(): Promise<RazorpayStatusResponse> {
  try {
    const resp = await fetch("/api/razorpay/status", {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!resp.ok) {
      return { configured: false, mode: null, keyId: null };
    }
    const contentType = resp.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      return { configured: false, mode: null, keyId: null };
    }
    const data = (await resp.json()) as Partial<RazorpayStatusResponse>;
    return {
      configured: Boolean(data.configured && data.keyId),
      mode: data.mode === "live" ? "live" : data.mode === "test" ? "test" : null,
      keyId: typeof data.keyId === "string" ? data.keyId : null,
    };
  } catch {
    return { configured: false, mode: null, keyId: null };
  }
}

export async function openRazorpayPaymentFlow(params: {
  idToken: string;
  amountInRupees: number;
  receipt: string;
  paymentOption: "upi" | "card";
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  description: string;
}): Promise<VerifiedRazorpayPayment> {
  const amountInPaise = Math.round(params.amountInRupees * 100);
  if (!Number.isFinite(amountInPaise) || amountInPaise < 100) {
    throw new Error("Order total must be at least ₹1 for online payment.");
  }

  // 1. Load Razorpay SDK and create server-side order in parallel
  const [, createResp] = await Promise.all([
    loadRazorpayScript(),
    fetch("/api/razorpay/create-order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        amountInPaise,
        receipt: params.receipt,
        paymentOption: params.paymentOption,
      }),
    }),
  ]);

  const created = (await createResp.json().catch(() => ({}))) as {
    orderId?: string;
    amount?: number;
    currency?: string;
    keyId?: string;
    mode?: "test" | "live";
    error?: string;
  };

  if (!createResp.ok || !created.orderId || !created.keyId) {
    throw new Error(
      created.error || "Unable to initiate Razorpay payment. Please try again."
    );
  }

  if (!window.Razorpay) {
    throw new Error("Razorpay Checkout failed to initialize. Please refresh and try again.");
  }

  const orderId = created.orderId;
  const expectedAmountInPaise = Number(created.amount ?? amountInPaise);

  // 2. Open Razorpay Checkout popup and verify HMAC signature server-side
  return new Promise<VerifiedRazorpayPayment>((resolve, reject) => {
    let settled = false;

    const rzp = new window.Razorpay!({
      key: created.keyId,
      amount: expectedAmountInPaise,
      currency: created.currency || "INR",
      name: "DAYMARK Specialty Coffee",
      description: params.description,
      order_id: orderId,
      prefill: {
        name: params.customerName,
        email: params.customerEmail,
        contact: params.customerPhone ? `+91${params.customerPhone.replace(/\D/g, "").slice(-10)}` : undefined,
      },
      notes: {
        receipt: params.receipt,
        preferredMethod: params.paymentOption,
      },
      theme: {
        color: "#243A30",
      },
      modal: {
        ondismiss: () => {
          if (settled) return;
          settled = true;
          reject(new Error("Payment was cancelled. Your details and bag are saved so you can try again."));
        },
      },
      handler: async (response: RazorpayHandlerResponse) => {
        if (settled) return;
        try {
          const verifyResp = await fetch("/api/razorpay/verify-payment", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${params.idToken}`,
            },
            body: JSON.stringify({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              expectedAmountInPaise,
            }),
          });
          const verified = (await verifyResp.json().catch(() => ({}))) as Partial<VerifiedRazorpayPayment> & {
            error?: string;
          };
          if (!verifyResp.ok || !verified.verified || !verified.paymentId || !verified.orderId) {
            settled = true;
            reject(
              new Error(
                verified.error ||
                  "Payment could not be verified. If any amount was debited, contact support with your payment ID."
              )
            );
            return;
          }
          settled = true;
          resolve({
            verified: true,
            orderId: verified.orderId,
            paymentId: verified.paymentId,
            status: verified.status || "captured",
            method: verified.method || params.paymentOption,
            amount: Number(verified.amount ?? expectedAmountInPaise),
            mode: verified.mode === "live" ? "live" : "test",
          });
        } catch {
          settled = true;
          reject(
            new Error(
              `Payment received (${response.razorpay_payment_id}), but verification timed out. Please contact support before paying again.`
            )
          );
        }
      },
    });

    rzp.on("payment.failed", (event: RazorpayFailureEvent) => {
      if (settled) return;
      settled = true;
      reject(
        new Error(
          event?.error?.description ||
            "Payment failed. Please try another method or retry."
        )
      );
    });

    rzp.open();
  });
}
