import {
  buildRazorpayAuthHeader,
  extractSafeRazorpayPaymentDetails,
  fetchWithTimeoutAndRetry,
  getRazorpayConfig,
  getRequestHeader,
  readRawBody,
  sanitizeFailureReason,
  sendJson,
  verifyRazorpayWebhookSignature,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";
import { getFirebaseAdminDb, getFirebaseAdminStatus } from "../_firebaseAdmin.js";
import {
  processVerifiedWebhookWithAdmin,
  type RazorpayWebhookPaymentEntity,
  type RazorpayWebhookRefundEntity,
} from "../_webhookProcessor.js";

const SUPPORTED_EVENTS = new Set([
  "payment.authorized",
  "payment.captured",
  "payment.failed",
  "order.paid",
  "refund.processed",
  "refund.failed",
]);

const RZP_PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;
const RZP_ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;

// Bounded in-memory deduplication fallback when Admin SDK env vars are not yet configured.
const MAX_PROCESSED_EVENTS = 1000;
const EVENT_TTL_MS = 24 * 60 * 60 * 1000;
const processedEvents = new Map<string, number>();

function markEventSeenInMemory(eventId: string): boolean {
  const now = Date.now();
  if (processedEvents.size >= MAX_PROCESSED_EVENTS) {
    for (const [id, seenAt] of processedEvents) {
      if (now - seenAt > EVENT_TTL_MS) {
        processedEvents.delete(id);
      }
    }
    if (processedEvents.size >= MAX_PROCESSED_EVENTS) {
      const oldestKey = processedEvents.keys().next().value;
      if (oldestKey) processedEvents.delete(oldestKey);
    }
  }
  if (processedEvents.has(eventId)) return true;
  processedEvents.set(eventId, now);
  return false;
}

interface RazorpayWebhookPayload {
  event?: string;
  account_id?: string;
  payload?: {
    payment?: { entity?: RazorpayWebhookPaymentEntity };
    order?: {
      entity?: {
        id?: string;
        amount?: number;
        status?: string;
        receipt?: string;
        notes?: Record<string, unknown>;
      };
    };
    refund?: { entity?: RazorpayWebhookRefundEntity };
  };
}

interface RestVerifyResult {
  ok: boolean;
  httpStatus: number;
  payment: RazorpayWebhookPaymentEntity | null;
  reason?: string;
}

/**
 * Re-verifies the payment directly against Razorpay's REST API so order confirmation
 * never relies solely on webhook payload claims. Distinguishes definitive 404/400
 * non-existent payments from transient 5xx/network errors that must trigger a webhook retry.
 */
async function verifyPaymentWithRazorpayApi(
  paymentId: string,
  authHeader: string
): Promise<RestVerifyResult> {
  if (!RZP_PAYMENT_ID_RE.test(paymentId)) {
    return { ok: false, httpStatus: 400, payment: null, reason: "Invalid Razorpay payment ID." };
  }
  const resp = await fetchWithTimeoutAndRetry(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
    { headers: { Authorization: authHeader } },
    { timeoutMs: 10_000, retries: 1 }
  );
  if (resp.status === 404 || resp.status === 400) {
    return {
      ok: false,
      httpStatus: resp.status,
      payment: null,
      reason: `Payment ${paymentId} was not found or invalid on Razorpay API (HTTP ${resp.status}).`,
    };
  }
  if (!resp.ok) {
    throw new Error(`Razorpay REST API returned HTTP ${resp.status}`);
  }
  const payment = (await resp.json()) as RazorpayWebhookPaymentEntity;
  return { ok: true, httpStatus: resp.status, payment };
}

async function fetchCapturedPaymentForOrder(
  razorpayOrderId: string,
  authHeader: string
): Promise<RestVerifyResult> {
  if (!RZP_ORDER_ID_RE.test(razorpayOrderId)) {
    return { ok: false, httpStatus: 400, payment: null, reason: "Invalid Razorpay order ID." };
  }
  const resp = await fetchWithTimeoutAndRetry(
    `https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}/payments`,
    { headers: { Authorization: authHeader } },
    { timeoutMs: 10_000, retries: 1 }
  );
  if (resp.status === 404 || resp.status === 400) {
    return {
      ok: false,
      httpStatus: resp.status,
      payment: null,
      reason: `Razorpay order ${razorpayOrderId} not found (HTTP ${resp.status}).`,
    };
  }
  if (!resp.ok) {
    throw new Error(`Razorpay REST API returned HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as { items?: RazorpayWebhookPaymentEntity[] };
  const items = Array.isArray(data.items) ? data.items : [];
  const captured = items.find((item) => String(item.status || "").toLowerCase() === "captured") || null;
  return {
    ok: Boolean(captured),
    httpStatus: resp.status,
    payment: captured,
    reason: captured ? undefined : `No captured payment found on Razorpay for order ${razorpayOrderId}.`,
  };
}

export const config = {
  api: {
    bodyParser: false,
  },
};

/**
 * Verified Razorpay Webhook endpoint (Vercel Hobby ₹0 + Standard Firebase Spark ₹0).
 * - Disables Vercel pre-parsing (`bodyParser: false`) so HMAC-SHA256 verifies exact raw wire bytes.
 * - Mandatorily re-verifies payment entity against Razorpay REST API when API keys are set.
 * - Strictly requires `status === "captured"` (never `authorized`) before confirming orders or deducting stock.
 * - Persistently deduplicates events, confirms orders atomically, deducts stock strictly once,
 *   prevents duplicate orders, records payments & IST timestamps, clears cart, and queues email
 *   even if the customer closes their browser immediately after payment.
 */
export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if ((req.method || "").toUpperCase() !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  const rzpConfig = getRazorpayConfig();
  if (!rzpConfig.webhookSecret) {
    console.error("[razorpay-webhook] rejected: RAZORPAY_WEBHOOK_SECRET missing");
    sendJson(res, 503, {
      error: "RAZORPAY_WEBHOOK_SECRET is not configured on the server.",
    });
    return;
  }

  const signature = getRequestHeader(req, "x-razorpay-signature");
  const eventId = getRequestHeader(req, "x-razorpay-event-id").trim().slice(0, 128);

  let rawBody: string;
  try {
    rawBody = await readRawBody(req, 256 * 1024);
  } catch (err) {
    console.warn("[razorpay-webhook] unreadable body", { eventId });
    sendJson(res, 400, {
      error: err instanceof Error ? err.message : "Could not read webhook body.",
    });
    return;
  }

  if (!verifyRazorpayWebhookSignature(rawBody, signature, rzpConfig.webhookSecret)) {
    console.warn("[razorpay-webhook] signature verification failed", {
      eventId,
      bodyLength: rawBody.length,
      hasSignature: Boolean(signature),
    });
    sendJson(res, 401, { error: "Invalid webhook signature." });
    return;
  }

  let parsed: RazorpayWebhookPayload;
  try {
    parsed = JSON.parse(rawBody) as RazorpayWebhookPayload;
  } catch {
    console.warn("[razorpay-webhook] invalid JSON payload", { eventId });
    sendJson(res, 400, { error: "Invalid JSON webhook payload." });
    return;
  }

  const eventName = typeof parsed.event === "string" ? parsed.event.trim() : "";
  let paymentEntity = parsed.payload?.payment?.entity || null;
  const orderEntity = parsed.payload?.order?.entity || null;
  const refundEntity = parsed.payload?.refund?.entity || null;
  const dedupeKey =
    eventId ||
    `${eventName}:${paymentEntity?.id || refundEntity?.id || orderEntity?.id || "unknown"}:${paymentEntity?.status || refundEntity?.status || orderEntity?.status || ""}`;

  if (!SUPPORTED_EVENTS.has(eventName)) {
    console.info("[razorpay-webhook] ignored event", { eventName, eventId: dedupeKey });
    sendJson(res, 200, {
      received: true,
      ignored: true,
      eventId: dedupeKey,
      event: eventName,
    });
    return;
  }

  // Mandatory server-side Razorpay REST re-verification for payment/order events when API keys are set
  const isRefundEvent = eventName === "refund.processed" || eventName === "refund.failed";
  let restVerified = false;
  if (!isRefundEvent) {
    if (!rzpConfig.configured) {
      console.error("[razorpay-webhook] rejected: RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET missing");
      sendJson(res, 503, {
        error: "Razorpay REST API credentials are required before confirming webhook payments.",
      });
      return;
    }

    const authHeader = buildRazorpayAuthHeader(rzpConfig.keyId, rzpConfig.keySecret);
    try {
      if (paymentEntity?.id) {
        const check = await verifyPaymentWithRazorpayApi(paymentEntity.id, authHeader);
        if (!check.ok || !check.payment) {
          console.warn("[razorpay-webhook] rejected unverified payment from REST API", {
            eventName,
            eventId: dedupeKey,
            paymentId: paymentEntity.id,
            httpStatus: check.httpStatus,
            reason: check.reason,
          });
          sendJson(res, 400, {
            received: true,
            verified: false,
            rejected: true,
            eventId: dedupeKey,
            error: check.reason || "Payment could not be verified on Razorpay REST API.",
          });
          return;
        }
        const livePayment = check.payment;
        const payloadOrderId = String(paymentEntity.order_id || orderEntity?.id || "").trim();
        const liveOrderId = String(livePayment.order_id || "").trim();
        if (payloadOrderId && liveOrderId && payloadOrderId !== liveOrderId) {
          console.warn("[razorpay-webhook] rejected order_id mismatch between webhook & REST API", {
            eventId: dedupeKey,
            paymentId: livePayment.id,
            payloadOrderId,
            liveOrderId,
          });
          sendJson(res, 400, {
            received: true,
            verified: false,
            rejected: true,
            eventId: dedupeKey,
            error: "Razorpay order_id mismatch during server-side verification.",
          });
          return;
        }
        if (String(livePayment.currency || "INR").toUpperCase() !== "INR") {
          sendJson(res, 400, {
            received: true,
            verified: false,
            rejected: true,
            eventId: dedupeKey,
            error: "Unsupported payment currency.",
          });
          return;
        }
        paymentEntity = {
          ...livePayment,
          notes: {
            ...(orderEntity?.notes || {}),
            ...(paymentEntity.notes || {}),
            ...(livePayment.notes || {}),
          },
        };
        restVerified = true;
      } else if (eventName === "order.paid" && orderEntity?.id) {
        const check = await fetchCapturedPaymentForOrder(orderEntity.id, authHeader);
        if (!check.ok || !check.payment) {
          console.info("[razorpay-webhook] order.paid has no captured payment on REST API", {
            eventId: dedupeKey,
            razorpayOrderId: orderEntity.id,
            httpStatus: check.httpStatus,
            reason: check.reason,
          });
          sendJson(res, check.httpStatus === 404 || check.httpStatus === 400 ? 400 : 200, {
            received: true,
            verified: false,
            ignored: true,
            eventId: dedupeKey,
            reason: check.reason || "No captured payment returned by Razorpay for this order.",
          });
          return;
        }
        paymentEntity = {
          ...check.payment,
          notes: { ...(orderEntity.notes || {}), ...(check.payment.notes || {}) },
        };
        restVerified = true;
      } else {
        sendJson(res, 400, {
          received: true,
          verified: false,
          rejected: true,
          eventId: dedupeKey,
          error: "Webhook payload is missing a verifiable Razorpay payment or order ID.",
        });
        return;
      }
    } catch (verifyErr) {
      console.error("[razorpay-webhook] REST API verification transient failure (will retry)", {
        eventName,
        eventId: dedupeKey,
        paymentId: paymentEntity?.id || "",
        reason: verifyErr instanceof Error ? verifyErr.message : "unknown",
      });
      sendJson(res, 500, {
        error: "Unable to cross-verify payment with Razorpay REST API. Webhook will retry.",
        eventId: dedupeKey,
      });
      return;
    }
  }

  // Ensure orderEntity notes are preserved alongside REST notes
  if (!isRefundEvent && paymentEntity && orderEntity?.notes) {
    paymentEntity = {
      ...paymentEntity,
      notes: { ...orderEntity.notes, ...(paymentEntity.notes || {}) },
    };
  }

  const rawStatus = String(
    isRefundEvent
      ? refundEntity?.status || (eventName === "refund.processed" ? "processed" : "failed")
      : paymentEntity?.status || "pending"
  ).toLowerCase();
  const status = isRefundEvent
    ? eventName === "refund.processed"
      ? "Refunded"
      : "Refund Failed"
    : rawStatus === "captured"
      ? "Success"
      : rawStatus === "failed" || eventName === "payment.failed"
        ? "Failed"
        : "Pending";

  const safeDetails = extractSafeRazorpayPaymentDetails(paymentEntity);
  const sanitizedSummary = {
    eventId: dedupeKey,
    event: eventName,
    restVerified,
    paymentId:
      typeof paymentEntity?.id === "string"
        ? paymentEntity.id.slice(0, 64)
        : typeof refundEntity?.payment_id === "string"
          ? refundEntity.payment_id.slice(0, 64)
          : "",
    refundId: typeof refundEntity?.id === "string" ? refundEntity.id.slice(0, 64) : "",
    razorpayOrderId:
      typeof paymentEntity?.order_id === "string"
        ? paymentEntity.order_id.slice(0, 64)
        : typeof orderEntity?.id === "string"
          ? orderEntity.id.slice(0, 64)
          : "",
    amountInRupees:
      typeof paymentEntity?.amount === "number"
        ? Math.round(paymentEntity.amount) / 100
        : typeof refundEntity?.amount === "number"
          ? Math.round(refundEntity.amount) / 100
          : typeof orderEntity?.amount === "number"
            ? Math.round(orderEntity.amount) / 100
            : null,
    currency: "INR",
    method: safeDetails.method,
    paymentMethodDetail: safeDetails.paymentMethodDetail,
    methodProvider: safeDetails.methodProvider,
    transactionRef: safeDetails.transactionRef,
    status,
    rawGatewayStatus: rawStatus,
    failureReason:
      status === "Failed"
        ? sanitizeFailureReason(
            paymentEntity?.error_description ||
              paymentEntity?.error_reason ||
              "Payment failed at gateway."
          )
        : "",
    failureCode:
      status === "Failed" ? String(paymentEntity?.error_code || "payment_failed").slice(0, 64) : "",
    mode: rzpConfig.mode,
    verifiedAt: new Date().toISOString(),
  };

  // Persistent automatic Firestore confirmation via Firebase Admin SDK (Vercel Hobby -> Spark)
  const adminDb = getFirebaseAdminDb();
  if (adminDb) {
    try {
      const result = await processVerifiedWebhookWithAdmin(adminDb, {
        eventId: dedupeKey,
        eventName,
        paymentEntity,
        refundEntity,
        razorpayOrderIdFallback: orderEntity?.id || "",
        mode: rzpConfig.mode,
      });

      const adminStatus = getFirebaseAdminStatus();
      console.info("[razorpay-webhook] processed", {
        eventName,
        eventId: dedupeKey,
        orderId: result.orderId || "",
        paymentId: result.paymentId || sanitizedSummary.paymentId,
        outcome: result.outcome,
        duplicate: result.duplicate,
        emailSent: Boolean(result.emailSent),
      });
      sendJson(res, 200, {
        received: true,
        duplicate: result.duplicate,
        verified: true,
        persisted: true,
        outcome: result.outcome,
        orderId: result.orderId || "",
        emailSent: Boolean(result.emailSent),
        firebaseProjectId: adminStatus.projectId,
        architecture: "vercel-hobby-firebase-admin-spark",
        summary: sanitizedSummary,
      });
      return;
    } catch (err) {
      console.error("[razorpay-webhook] firestore persistence error (will retry)", {
        eventName,
        eventId: dedupeKey,
        message: err instanceof Error ? err.message : "Database write failed.",
      });
      // Return 500 so Razorpay automatically retries transient Firestore errors
      sendJson(res, 500, {
        error: "Temporary error persisting webhook event. Razorpay should retry.",
        detail: sanitizeFailureReason(err instanceof Error ? err.message : "Database write failed."),
        eventId: dedupeKey,
      });
      return;
    }
  }

  console.warn("[razorpay-webhook] Firebase Admin SDK not configured; event not persisted to Firestore", {
    eventName,
    eventId: dedupeKey,
  });

  // Fallback when Firebase Admin env vars are not yet configured in Vercel
  if (markEventSeenInMemory(dedupeKey)) {
    sendJson(res, 200, {
      received: true,
      duplicate: true,
      persisted: false,
      eventId: dedupeKey,
      event: eventName,
    });
    return;
  }

  sendJson(res, 200, {
    received: true,
    duplicate: false,
    verified: true,
    persisted: false,
    architecture: "vercel-hobby-awaiting-admin-env",
    persistenceNote:
      "Webhook signature verified. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT_JSON) in Vercel Environment Variables for automatic browser-closed Firestore confirmation.",
    summary: sanitizedSummary,
  });
}
