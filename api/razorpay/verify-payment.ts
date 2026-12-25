import {
  applyCors,
  buildRazorpayAuthHeader,
  extractSafeRazorpayPaymentDetails,
  fetchWithTimeoutAndRetry,
  getRazorpayConfig,
  readJsonBody,
  sendJson,
  verifyFirebaseCaller,
  verifyRazorpaySignature,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";
import { getFirebaseAdminDb } from "../_firebaseAdmin.js";
import { processVerifiedWebhookWithAdmin } from "../_webhookProcessor.js";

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
    const rzpResp = await fetchWithTimeoutAndRetry(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
      {
        method: "GET",
        headers: {
          Authorization: buildRazorpayAuthHeader(config.keyId, config.keySecret),
        },
      },
      { timeoutMs: 12_000, retries: 2, retryDelaysMs: [500, 1200] }
    );

    const payment = (await rzpResp.json().catch(() => ({}))) as {
      id?: string;
      order_id?: string;
      amount?: number;
      currency?: string;
      status?: string;
      method?: string;
      vpa?: string;
      bank?: string;
      wallet?: string;
      created_at?: number;
      card?: { type?: string; network?: string };
      upi?: { vpa?: string };
      acquirer_data?: {
        upi_transaction_id?: string;
        rrn?: string;
        bank_transaction_id?: string;
        auth_code?: string;
      };
      notes?: Record<string, unknown>;
      error_description?: string;
      error_reason?: string;
      error_code?: string;
      error?: { description?: string; code?: string };
    };

    if (!rzpResp.ok || !payment.id) {
      sendJson(res, 502, {
        verified: false,
        pending: true,
        retryable: true,
        rawStatus: "pending",
        error: payment.error?.description || "Could not verify payment status with Razorpay.",
      });
      return;
    }

    if (payment.order_id !== orderId || payment.currency !== "INR") {
      sendJson(res, 400, {
        verified: false,
        rawStatus: "failed",
        failureCode: "order_mismatch",
        failureReason: "Razorpay payment does not match this order.",
        error: "Razorpay payment does not match this order.",
      });
      return;
    }

    if (expectedAmountInPaise !== null && Number(payment.amount) !== expectedAmountInPaise) {
      sendJson(res, 400, {
        verified: false,
        rawStatus: "failed",
        failureCode: "amount_mismatch",
        failureReason: "Razorpay payment amount does not match the order total.",
        error: "Razorpay payment amount does not match the order total.",
      });
      return;
    }

    const rawStatus = (payment.status || "failed").toLowerCase();
    const safeDetails = extractSafeRazorpayPaymentDetails(payment);
    const methodLabel = safeDetails.method;

    if (rawStatus !== "captured") {
      const isAuthorizedPendingCapture = rawStatus === "authorized";
      const reason = isAuthorizedPendingCapture
        ? "Payment is authorized by your bank/UPI app and awaiting capture confirmation from Razorpay."
        : String(
            payment.error_description ||
              payment.error_reason ||
              payment.error?.description ||
              `Payment is currently "${rawStatus}" and could not be confirmed.`
          )
            .replace(/\b(?:\d[ -]*?){12,19}\b/g, "[redacted]")
            .replace(/\b(?:cvv|cvc|pin|otp)\s*[:=-]?\s*\d{3,8}\b/gi, "[redacted]")
            .slice(0, 300);
      const failureCode = String(payment.error_code || payment.error?.code || rawStatus).slice(0, 64);
      const isPending = rawStatus === "created" || rawStatus === "pending" || isAuthorizedPendingCapture;
      const isFailed = rawStatus === "failed";

      let serverOrderOutcome: string | undefined;
      let serverOrderId: string | undefined;
      if (isFailed || isAuthorizedPendingCapture) {
        const adminDb = getFirebaseAdminDb();
        if (adminDb) {
          try {
            const syncRes = await processVerifiedWebhookWithAdmin(adminDb, {
              eventId: `verify_${paymentId}_${isAuthorizedPendingCapture ? "authorized" : "failed"}`,
              eventName: isAuthorizedPendingCapture ? "payment.authorized" : "payment.failed",
              paymentEntity: payment,
              razorpayOrderIdFallback: orderId,
              mode: config.mode,
              verificationSource: "razorpay_verified",
              expectedUserId: caller.uid,
            });
            if (syncRes.outcome === "rejected_owner_mismatch") {
              sendJson(res, 403, {
                verified: false,
                error: "Order ownership verification failed.",
              });
              return;
            }
            serverOrderOutcome = syncRes.outcome;
            serverOrderId = syncRes.orderId;
          } catch {
            // Non-fatal: webhook will reconcile in background
          }
        }
      }

      sendJson(res, isPending ? 202 : 400, {
        verified: false,
        orderId,
        paymentId,
        rawStatus,
        pending: isPending,
        failed: isFailed,
        method: methodLabel,
        paymentMethodDetail: safeDetails.paymentMethodDetail,
        methodProvider: safeDetails.methodProvider,
        transactionRef: safeDetails.transactionRef,
        failureReason: isPending ? "" : reason,
        failureCode: isPending ? "" : failureCode,
        serverOrderOutcome,
        serverOrderId,
        error: reason,
      });
      return;
    }

    let serverOrderOutcome: string | undefined;
    let serverOrderId: string | undefined;
    let orderConfirmedServerSide = false;
    let cartClearedServerSide = false;
    const adminDb = getFirebaseAdminDb();
    if (adminDb) {
      try {
        const result = await processVerifiedWebhookWithAdmin(adminDb, {
          eventId: `verify_${paymentId}_captured`,
          eventName: "payment.captured",
          paymentEntity: payment,
          razorpayOrderIdFallback: orderId,
          mode: config.mode,
          verificationSource: "razorpay_verified",
          expectedUserId: caller.uid,
        });
        if (result.outcome === "rejected_owner_mismatch") {
          sendJson(res, 403, {
            verified: false,
            error: "Order ownership verification failed.",
          });
          return;
        }
        serverOrderOutcome = result.outcome;
        serverOrderId = result.orderId;
        cartClearedServerSide = Boolean(result.cartCleared);
        orderConfirmedServerSide =
          result.outcome === "order_confirmed_by_webhook" ||
          result.outcome === "already_confirmed_idempotent" ||
          result.outcome === "duplicate_payment_flagged" ||
          result.outcome === "flagged_refund_stock_unavailable" ||
          result.outcome === "flagged_refund_amount_mismatch";
      } catch {
        sendJson(res, 502, {
          verified: false,
          pending: true,
          retryable: true,
          orderId,
          paymentId,
          rawStatus: "captured",
          error: "Payment captured by Razorpay, finalizing server order sync. Retrying shortly.",
        });
        return;
      }
    }

    sendJson(res, 200, {
      verified: true,
      orderId,
      paymentId,
      status: rawStatus,
      rawStatus,
      method: methodLabel,
      paymentMethodDetail: safeDetails.paymentMethodDetail,
      methodProvider: safeDetails.methodProvider,
      transactionRef: safeDetails.transactionRef,
      amount: payment.amount,
      mode: config.mode,
      orderConfirmedServerSide,
      cartClearedServerSide,
      serverOrderOutcome,
      serverOrderId,
      createdAt:
        typeof payment.created_at === "number" && Number.isFinite(payment.created_at)
          ? new Date(payment.created_at * 1000).toISOString()
          : undefined,
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    sendJson(res, isAbort ? 504 : 502, {
      verified: false,
      pending: true,
      retryable: true,
      rawStatus: "pending",
      error: isAbort
        ? "Razorpay verification request timed out. Please retry status check."
        : "Unable to confirm payment with Razorpay right now. Please try again.",
    });
  }
}
