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
  paymentMethodDetail?: string;
  methodProvider?: string;
  transactionRef?: string;
  amount: number;
  mode: "test" | "live";
  orderConfirmedServerSide?: boolean;
  serverOrderOutcome?: string;
  serverOrderId?: string;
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
    metadata?: {
      payment_id?: string;
      order_id?: string;
    };
  };
}

export interface RazorpayLifecycleCallbacks {
  onAttemptCreated?: (info: {
    razorpayOrderId: string;
    amountInRupees: number;
    mode: "test" | "live";
    method: "UPI" | "Card";
  }) => Promise<string | void> | string | void;
  onAttemptFailed?: (info: {
    razorpayOrderId: string;
    paymentId?: string;
    failureReason: string;
    failureCode: string;
    rawGatewayStatus: "failed" | "cancelled";
    method?: string;
    paymentMethodDetail?: string;
    methodProvider?: string;
    transactionRef?: string;
  }) => Promise<void> | void;
  onAttemptPending?: (info: {
    razorpayOrderId: string;
    paymentId?: string;
    rawGatewayStatus: "pending" | "created";
    method?: string;
    paymentMethodDetail?: string;
    methodProvider?: string;
    transactionRef?: string;
  }) => Promise<void> | void;
  onPaymentSubmitted?: (info: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
    expectedAmountInPaise: number;
    mode: "test" | "live";
    paymentOption: "upi" | "card";
  }) => Promise<void> | void;
  onAttemptVerified?: (verified: VerifiedRazorpayPayment) => Promise<void> | void;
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

export interface RazorpayFlowError extends Error {
  paymentState?: "pending" | "failed" | "cancelled" | "submitted";
  paymentId?: string;
  razorpayOrderId?: string;
  razorpaySignature?: string;
}

function createRazorpayFlowError(
  message: string,
  state: "pending" | "failed" | "cancelled" | "submitted",
  meta?: { paymentId?: string; razorpayOrderId?: string; razorpaySignature?: string }
): RazorpayFlowError {
  const err = new Error(message) as RazorpayFlowError;
  err.paymentState = state;
  if (meta?.paymentId) err.paymentId = meta.paymentId;
  if (meta?.razorpayOrderId) err.razorpayOrderId = meta.razorpayOrderId;
  if (meta?.razorpaySignature) err.razorpaySignature = meta.razorpaySignature;
  return err;
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000
): Promise<{ resp: Response; data: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    return { resp, data };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function openRazorpayPaymentFlow(params: {
  idToken: string;
  getFreshIdToken?: () => Promise<string>;
  amountInRupees: number;
  receipt: string;
  paymentOption: "upi" | "card";
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  description: string;
  orderId?: string;
  orderNumber?: string;
  callbacks?: RazorpayLifecycleCallbacks;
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
        ...(params.orderId ? { orderId: params.orderId } : {}),
        ...(params.orderNumber ? { orderNumber: params.orderNumber } : {}),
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
  const mode: "test" | "live" = created.mode === "live" ? "live" : "test";
  const expectedAmountInPaise = Number(created.amount ?? amountInPaise);

  if (params.callbacks?.onAttemptCreated) {
    await Promise.resolve(
      params.callbacks.onAttemptCreated({
        razorpayOrderId: orderId,
        amountInRupees: Math.round(expectedAmountInPaise) / 100,
        mode,
        method: params.paymentOption === "card" ? "Card" : "UPI",
      })
    ).catch(() => undefined);
  }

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
          const msg = "Payment was cancelled. Your details and bag are saved so you can try again.";
          void Promise.resolve(
            params.callbacks?.onAttemptFailed?.({
              razorpayOrderId: orderId,
              failureReason: "Payment cancelled by customer before completion.",
              failureCode: "modal_dismissed",
              rawGatewayStatus: "cancelled",
              method: params.paymentOption === "card" ? "Card" : "UPI",
            })
          ).catch(() => undefined);
          reject(new Error(msg));
        },
      },
      handler: async (response: RazorpayHandlerResponse) => {
        if (settled) return;
        const rzpPaymentId = response.razorpay_payment_id;
        const rzpOrderId = response.razorpay_order_id || orderId;
        const rzpSignature = response.razorpay_signature || "";

        // Hand off immediately to the dedicated Payment Verification Loading Page
        // so the backend performs signature + authoritative Razorpay status checks there.
        if (params.callbacks?.onPaymentSubmitted) {
          settled = true;
          try {
            await Promise.resolve(
              params.callbacks.onPaymentSubmitted({
                razorpayOrderId: rzpOrderId,
                razorpayPaymentId: rzpPaymentId,
                razorpaySignature: rzpSignature,
                expectedAmountInPaise,
                mode,
                paymentOption: params.paymentOption,
              })
            );
          } catch {
            /* navigation handles verification */
          }
          reject(
            createRazorpayFlowError(
              "Redirecting to verify your payment...",
              "submitted",
              {
                paymentId: rzpPaymentId,
                razorpayOrderId: rzpOrderId,
                razorpaySignature: rzpSignature,
              }
            )
          );
          return;
        }

        let activeToken = params.idToken;
        const retryDelays = [700, 1600, 3000];
        let lastPendingMeta: {
          rawStatus: "created" | "pending";
          method?: string;
          paymentMethodDetail?: string;
          methodProvider?: string;
          transactionRef?: string;
        } = { rawStatus: "pending" };

        const attemptVerify = async (): Promise<VerifiedRazorpayPayment | "failed" | "pending"> => {
          for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
            try {
              const { resp: verifyResp, data } = await fetchJsonWithTimeout(
                "/api/razorpay/verify-payment",
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${activeToken}`,
                  },
                  body: JSON.stringify({
                    razorpay_order_id: rzpOrderId,
                    razorpay_payment_id: rzpPaymentId,
                    razorpay_signature: response.razorpay_signature,
                    expectedAmountInPaise,
                  }),
                },
                16_000
              );
              const verified = data as Partial<VerifiedRazorpayPayment> & {
                error?: string;
                pending?: boolean;
                retryable?: boolean;
                rawStatus?: string;
                failureReason?: string;
                failureCode?: string;
              };

              if (verifyResp.ok && verified.verified && verified.paymentId && verified.orderId) {
                return {
                  verified: true,
                  orderId: verified.orderId,
                  paymentId: verified.paymentId,
                  status: verified.status || "captured",
                  method: verified.method || params.paymentOption,
                  paymentMethodDetail: verified.paymentMethodDetail || "",
                  methodProvider: verified.methodProvider || "",
                  transactionRef: verified.transactionRef || "",
                  amount: Number(verified.amount ?? expectedAmountInPaise),
                  mode: verified.mode === "live" ? "live" : "test",
                  orderConfirmedServerSide: Boolean(verified.orderConfirmedServerSide),
                  serverOrderOutcome: typeof verified.serverOrderOutcome === "string" ? verified.serverOrderOutcome : undefined,
                  serverOrderId: typeof verified.serverOrderId === "string" ? verified.serverOrderId : undefined,
                };
              }

              // Refresh expired Firebase ID token once if customer stayed in Razorpay popup for a while
              if (verifyResp.status === 401 && params.getFreshIdToken && attempt === 0) {
                try {
                  activeToken = await params.getFreshIdToken();
                  continue;
                } catch {
                  /* fall through to retry/pending */
                }
              }

              const isTransient =
                verifyResp.status === 408 ||
                verifyResp.status === 429 ||
                verifyResp.status >= 500 ||
                Boolean(verified.retryable);

              if (isTransient) {
                lastPendingMeta = {
                  rawStatus: verified.rawStatus === "created" ? "created" : "pending",
                  method: verified.method || params.paymentOption,
                  paymentMethodDetail: verified.paymentMethodDetail,
                  methodProvider: verified.methodProvider,
                  transactionRef: verified.transactionRef,
                };
                if (attempt < retryDelays.length) {
                  await new Promise((r) => window.setTimeout(r, retryDelays[attempt]));
                  continue;
                }
                return "pending";
              }

              if (verifyResp.status === 202 || verified.pending) {
                lastPendingMeta = {
                  rawStatus: verified.rawStatus === "created" ? "created" : "pending",
                  method: verified.method || params.paymentOption,
                  paymentMethodDetail: verified.paymentMethodDetail,
                  methodProvider: verified.methodProvider,
                  transactionRef: verified.transactionRef,
                };
                return "pending";
              }

              // Conclusive failure (400 mismatch, signature invalid, gateway failed)
              const failMsg =
                verified.error ||
                "Payment could not be verified. If any amount was debited, contact support with your payment ID.";
              await Promise.resolve(
                params.callbacks?.onAttemptFailed?.({
                  razorpayOrderId: rzpOrderId,
                  paymentId: rzpPaymentId,
                  failureReason: verified.failureReason || failMsg,
                  failureCode: verified.failureCode || "verification_failed",
                  rawGatewayStatus: "failed",
                  method: verified.method || params.paymentOption,
                  paymentMethodDetail: verified.paymentMethodDetail,
                  methodProvider: verified.methodProvider,
                  transactionRef: verified.transactionRef,
                })
              ).catch(() => undefined);
              settled = true;
              reject(
                createRazorpayFlowError(failMsg, "failed", {
                  paymentId: rzpPaymentId,
                  razorpayOrderId: rzpOrderId,
                })
              );
              return "failed";
            } catch {
              if (attempt < retryDelays.length) {
                await new Promise((r) => window.setTimeout(r, retryDelays[attempt]));
                continue;
              }
              return "pending";
            }
          }
          return "pending";
        };

        const verifyOutcome = await attemptVerify();
        if (verifyOutcome === "failed") return;

        let finalResult: VerifiedRazorpayPayment | null =
          verifyOutcome !== "pending" ? verifyOutcome : null;

        // Fallback: if /verify-payment timed out after retries, check Razorpay REST API directly
        // via /api/razorpay/check-status before treating the payment as pending.
        if (!finalResult) {
          try {
            if (params.getFreshIdToken) {
              activeToken = await params.getFreshIdToken().catch(() => activeToken);
            }
            const { resp: checkResp, data: checkData } = await fetchJsonWithTimeout(
              "/api/razorpay/check-status",
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${activeToken}`,
                },
                body: JSON.stringify({
                  paymentId: rzpPaymentId,
                  razorpayOrderId: rzpOrderId,
                }),
              },
              16_000
            );
            const checkedStatus = String(checkData.rawGatewayStatus || "").toLowerCase();
            const checkedAmountPaise =
              typeof checkData.amountInRupees === "number"
                ? Math.round(checkData.amountInRupees * 100)
                : expectedAmountInPaise;
            if (
              checkResp.ok &&
              checkData.verified === true &&
              (checkedStatus === "captured" || checkedStatus === "authorized") &&
              checkedAmountPaise === expectedAmountInPaise
            ) {
              finalResult = {
                verified: true,
                orderId:
                  typeof checkData.razorpayOrderId === "string" && checkData.razorpayOrderId
                    ? checkData.razorpayOrderId
                    : rzpOrderId,
                paymentId:
                  typeof checkData.paymentId === "string" && checkData.paymentId
                    ? checkData.paymentId
                    : rzpPaymentId,
                status: checkedStatus,
                method:
                  typeof checkData.method === "string" ? checkData.method : params.paymentOption,
                paymentMethodDetail:
                  typeof checkData.paymentMethodDetail === "string"
                    ? checkData.paymentMethodDetail
                    : "",
                methodProvider:
                  typeof checkData.methodProvider === "string" ? checkData.methodProvider : "",
                transactionRef:
                  typeof checkData.transactionRef === "string" ? checkData.transactionRef : "",
                amount: checkedAmountPaise,
                mode: checkData.mode === "live" ? "live" : "test",
              };
            }
          } catch {
            /* fall through to pending recovery flow */
          }
        }

        if (finalResult) {
          await Promise.resolve(params.callbacks?.onAttemptVerified?.(finalResult)).catch(
            () => undefined
          );
          settled = true;
          resolve(finalResult);
          return;
        }

        settled = true;
        await Promise.resolve(
          params.callbacks?.onAttemptPending?.({
            razorpayOrderId: rzpOrderId,
            paymentId: rzpPaymentId,
            rawGatewayStatus: lastPendingMeta.rawStatus,
            method: lastPendingMeta.method || (params.paymentOption === "card" ? "Card" : "UPI"),
            paymentMethodDetail: lastPendingMeta.paymentMethodDetail,
            methodProvider: lastPendingMeta.methodProvider,
            transactionRef: lastPendingMeta.transactionRef,
          })
        ).catch(() => undefined);
        reject(
          createRazorpayFlowError(
            `Payment received (${rzpPaymentId}), and we are verifying it automatically with Razorpay. Do not pay again.`,
            "pending",
            { paymentId: rzpPaymentId, razorpayOrderId: rzpOrderId }
          )
        );
      },
    });

    rzp.on("payment.failed", (event: RazorpayFailureEvent) => {
      if (settled) return;
      settled = true;
      const failMsg =
        event?.error?.description ||
        "Payment failed. Please try another method or retry.";
      void Promise.resolve(
        params.callbacks?.onAttemptFailed?.({
          razorpayOrderId: event?.error?.metadata?.order_id || orderId,
          paymentId: event?.error?.metadata?.payment_id,
          failureReason: failMsg,
          failureCode: event?.error?.code || event?.error?.reason || "payment_failed",
          rawGatewayStatus: "failed",
          method: params.paymentOption === "card" ? "Card" : "UPI",
        })
      ).catch(() => undefined);
      const failErr = createRazorpayFlowError(failMsg, "failed", {
        paymentId: event?.error?.metadata?.payment_id,
        razorpayOrderId: event?.error?.metadata?.order_id || orderId,
      });
      reject(failErr);
    });

    rzp.open();
  });
}
