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

/**
 * Re-verifies the payment directly against Razorpay's REST API so order confirmation
 * never relies solely on webhook payload claims.
 */
async function verifyPaymentWithRazorpayApi(
  paymentId: string,
  authHeader: string
): Promise<RazorpayWebhookPaymentEntity | null> {
  if (!RZP_PAYMENT_ID_RE.test(paymentId)) return null;
  const resp = await fetchWithTimeoutAndRetry(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
    { headers: { Authorization: authHeader } },
    { timeoutMs: 10_000, retries: 1 }
  );
  if (!resp.ok) return null;
  return (await resp.json()) as RazorpayWebhookPaymentEntity;
}

async function fetchCapturedPaymentForOrder(
  razorpayOrderId: string,
  authHeader: string
): Promise<RazorpayWebhookPaymentEntity | null> {
  if (!RZP_ORDER_ID_RE.test(razorpayOrderId)) return null;
  const resp = await fetchWithTimeoutAndRetry(
    `https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}/payments`,
    { headers: { Authorization: authHeader } },
    { timeoutMs: 10_000, retries: 1 }
  );
  if (!resp.ok) return null;
  const data = (await resp.json()) as { items?: RazorpayWebhookPaymentEntity[] };
  const items = Array.isArray(data.items) ? data.items : [];
  return (
    items.find((item) => item.status === "captured") ||
    items.find((item) => item.status === "authorized") ||
    items[0] ||
    null
  );
}

/**
 * Verified Razorpay Webhook endpoint (Vercel Hobby ₹0 + Standard Firebase Spark ₹0).
 * - Verifies exact raw HTTP body against RAZORPAY_WEBHOOK_SECRET via timing-safe HMAC-SHA256.
 * - When Firebase Admin env vars are configured (for `daymark-store`), persistently
 *   deduplicates events, confirms orders atomically, deducts stock strictly once,
 *   prevents duplicate orders, clears the customer's cart, and sends confirmation email
 *   even if the customer immediately closes their browser.
 * - Gracefully returns 200 (unpersisted) if Admin env vars are not yet set in Vercel.
 */
export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if ((req.method || "").toUpperCase() !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  const config = getRazorpayConfig();
  if (!config.webhookSecret) {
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
    sendJson(res, 400, {
      error: err instanceof Error ? err.message : "Could not read webhook body.",
    });
    return;
  }

  if (!verifyRazorpayWebhookSignature(rawBody, signature, config.webhookSecret)) {
    sendJson(res, 401, { error: "Invalid webhook signature." });
    return;
  }

  let parsed: RazorpayWebhookPayload;
  try {
    parsed = JSON.parse(rawBody) as RazorpayWebhookPayload;
  } catch {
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
    sendJson(res, 200, {
      received: true,
      ignored: true,
      eventId: dedupeKey,
      event: eventName,
    });
    return;
  }

  // Server-side Razorpay REST re-verification for payment/order events when API keys are set
  const isRefundEvent = eventName === "refund.processed" || eventName === "refund.failed";
  if (!isRefundEvent && config.configured) {
    const authHeader = buildRazorpayAuthHeader(config.keyId, config.keySecret);
    try {
      if (paymentEntity?.id) {
        const livePayment = await verifyPaymentWithRazorpayApi(paymentEntity.id, authHeader);
        if (livePayment) {
          paymentEntity = {
            ...paymentEntity,
            ...livePayment,
            notes: { ...(orderEntity?.notes || {}), ...(paymentEntity.notes || {}), ...(livePayment.notes || {}) },
          };
        }
      } else if (eventName === "order.paid" && orderEntity?.id) {
        const livePayment = await fetchCapturedPaymentForOrder(orderEntity.id, authHeader);
        if (livePayment) {
          paymentEntity = {
            ...livePayment,
            notes: { ...(orderEntity.notes || {}), ...(livePayment.notes || {}) },
          };
        }
      }
    } catch {
      // Proceed with HMAC-verified webhook payload; transaction validates status & amount
    }
  } else if (!isRefundEvent && paymentEntity && orderEntity?.notes) {
    paymentEntity = {
      ...paymentEntity,
      notes: { ...orderEntity.notes, ...(paymentEntity.notes || {}) },
    };
  }

  const rawStatus = String(
    isRefundEvent
      ? refundEntity?.status || (eventName === "refund.processed" ? "processed" : "failed")
      : paymentEntity?.status || (eventName === "order.paid" ? "captured" : "pending")
  ).toLowerCase();
  const status = isRefundEvent
    ? eventName === "refund.processed"
      ? "Refunded"
      : "Refund Failed"
    : rawStatus === "captured" || rawStatus === "authorized" || eventName === "order.paid"
      ? "Success"
      : rawStatus === "failed" || eventName === "payment.failed"
        ? "Failed"
        : "Pending";

  const safeDetails = extractSafeRazorpayPaymentDetails(paymentEntity);
  const sanitizedSummary = {
    eventId: dedupeKey,
    event: eventName,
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
    mode: config.mode,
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
        mode: config.mode,
      });

      const adminStatus = getFirebaseAdminStatus();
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
      // Return 500 so Razorpay automatically retries transient Firestore errors
      sendJson(res, 500, {
        error: "Temporary error persisting webhook event. Razorpay should retry.",
        detail: sanitizeFailureReason(err instanceof Error ? err.message : "Database write failed."),
        eventId: dedupeKey,
      });
      return;
    }
  }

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
