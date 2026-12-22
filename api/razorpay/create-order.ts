import {
  applyCors,
  buildRazorpayAuthHeader,
  fetchWithTimeoutAndRetry,
  getRazorpayConfig,
  readJsonBody,
  sendJson,
  verifyFirebaseCaller,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (applyCors(req, res)) return;
  if ((req.method || "").toUpperCase() !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  const config = getRazorpayConfig();
  if (!config.configured) {
    sendJson(res, 503, {
      error:
        "Razorpay keys are not configured on the server yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Vercel Environment Variables and redeploy.",
    });
    return;
  }

  let caller;
  try {
    caller = await verifyFirebaseCaller(req);
  } catch (err) {
    sendJson(res, 401, {
      error: err instanceof Error ? err.message : "Authentication failed.",
    });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid request." });
    return;
  }

  const amountInPaise = Math.round(Number(body.amountInPaise));
  if (!Number.isFinite(amountInPaise) || amountInPaise < 100 || amountInPaise > 55_000_000) {
    sendJson(res, 400, {
      error: "Order amount must be between ₹1 and ₹5,50,000.",
    });
    return;
  }

  const rawReceipt = typeof body.receipt === "string" ? body.receipt : `dm-${Date.now().toString(36)}`;
  const receipt = rawReceipt.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || `dm-${Date.now().toString(36)}`;
  const paymentOption =
    body.paymentOption === "card" ? "card" : body.paymentOption === "upi" ? "upi" : "prepaid";
  const daymarkOrderId =
    typeof body.orderId === "string"
      ? body.orderId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)
      : "";
  const daymarkOrderNumber =
    typeof body.orderNumber === "string"
      ? body.orderNumber.replace(/[^#a-zA-Z0-9_-]/g, "").slice(0, 24)
      : "";

  try {
    const rzpResp = await fetchWithTimeoutAndRetry(
      "https://api.razorpay.com/v1/orders",
      {
        method: "POST",
        headers: {
          Authorization: buildRazorpayAuthHeader(config.keyId, config.keySecret),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: amountInPaise,
          currency: "INR",
          receipt,
          notes: {
            userId: caller.uid.slice(0, 64),
            email: caller.email.slice(0, 120),
            paymentOption,
            ...(daymarkOrderId ? { orderId: daymarkOrderId } : {}),
            ...(daymarkOrderNumber ? { orderNumber: daymarkOrderNumber } : {}),
            store: "DAYMARK Specialty Coffee",
          },
        }),
      },
      { timeoutMs: 15_000, retries: 0 }
    );

    const data = (await rzpResp.json().catch(() => ({}))) as {
      id?: string;
      amount?: number;
      currency?: string;
      error?: { description?: string; code?: string };
    };

    if (!rzpResp.ok || !data.id) {
      sendJson(res, rzpResp.status >= 400 && rzpResp.status < 500 ? 400 : 502, {
        error:
          data.error?.description ||
          "Razorpay could not create a payment order. Confirm your test API keys are valid.",
      });
      return;
    }

    sendJson(res, 200, {
      orderId: data.id,
      amount: data.amount ?? amountInPaise,
      currency: data.currency || "INR",
      keyId: config.keyId,
      mode: config.mode,
      receipt,
    });
  } catch {
    sendJson(res, 502, {
      error: "Unable to reach Razorpay servers right now. Please try again.",
    });
  }
}
