import {
  extractSafeRazorpayPaymentDetails,
  getRazorpayConfig,
  getRequestHeader,
  readRawBody,
  sanitizeFailureReason,
  sendJson,
  verifyRazorpayWebhookSignature,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";

const SUPPORTED_EVENTS = new Set([
  "payment.authorized",
  "payment.captured",
  "payment.failed",
  "order.paid",
]);

// Bounded in-memory deduplication cache for warm serverless instances.
// Prevents duplicate webhook processing without storing any sensitive payload data.
const MAX_PROCESSED_EVENTS = 1000;
const EVENT_TTL_MS = 24 * 60 * 60 * 1000;
const processedEvents = new Map<string, number>();

function markEventSeen(eventId: string): boolean {
  const now = Date.now();
  // Prune expired entries occasionally when map grows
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
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        status?: string;
        method?: string;
        vpa?: string;
        bank?: string;
        wallet?: string;
        card?: { type?: string; network?: string };
        upi?: { vpa?: string };
        acquirer_data?: {
          upi_transaction_id?: string;
          rrn?: string;
          bank_transaction_id?: string;
          auth_code?: string;
        };
        error_description?: string;
        error_reason?: string;
        error_code?: string;
        created_at?: number;
      };
    };
    order?: {
      entity?: {
        id?: string;
        amount?: number;
        status?: string;
        receipt?: string;
      };
    };
  };
}

/**
 * Verified Razorpay Webhook endpoint.
 * - Verifies exact raw HTTP body against RAZORPAY_WEBHOOK_SECRET via timing-safe HMAC-SHA256.
 * - Safely ignores duplicate deliveries using x-razorpay-event-id idempotency tracking.
 * - Never logs or retains card numbers, CVV, UPI PIN, or raw customer banking secrets.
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
  const paymentEntity = parsed.payload?.payment?.entity;
  const orderEntity = parsed.payload?.order?.entity;
  const dedupeKey =
    eventId ||
    `${eventName}:${paymentEntity?.id || orderEntity?.id || "unknown"}:${paymentEntity?.status || orderEntity?.status || ""}`;

  if (markEventSeen(dedupeKey)) {
    sendJson(res, 200, {
      received: true,
      duplicate: true,
      eventId: dedupeKey,
      event: eventName,
    });
    return;
  }

  if (!SUPPORTED_EVENTS.has(eventName)) {
    sendJson(res, 200, {
      received: true,
      ignored: true,
      eventId: dedupeKey,
      event: eventName,
    });
    return;
  }

  const rawStatus = String(
    paymentEntity?.status || (eventName === "order.paid" ? "captured" : "pending")
  ).toLowerCase();
  const status =
    rawStatus === "captured" || rawStatus === "authorized" || eventName === "order.paid"
      ? "Success"
      : rawStatus === "failed" || eventName === "payment.failed"
        ? "Failed"
        : "Pending";

  const safeDetails = extractSafeRazorpayPaymentDetails(paymentEntity);
  const sanitizedSummary = {
    eventId: dedupeKey,
    event: eventName,
    paymentId: typeof paymentEntity?.id === "string" ? paymentEntity.id.slice(0, 64) : "",
    razorpayOrderId:
      typeof paymentEntity?.order_id === "string"
        ? paymentEntity.order_id.slice(0, 64)
        : typeof orderEntity?.id === "string"
          ? orderEntity.id.slice(0, 64)
          : "",
    amountInRupees:
      typeof paymentEntity?.amount === "number"
        ? Math.round(paymentEntity.amount) / 100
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

  sendJson(res, 200, {
    received: true,
    duplicate: false,
    verified: true,
    summary: sanitizedSummary,
  });
}
