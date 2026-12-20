import {
  applyCors,
  buildRazorpayAuthHeader,
  getRazorpayConfig,
  readJsonBody,
  sendJson,
  verifyFirebaseCaller,
  verifyRazorpaySignature,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";

const ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;
const PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (applyCors(req, res)) return;
  if ((req.method || "").toUpperCase() !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  const config = getRazorpayConfig();
  if (!config.configured) {
    sendJson(res, 503, { error: "Razorpay keys are not configured on the server." });
    return;
  }

  try {
    await verifyFirebaseCaller(req);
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

  const orderId = typeof body.razorpay_order_id === "string" ? body.razorpay_order_id.trim() : "";
  const paymentId = typeof body.razorpay_payment_id === "string" ? body.razorpay_payment_id.trim() : "";
  const signature = typeof body.razorpay_signature === "string" ? body.razorpay_signature.trim() : "";
  const expectedAmountInPaise =
    body.expectedAmountInPaise !== undefined ? Math.round(Number(body.expectedAmountInPaise)) : null;

  if (!ORDER_ID_RE.test(orderId) || !PAYMENT_ID_RE.test(paymentId) || !signature) {
    sendJson(res, 400, { verified: false, error: "Invalid Razorpay payment details." });
    return;
  }

  const sigValid = verifyRazorpaySignature(orderId, paymentId, signature, config.keySecret);
  if (!sigValid) {
    sendJson(res, 400, {
      verified: false,
      error: "Payment signature verification failed. Please contact support if any amount was debited.",
    });
    return;
  }

  try {
    const rzpResp = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
      {
        method: "GET",
        headers: {
          Authorization: buildRazorpayAuthHeader(config.keyId, config.keySecret),
        },
      }
    );

    const payment = (await rzpResp.json().catch(() => ({}))) as {
      id?: string;
      order_id?: string;
      amount?: number;
      currency?: string;
      status?: string;
      method?: string;
      error?: { description?: string };
    };

    if (!rzpResp.ok || !payment.id) {
      sendJson(res, 502, {
        verified: false,
        error: payment.error?.description || "Could not verify payment status with Razorpay.",
      });
      return;
    }

    if (payment.order_id !== orderId || payment.currency !== "INR") {
      sendJson(res, 400, {
        verified: false,
        error: "Razorpay payment does not match this order.",
      });
      return;
    }

    if (expectedAmountInPaise !== null && Number(payment.amount) !== expectedAmountInPaise) {
      sendJson(res, 400, {
        verified: false,
        error: "Razorpay payment amount does not match the order total.",
      });
      return;
    }

    if (payment.status !== "captured" && payment.status !== "authorized") {
      sendJson(res, 400, {
        verified: false,
        error: `Payment is currently "${payment.status || "failed"}" and could not be confirmed.`,
      });
      return;
    }

    sendJson(res, 200, {
      verified: true,
      orderId,
      paymentId,
      status: payment.status,
      method: payment.method || "online",
      amount: payment.amount,
      mode: config.mode,
    });
  } catch {
    sendJson(res, 502, {
      verified: false,
      error: "Unable to confirm payment with Razorpay right now. Please try again.",
    });
  }
}
