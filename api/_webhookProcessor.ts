import { FieldValue, type Firestore } from "firebase-admin/firestore";
import {
  extractSafeRazorpayPaymentDetails,
  fetchWithTimeoutAndRetry,
  sanitizeFailureReason,
} from "./_razorpayHelpers.js";
import { sanitizeDocId } from "./_firebaseAdmin.js";
import {
  buildDeterministicActivityId,
  gatewayEpochToTimestamp,
  recordOrderActivity,
  setImmutableMilestone,
} from "./_activityLog.js";

const RZP_PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;
const RZP_ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;
const RZP_REFUND_ID_RE = /^rfnd_[A-Za-z0-9]{6,40}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{2,128}$/;

export interface RazorpayWebhookPaymentEntity {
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
  notes?: Record<string, unknown>;
  error_description?: string;
  error_reason?: string;
  error_code?: string;
  created_at?: number;
}

export interface RazorpayWebhookRefundEntity {
  id?: string;
  payment_id?: string;
  amount?: number;
  status?: string;
  notes?: Record<string, unknown>;
  created_at?: number;
}

export interface WebhookProcessResult {
  duplicate: boolean;
  outcome: string;
  orderId?: string;
  paymentId?: string;
  emailSent?: boolean;
  cartCleared?: boolean;
}

function escapeHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clampText(raw: unknown, maxLen: number): string {
  return sanitizeFailureReason(raw).slice(0, maxLen);
}

/**
 * Matches an existing DAYMARK order using deterministic lookup priority:
 * 1. Razorpay notes.orderId (set during /api/razorpay/create-order)
 * 2. razorpayOrderId
 * 3. razorpayPaymentId
 * 4. Legacy recovery ID `ord-rzp-{paymentId}`
 */
async function findOrderIdForPayment(
  db: Firestore,
  params: {
    notesOrderId?: string;
    notesOrderNumber?: string;
    razorpayOrderId?: string;
    paymentId?: string;
  }
): Promise<string | null> {
  if (params.notesOrderId && SAFE_ID_RE.test(params.notesOrderId)) {
    const snap = await db.collection("orders").doc(params.notesOrderId).get();
    if (snap.exists) return snap.id;
  }
  if (params.razorpayOrderId && RZP_ORDER_ID_RE.test(params.razorpayOrderId)) {
    const q = await db
      .collection("orders")
      .where("razorpayOrderId", "==", params.razorpayOrderId)
      .limit(1)
      .get();
    if (!q.empty) return q.docs[0].id;
  }
  if (params.paymentId && RZP_PAYMENT_ID_RE.test(params.paymentId)) {
    const q = await db
      .collection("orders")
      .where("razorpayPaymentId", "==", params.paymentId)
      .limit(1)
      .get();
    if (!q.empty) return q.docs[0].id;

    const legacySnap = await db.collection("orders").doc(`ord-rzp-${params.paymentId}`).get();
    if (legacySnap.exists) return legacySnap.id;

    // Recover linked orderId from payments collection if orders doc wasn't indexed yet
    const payQ = await db
      .collection("payments")
      .where("paymentId", "==", params.paymentId)
      .limit(1)
      .get();
    if (!payQ.empty) {
      const linked = String(payQ.docs[0].data()?.orderId || "").trim();
      if (linked && SAFE_ID_RE.test(linked)) {
        const orderSnap = await db.collection("orders").doc(linked).get();
        if (orderSnap.exists) return orderSnap.id;
      }
    }
  }
  if (params.razorpayOrderId && RZP_ORDER_ID_RE.test(params.razorpayOrderId)) {
    const payByRzpOrder = await db
      .collection("payments")
      .where("razorpayOrderId", "==", params.razorpayOrderId)
      .limit(3)
      .get();
    for (const d of payByRzpOrder.docs) {
      const linked = String(d.data()?.orderId || "").trim();
      if (linked && SAFE_ID_RE.test(linked)) {
        const orderSnap = await db.collection("orders").doc(linked).get();
        if (orderSnap.exists) return orderSnap.id;
      }
    }
  }
  if (params.notesOrderNumber) {
    const normalizedNo = params.notesOrderNumber.trim().slice(0, 24);
    if (normalizedNo.length >= 4) {
      const qByNumber = await db
        .collection("orders")
        .where("orderNumber", "==", normalizedNo)
        .limit(1)
        .get();
      if (!qByNumber.empty) return qByNumber.docs[0].id;
    }
  }
  return null;
}

async function resolvePaymentAttemptDocId(
  db: Firestore,
  paymentId: string,
  razorpayOrderId?: string
): Promise<string> {
  if (paymentId && RZP_PAYMENT_ID_RE.test(paymentId)) {
    const existingByPay = await db
      .collection("payments")
      .where("paymentId", "==", paymentId)
      .limit(1)
      .get();
    if (!existingByPay.empty) {
      return existingByPay.docs[0].id;
    }
  }

  // Match the original checkout attempt created with razorpayOrderId before paymentId was assigned
  if (razorpayOrderId && RZP_ORDER_ID_RE.test(razorpayOrderId)) {
    const existingByRzpOrder = await db
      .collection("payments")
      .where("razorpayOrderId", "==", razorpayOrderId)
      .limit(5)
      .get();
    if (!existingByRzpOrder.empty) {
      const emptyPayMatch = existingByRzpOrder.docs.find((d) => !String(d.data()?.paymentId || "").trim());
      if (emptyPayMatch) return emptyPayMatch.id;
      if (!paymentId) return existingByRzpOrder.docs[0].id;
    }
  }

  if (!paymentId || !RZP_PAYMENT_ID_RE.test(paymentId)) return "";
  return sanitizeDocId(`pay-attempt-${paymentId}`, 64);
}

/**
 * Clears purchased items from the customer's persisted Firestore cart in an atomic,
 * idempotent, order-scoped transaction:
 * - Guarded by `webhookEvents/cart_cleared_{orderId}` so repeated webhooks/verify calls
 *   never double-subtract items a customer re-added later.
 * - Subtracts only the purchased quantity for each product so newly added products or
 *   extra bags added during payment processing are preserved.
 */
async function clearPurchasedCartItems(
  db: Firestore,
  userId: string,
  orderId: string,
  items: Array<Record<string, unknown>>
): Promise<boolean> {
  if (!userId || !SAFE_ID_RE.test(userId) || !orderId || !SAFE_ID_RE.test(orderId) || items.length === 0) {
    return false;
  }
  const purchasedByProduct = new Map<string, number>();
  for (const item of items.slice(0, 30)) {
    const productId = String(item.id || "").trim();
    const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
    if (!productId || !SAFE_ID_RE.test(productId) || qty <= 0) continue;
    purchasedByProduct.set(productId, (purchasedByProduct.get(productId) || 0) + qty);
  }
  if (purchasedByProduct.size === 0) return false;

  const markerId = sanitizeDocId(`cart_cleared_${orderId}`, 120);
  const markerRef = db.collection("webhookEvents").doc(markerId);
  const cartCol = db.collection("users").doc(userId).collection("cart");

  try {
    return await db.runTransaction(async (tx) => {
      const markerSnap = await tx.get(markerRef);
      if (markerSnap.exists) {
        return true;
      }

      const entries = Array.from(purchasedByProduct.entries());
      const cartSnaps = await Promise.all(
        entries.map(async ([productId, purchasedQty]) => {
          const ref = cartCol.doc(productId);
          const snap = await tx.get(ref);
          return { productId, purchasedQty, ref, snap };
        })
      );

      for (const { purchasedQty, ref, snap } of cartSnaps) {
        if (!snap.exists) continue;
        const currentQty = Math.max(0, Math.floor(Number(snap.data()?.qty) || 0));
        if (currentQty <= purchasedQty) {
          tx.delete(ref);
        } else {
          tx.update(ref, {
            qty: currentQty - purchasedQty,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      tx.set(markerRef, {
        eventId: markerId,
        eventName: "internal.cart_cleared",
        orderId,
        userId,
        clearedProductIds: entries.map(([pid]) => pid),
        outcome: "cart_cleared",
        processedAt: FieldValue.serverTimestamp(),
      });
      return true;
    });
  } catch {
    // Non-fatal: cart cleanup failure must never fail or roll back an order confirmation
    return false;
  }
}

/**
 * Deduplicated server-side free-tier email writer & dispatcher (Brevo Free 300/day or Resend Free 100/day).
 * Claims `emailOutbox/{dedupeKey}` atomically so duplicate webhooks never double-email customers.
 */
async function queueAndSendEmailServer(
  db: Firestore,
  input: {
    dedupeKey: string;
    type: "order_confirmation" | "payment_failed" | "refund_update";
    to: string;
    userId: string;
    orderId: string;
    orderNumber: string;
    paymentId: string;
    refundId?: string;
    amount?: number;
    reason?: string;
  }
): Promise<boolean> {
  const to = String(input.to || "").trim().slice(0, 160);
  if (!to || !to.includes("@")) return false;

  const docId = sanitizeDocId(input.dedupeKey, 128);
  const outboxRef = db.collection("emailOutbox").doc(docId);

  const safeOrderNo = escapeHtml(input.orderNumber || input.orderId || "Order");
  const safePayId = escapeHtml(input.paymentId || "");
  const safeRefundId = escapeHtml(input.refundId || "");
  const safeReason = escapeHtml(input.reason || "");
  const amtText =
    typeof input.amount === "number" && Number.isFinite(input.amount) && input.amount > 0
      ? `₹${input.amount.toLocaleString("en-IN")}`
      : "";

  const subject =
    input.type === "order_confirmation"
      ? `DAYMARK Order Confirmed (${input.orderNumber || "Order"})`
      : input.type === "refund_update"
        ? `DAYMARK Refund Update (${input.orderNumber || input.refundId || "Payment"})`
        : `Payment could not be completed (${input.orderNumber || "DAYMARK"})`;

  const html =
    input.type === "order_confirmation"
      ? `<div style="font-family:Georgia,serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 8px;">Order Confirmed — ${safeOrderNo}</h2>
          <p style="font-family:sans-serif;font-size:14px;line-height:1.6;">Thank you for ordering with DAYMARK Specialty Coffee.${amtText ? ` We verified your payment of <strong>${amtText}</strong>.` : ""}${safePayId ? ` (Payment ID: <code>${safePayId}</code>)` : ""}</p>
          <p style="font-family:sans-serif;font-size:13px;color:#555;">We roast Monday–Thursday and will send dispatch details once your coffee is on its way.</p>
        </div>`
      : input.type === "refund_update"
        ? `<div style="font-family:sans-serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
            <h2 style="margin:0 0 8px;">${safeRefundId ? "Refund Processed" : "Refund Queued"} — ${safeOrderNo}</h2>
            <p style="font-size:14px;line-height:1.6;">${safeRefundId ? `A refund${amtText ? ` of <strong>${amtText}</strong>` : ""} (Refund ID: <code>${safeRefundId}</code>) has been updated on Razorpay.` : `We received your payment${amtText ? ` of <strong>${amtText}</strong>` : ""} and flagged it for refund review. Please do not pay again.`}</p>
            ${safeReason ? `<p style="font-size:13px;color:#555;">Reason: ${safeReason}</p>` : ""}
          </div>`
        : `<div style="font-family:sans-serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
            <h2 style="margin:0 0 8px;">Payment Failed — ${safeOrderNo}</h2>
            <p style="font-size:14px;line-height:1.6;">Your payment attempt was not completed. No stock was deducted and your order was not confirmed.</p>
            ${safeReason ? `<p style="font-size:13px;color:#555;">Details: ${safeReason}</p>` : ""}
          </div>`;

  const claimed = await db.runTransaction(async (tx) => {
    const existing = await tx.get(outboxRef);
    if (existing.exists) return false;
    tx.set(outboxRef, {
      dedupeKey: docId,
      type: input.type,
      to,
      subject: clampText(subject, 200),
      orderId: clampText(input.orderId, 64),
      paymentId: clampText(input.paymentId, 64),
      userId: SAFE_ID_RE.test(input.userId) ? input.userId : "system",
      status: "queued_no_provider",
      provider: "",
      providerMessageId: "",
      error: "",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return true;
  });

  if (!claimed) return false;

  const brevoKey = (process.env.BREVO_API_KEY || "").trim();
  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  const emailFrom = (process.env.EMAIL_FROM || "").trim();
  if (!emailFrom || (!brevoKey && !resendKey)) {
    return false;
  }

  try {
    let ok = false;
    let provider = "";
    let messageId = "";
    let errorMsg = "";

    if (brevoKey) {
      provider = "brevo_free";
      const fromMatch = emailFrom.match(/^(.*?)<([^>]+)>$/);
      const sender = fromMatch
        ? { name: fromMatch[1].trim().replace(/^["']|["']$/g, "") || "DAYMARK", email: fromMatch[2].trim() }
        : { name: "DAYMARK", email: emailFrom };
      const resp = await fetchWithTimeoutAndRetry(
        "https://api.brevo.com/v3/smtp/email",
        {
          method: "POST",
          headers: { "api-key": brevoKey, "Content-Type": "application/json" },
          body: JSON.stringify({ sender, to: [{ email: to }], subject, htmlContent: html }),
        },
        { timeoutMs: 8_000, retries: 1 }
      );
      const data = (await resp.json().catch(() => ({}))) as { messageId?: string; message?: string };
      ok = resp.ok;
      messageId = String(data.messageId || "").slice(0, 128);
      errorMsg = ok ? "" : clampText(data.message || `HTTP ${resp.status}`, 300);
    } else if (resendKey) {
      provider = "resend_free";
      const resp = await fetchWithTimeoutAndRetry(
        "https://api.resend.com/emails",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: emailFrom, to: [to], subject, html }),
        },
        { timeoutMs: 8_000, retries: 1 }
      );
      const data = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
      ok = resp.ok;
      messageId = String(data.id || "").slice(0, 128);
      errorMsg = ok ? "" : clampText(data.message || `HTTP ${resp.status}`, 300);
    }

    await outboxRef.update({
      status: ok ? "sent" : "failed",
      provider,
      providerMessageId: messageId,
      error: errorMsg,
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (ok && input.type === "order_confirmation" && input.orderId) {
      await db.collection("orders").doc(input.orderId).update({
        confirmationEmailSent: true,
        confirmationEmailSentAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    return ok;
  } catch (err) {
    await outboxRef
      .update({
        status: "failed",
        error: clampText(err instanceof Error ? err.message : "Email dispatch failed.", 300),
        updatedAt: FieldValue.serverTimestamp(),
      })
      .catch(() => undefined);
    return false;
  }
}

/**
 * Authoritative Firestore transaction processor for verified Razorpay webhook events.
 * Guarantees:
 * - Persistent event deduplication (`webhookEvents/{eventId}`)
 * - Idempotent order confirmation (no duplicate orders)
 * - Stock deducted strictly once (`stockDeducted: true`)
 * - Amount mismatch & post-checkout out-of-stock safely flagged `refund_required`
 * - Duplicate captured payments recorded separately (`isDuplicate: true`)
 * - Cart cleared automatically even when the customer closed the browser
 * - Transient error releases event marker so Razorpay retries cleanly
 */
export async function processVerifiedWebhookWithAdmin(
  db: Firestore,
  input: {
    eventId: string;
    eventName: string;
    paymentEntity?: RazorpayWebhookPaymentEntity | null;
    refundEntity?: RazorpayWebhookRefundEntity | null;
    razorpayOrderIdFallback?: string;
    mode: "test" | "live";
    verificationSource?: "razorpay_webhook" | "razorpay_verified";
    expectedUserId?: string;
  }
): Promise<WebhookProcessResult> {
  const verificationSource = input.verificationSource || "razorpay_webhook";
  const safeEventDocId = sanitizeDocId(input.eventId, 120);
  const eventRef = db.collection("webhookEvents").doc(safeEventDocId);

  const paymentId = String(input.paymentEntity?.id || input.refundEntity?.payment_id || "").trim();
  const razorpayOrderId = String(
    input.paymentEntity?.order_id || input.razorpayOrderIdFallback || ""
  ).trim();

  // 1. Atomic persistent deduplication claim
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    if (snap.exists) {
      const existingOutcome = String(snap.data()?.outcome || "");
      if (existingOutcome && existingOutcome !== "retryable_error") {
        return false;
      }
    }
    tx.set(eventRef, {
      eventId: input.eventId.slice(0, 128),
      eventType: input.eventName.slice(0, 64),
      paymentId: paymentId.slice(0, 64),
      razorpayOrderId: razorpayOrderId.slice(0, 64),
      outcome: "processing",
      processedAt: FieldValue.serverTimestamp(),
    });
    return true;
  });

  if (!claimed) {
    return { duplicate: true, outcome: "duplicate_event", paymentId };
  }

  try {
    // 2. Refund webhook events
    if (input.eventName === "refund.processed" || input.eventName === "refund.failed") {
      const refund = input.refundEntity;
      const refundId = String(refund?.id || "").trim();
      const refundAmount = typeof refund?.amount === "number" ? Math.round(refund.amount) / 100 : 0;
      const isProcessed = input.eventName === "refund.processed";

      const orderId = await findOrderIdForPayment(db, { paymentId, razorpayOrderId });
      const paymentAttemptId = await resolvePaymentAttemptDocId(db, paymentId);

      const refundGatewayTs = gatewayEpochToTimestamp(refund?.created_at);
      const isWebhookCall = verificationSource === "razorpay_webhook";

      const refundOutcome = await db.runTransaction(async (tx) => {
        if (orderId) {
          const orderRef = db.collection("orders").doc(orderId);
          const orderSnap = await tx.get(orderRef);
          if (orderSnap.exists) {
            const order = orderSnap.data() || {};
            const alreadyRefundedSame =
              order.orderStatus === "refunded" && order.refundId === refundId;
            if (!alreadyRefundedSame) {
              const patch: Record<string, unknown> = {
                refundStatus: isProcessed ? "processed" : "failed",
                statusUpdatedAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp(),
              };
              if (isWebhookCall) {
                patch.lastWebhookReceivedAt = FieldValue.serverTimestamp();
              }
              if (refundId && RZP_REFUND_ID_RE.test(refundId)) patch.refundId = refundId;
              if (refundAmount > 0) patch.refundAmount = refundAmount;
              if (isProcessed) {
                patch.orderStatus = "refunded";
                patch.paymentStatus = "Refunded";
                setImmutableMilestone(patch, order, "refundedAt", FieldValue.serverTimestamp());
                setImmutableMilestone(
                  patch,
                  order,
                  "refundProcessedAt",
                  FieldValue.serverTimestamp(),
                );
              }
              tx.update(orderRef, patch);
            }
          }
        }
        if (paymentAttemptId) {
          const payRef = db.collection("payments").doc(paymentAttemptId);
          const paySnap = await tx.get(payRef);
          if (paySnap.exists) {
            const payExisting = paySnap.data() || {};
            const payPatch: Record<string, unknown> = {
              refundStatus: isProcessed ? "processed" : "failed",
              lastWebhookEventId: input.eventId.slice(0, 128),
              updatedAt: FieldValue.serverTimestamp(),
            };
            if (isWebhookCall) {
              payPatch.webhookReceivedAt = FieldValue.serverTimestamp();
            }
            if (refundId && RZP_REFUND_ID_RE.test(refundId)) payPatch.refundId = refundId;
            if (refundAmount > 0) payPatch.refundAmount = refundAmount;
            if (isProcessed) {
              payPatch.rawGatewayStatus = "refunded";
              setImmutableMilestone(
                payPatch,
                payExisting,
                "refundedAt",
                FieldValue.serverTimestamp(),
              );
              setImmutableMilestone(
                payPatch,
                payExisting,
                "refundProcessedAt",
                FieldValue.serverTimestamp(),
              );
            }
            tx.update(payRef, payPatch);
          }
        }
        return isProcessed ? "refund_processed_synced" : "refund_failed_synced";
      });

      if (orderId) {
        await recordOrderActivity(db, {
          orderId,
          eventId: buildDeterministicActivityId(
            isProcessed ? "refund_processed" : "refund_failed",
            refundId || input.eventId,
          ),
          eventType: isProcessed ? "refund_processed" : "refund_failed",
          label: isProcessed
            ? `Refund processed${refundId ? ` (${refundId})` : ""}`
            : `Refund failed${refundId ? ` (${refundId})` : ""}`,
          actor: "gateway",
          source: isWebhookCall ? "razorpay_webhook" : "razorpay_verify",
          gatewayEventAt: refundGatewayTs,
          webhookReceivedAt: isWebhookCall ? FieldValue.serverTimestamp() : undefined,
          webhookEventId: isWebhookCall ? input.eventId : undefined,
          paymentId: paymentId || undefined,
          razorpayOrderId: razorpayOrderId || undefined,
          refundId: refundId || undefined,
          nextStatus: isProcessed ? "Refunded" : "Refund Failed",
        }).catch(() => undefined);
      }

      await eventRef.update({ outcome: refundOutcome, processedAt: FieldValue.serverTimestamp() });
      return { duplicate: false, outcome: refundOutcome, orderId: orderId || undefined, paymentId };
    }

    // 3. Payment / order events
    const p = input.paymentEntity;
    if (!p) {
      await eventRef.update({
        outcome: "missing_payment_entity",
        processedAt: FieldValue.serverTimestamp(),
      });
      return { duplicate: false, outcome: "missing_payment_entity" };
    }

    const rawStatus = String(
      p.status || (input.eventName === "payment.failed" ? "failed" : "pending")
    )
      .trim()
      .toLowerCase();
    const amountInRupees = typeof p.amount === "number" ? Math.round(p.amount) / 100 : 0;
    const safeDetails = extractSafeRazorpayPaymentDetails(p);
    const notesOrderId = typeof p.notes?.orderId === "string" ? p.notes.orderId.trim() : "";
    const notesOrderNumber =
      typeof p.notes?.orderNumber === "string" ? p.notes.orderNumber.trim() : "";

    const matchedOrderId = await findOrderIdForPayment(db, {
      notesOrderId,
      notesOrderNumber,
      razorpayOrderId,
      paymentId,
    });
    const paymentAttemptId = await resolvePaymentAttemptDocId(db, paymentId, razorpayOrderId);

    // Verify if this razorpayOrderId belongs to an earlier retry attempt linked to matchedOrderId
    let razorpayOrderBelongsToMatchedOrder = false;
    if (matchedOrderId && razorpayOrderId && RZP_ORDER_ID_RE.test(razorpayOrderId)) {
      const priorAttemptSnap = await db
        .collection("payments")
        .where("razorpayOrderId", "==", razorpayOrderId)
        .limit(5)
        .get();
      razorpayOrderBelongsToMatchedOrder = priorAttemptSnap.docs.some(
        (d) => String(d.data()?.orderId || "").trim() === matchedOrderId
      );
    }

    // Unlinked payment (order doc doesn't exist yet): record verified attempt with IST timestamps for Admin Recovery
    if (!matchedOrderId) {
      if (paymentAttemptId) {
        const payRef = db.collection("payments").doc(paymentAttemptId);
        const mappedStatus =
          rawStatus === "captured"
            ? "Success"
            : rawStatus === "failed"
              ? "Failed"
              : "Pending";
        const resolvedRawGwStatus =
          mappedStatus === "Success"
            ? "captured"
            : mappedStatus === "Failed"
              ? "failed"
              : rawStatus === "authorized"
                ? "authorized"
                : rawStatus === "created"
                  ? "created"
                  : "pending";
        const gatewayCreatedTsUnlinked = gatewayEpochToTimestamp(p.created_at);
        const isWebhookCallUnlinked = verificationSource === "razorpay_webhook";

        await db.runTransaction(async (tx) => {
          const snap = await tx.get(payRef);
          const existingPayData = snap.exists ? ((snap.data() || {}) as Record<string, unknown>) : null;
          const customerId = String(p.notes?.userId || existingPayData?.customerId || "unlinked_customer")
            .replace(/[^a-zA-Z0-9_-]/g, "_")
            .slice(0, 128);
          const customerEmail = clampText(p.notes?.email || existingPayData?.customerEmail || "", 160);
          const failureReason =
            mappedStatus === "Failed"
              ? clampText(p.error_description || p.error_reason || "Payment failed at gateway.", 300)
              : "";
          const failureCode =
            mappedStatus === "Failed" ? clampText(p.error_code || "payment_failed", 64) : "";

          const tsPatch: Record<string, unknown> = {};
          if (isWebhookCallUnlinked) {
            tsPatch.webhookReceivedAt = FieldValue.serverTimestamp();
          }
          if (gatewayCreatedTsUnlinked) {
            setImmutableMilestone(tsPatch, existingPayData, "gatewayCreatedAt", gatewayCreatedTsUnlinked);
          }
          if (resolvedRawGwStatus === "authorized") {
            setImmutableMilestone(tsPatch, existingPayData, "authorizedAt", FieldValue.serverTimestamp());
          } else if (resolvedRawGwStatus === "captured") {
            setImmutableMilestone(tsPatch, existingPayData, "capturedAt", FieldValue.serverTimestamp());
          } else if (resolvedRawGwStatus === "failed") {
            setImmutableMilestone(tsPatch, existingPayData, "failedAt", FieldValue.serverTimestamp());
          }

          if (snap.exists) {
            tx.update(payRef, {
              paymentId,
              razorpayOrderId: razorpayOrderId || existingPayData?.razorpayOrderId || "",
              method: safeDetails.method,
              paymentMethodDetail: safeDetails.paymentMethodDetail,
              methodProvider: safeDetails.methodProvider,
              transactionRef: safeDetails.transactionRef,
              status: mappedStatus,
              rawGatewayStatus: resolvedRawGwStatus,
              failureReason,
              failureCode,
              verificationSource: verificationSource,
              verified: mappedStatus === "Success",
              mode: input.mode,
              lastWebhookEventId: input.eventId.slice(0, 128),
              ...tsPatch,
              updatedAt: FieldValue.serverTimestamp(),
            });
          } else {
            tx.set(payRef, {
              id: paymentAttemptId,
              paymentId,
              orderId: "",
              orderNumber: "",
              razorpayOrderId,
              customerId,
              customerEmail,
              customerName: customerEmail.split("@")[0] || "Customer",
              amount: amountInRupees,
              currency: "INR",
              method: safeDetails.method,
              paymentMethodDetail: safeDetails.paymentMethodDetail,
              methodProvider: safeDetails.methodProvider,
              transactionRef: safeDetails.transactionRef,
              status: mappedStatus,
              rawGatewayStatus: resolvedRawGwStatus,
              failureReason,
              failureCode,
              verificationSource: verificationSource,
              verified: mappedStatus === "Success",
              mode: input.mode,
              attemptNumber: 1,
              lastWebhookEventId: input.eventId.slice(0, 128),
              initiatedAt: gatewayCreatedTsUnlinked || FieldValue.serverTimestamp(),
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
              ...tsPatch,
            });
          }
        });
      }
      await eventRef.update({
        outcome: "unlinked_payment_recorded",
        processedAt: FieldValue.serverTimestamp(),
      });
      return { duplicate: false, outcome: "unlinked_payment_recorded", paymentId };
    }

    // Linked order: run atomic confirmation transaction
    const orderRef = db.collection("orders").doc(matchedOrderId);
    const txResult = await db.runTransaction(async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) {
        return { outcome: "order_missing", orderData: null as Record<string, unknown> | null };
      }

      const order = orderSnap.data() || {};
      const orderNumber = String(order.orderNumber || matchedOrderId);
      const userId = String(order.userId || "");
      if (input.expectedUserId && userId && userId !== input.expectedUserId) {
        return { outcome: "rejected_owner_mismatch", orderData: null as Record<string, unknown> | null };
      }
      const items = Array.isArray(order.items) ? (order.items as Array<Record<string, unknown>>) : [];
      const existingOrderStatus = String(
        order.orderStatus || (order.paymentStatus === "Paid" ? "confirmed" : "awaiting_payment")
      );
      const existingPaymentStatus = String(order.paymentStatus || "Pending Payment");
      const existingPaymentId = String(order.razorpayPaymentId || "");
      const existingRzpOrderId = String(order.razorpayOrderId || "");
      const existingStockDeducted = Boolean(order.stockDeducted);
      const finalTotal = Number(order.finalTotal) || 0;
      const existingDuplicates = Array.isArray(order.duplicatePaymentIds)
        ? (order.duplicatePaymentIds as string[])
        : [];

      const payRef = paymentAttemptId ? db.collection("payments").doc(paymentAttemptId) : null;
      const paySnap = payRef ? await tx.get(payRef) : null;

      const isWebhookCall = verificationSource === "razorpay_webhook";
      const gatewayCreatedTs = gatewayEpochToTimestamp(p.created_at);
      const payExisting = paySnap?.exists ? ((paySnap.data() || {}) as Record<string, unknown>) : null;

      const upsertPayment = (patch: Record<string, unknown>) => {
        if (!payRef) return;
        const address = order.address as Record<string, unknown> | undefined;
        const fullName = `${String(address?.firstName || "")} ${String(address?.lastName || "")}`.trim();
        const tsPatch: Record<string, unknown> = {};
        if (isWebhookCall) {
          tsPatch.webhookReceivedAt = FieldValue.serverTimestamp();
        }
        if (gatewayCreatedTs) {
          setImmutableMilestone(tsPatch, payExisting, "gatewayCreatedAt", gatewayCreatedTs);
        }
        if (patch.rawGatewayStatus === "authorized") {
          setImmutableMilestone(tsPatch, payExisting, "authorizedAt", FieldValue.serverTimestamp());
        } else if (patch.rawGatewayStatus === "captured") {
          setImmutableMilestone(tsPatch, payExisting, "capturedAt", FieldValue.serverTimestamp());
        } else if (patch.rawGatewayStatus === "failed") {
          setImmutableMilestone(tsPatch, payExisting, "failedAt", FieldValue.serverTimestamp());
        }
        if (patch.refundStatus === "pending") {
          setImmutableMilestone(
            tsPatch,
            payExisting,
            "refundRequestedAt",
            FieldValue.serverTimestamp(),
          );
        }
        if (paySnap?.exists) {
          tx.update(payRef, {
            ...patch,
            ...tsPatch,
            ...(paymentId ? { paymentId } : {}),
            orderId: matchedOrderId,
            orderNumber,
            razorpayOrderId: razorpayOrderId || existingRzpOrderId,
            method: safeDetails.method,
            paymentMethodDetail: safeDetails.paymentMethodDetail,
            methodProvider: safeDetails.methodProvider,
            transactionRef: safeDetails.transactionRef,
            lastWebhookEventId: input.eventId.slice(0, 128),
            updatedAt: FieldValue.serverTimestamp(),
          });
        } else {
          tx.set(payRef, {
            id: paymentAttemptId,
            paymentId,
            orderId: matchedOrderId,
            orderNumber,
            razorpayOrderId: razorpayOrderId || existingRzpOrderId,
            customerId: userId || "unknown_customer",
            customerEmail: clampText(order.email || "", 160),
            customerName: clampText(fullName || "Customer", 120),
            amount: amountInRupees || finalTotal,
            currency: "INR",
            method: safeDetails.method,
            paymentMethodDetail: safeDetails.paymentMethodDetail,
            methodProvider: safeDetails.methodProvider,
            transactionRef: safeDetails.transactionRef,
            attemptNumber: 1,
            lastWebhookEventId: input.eventId.slice(0, 128),
            initiatedAt: gatewayCreatedTs || FieldValue.serverTimestamp(),
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
            ...patch,
            ...tsPatch,
          });
        }
      };

      // Case A: Failed payment
      if (rawStatus === "failed" || input.eventName === "payment.failed") {
        upsertPayment({
          status: "Failed",
          rawGatewayStatus: "failed",
          verified: false,
          verificationSource: verificationSource,
          mode: input.mode,
          failureReason: clampText(p.error_description || p.error_reason || "Payment failed at gateway.", 300),
          failureCode: clampText(p.error_code || "payment_failed", 64),
        });
        const isStaleAttemptFailure =
          existingOrderStatus === "awaiting_payment" &&
          Boolean(existingRzpOrderId) &&
          Boolean(razorpayOrderId) &&
          existingRzpOrderId !== razorpayOrderId;
        if (isStaleAttemptFailure) {
          return { outcome: "failed_stale_attempt_ignored", orderData: order };
        }
        if (existingOrderStatus !== "confirmed" && existingPaymentStatus !== "Paid") {
          const failPatch: Record<string, unknown> = {
            paymentStatus: "Payment Failed",
            orderStatus: "cancelled",
            razorpayOrderId: razorpayOrderId || existingRzpOrderId,
            razorpayPaymentId: paymentId || existingPaymentId,
            statusUpdatedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (isWebhookCall) failPatch.lastWebhookReceivedAt = FieldValue.serverTimestamp();
          setImmutableMilestone(failPatch, order, "paymentFailedAt", FieldValue.serverTimestamp());
          setImmutableMilestone(failPatch, order, "cancelledAt", FieldValue.serverTimestamp());
          if (gatewayCreatedTs) {
            setImmutableMilestone(failPatch, order, "paymentInitiatedAt", gatewayCreatedTs);
          }
          tx.update(orderRef, failPatch);
          return { outcome: "marked_failed", orderData: order };
        }
        return { outcome: "failed_ignored_confirmed", orderData: order };
      }

      // Case B: Still pending / created (not yet authorized or captured)
      if (rawStatus !== "captured" && rawStatus !== "authorized") {
        if (existingOrderStatus !== "confirmed" && existingPaymentStatus !== "Paid") {
          upsertPayment({
            status: "Pending",
            rawGatewayStatus: rawStatus === "pending" ? "pending" : "created",
            verified: false,
            verificationSource: verificationSource,
            mode: input.mode,
            failureReason: "",
            failureCode: "",
          });
        }
        return { outcome: "still_pending", orderData: order };
      }

      // Case B2: Payment Authorized ONLY (uncaptured) -> NEVER confirm order or deduct stock
      if (rawStatus === "authorized") {
        if (existingOrderStatus === "confirmed" || existingPaymentStatus === "Paid") {
          const authSyncPatch: Record<string, unknown> = {};
          if (isWebhookCall) authSyncPatch.lastWebhookReceivedAt = FieldValue.serverTimestamp();
          setImmutableMilestone(
            authSyncPatch,
            order,
            "paymentAuthorizedAt",
            FieldValue.serverTimestamp()
          );
          if (Object.keys(authSyncPatch).length > 0) {
            authSyncPatch.updatedAt = FieldValue.serverTimestamp();
            tx.update(orderRef, authSyncPatch);
          }
          if (
            payRef &&
            payExisting &&
            String(payExisting.rawGatewayStatus || "") === "captured"
          ) {
            // Do not downgrade an already-captured payment on out-of-order authorized webhook
            tx.update(payRef, {
              authorizedAt: payExisting.authorizedAt || FieldValue.serverTimestamp(),
              ...(isWebhookCall ? { webhookReceivedAt: FieldValue.serverTimestamp() } : {}),
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
          return { outcome: "already_confirmed_idempotent", orderData: order };
        }

        const authOrderPatch: Record<string, unknown> = {
          razorpayOrderId: razorpayOrderId || existingRzpOrderId,
          razorpayMode: input.mode,
          statusUpdatedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (isWebhookCall) authOrderPatch.lastWebhookReceivedAt = FieldValue.serverTimestamp();
        if (gatewayCreatedTs) {
          setImmutableMilestone(authOrderPatch, order, "paymentInitiatedAt", gatewayCreatedTs);
        }
        setImmutableMilestone(
          authOrderPatch,
          order,
          "paymentAuthorizedAt",
          FieldValue.serverTimestamp()
        );
        tx.update(orderRef, authOrderPatch);

        upsertPayment({
          status: "Pending",
          rawGatewayStatus: "authorized",
          verified: false,
          verificationSource: verificationSource,
          mode: input.mode,
          failureReason: "",
          failureCode: "",
        });
        return { outcome: "authorized_awaiting_capture", orderData: order };
      }

      // Strictly require captured payment beyond this point
      if (rawStatus !== "captured") {
        return { outcome: "still_pending", orderData: order };
      }

      // Case C: Validate IDs & exact Razorpay order mapping
      if (!RZP_PAYMENT_ID_RE.test(paymentId)) {
        return { outcome: "rejected_invalid_payment_id", orderData: order };
      }
      if (
        existingRzpOrderId &&
        existingOrderStatus !== "confirmed" &&
        (!razorpayOrderId ||
          (existingRzpOrderId !== razorpayOrderId && !razorpayOrderBelongsToMatchedOrder))
      ) {
        return { outcome: "rejected_order_mismatch", orderData: order };
      }

      // Case D: Already confirmed / Paid (idempotent or duplicate payment)
      if (existingOrderStatus === "confirmed" || existingPaymentStatus === "Paid") {
        if (existingPaymentId && existingPaymentId !== paymentId) {
          const nextDuplicates = existingDuplicates.includes(paymentId)
            ? existingDuplicates
            : [...existingDuplicates, paymentId].slice(0, 20);
          tx.update(orderRef, {
            duplicatePaymentIds: nextDuplicates,
            updatedAt: FieldValue.serverTimestamp(),
          });
          upsertPayment({
            status: "Success",
            rawGatewayStatus: rawStatus,
            verified: true,
            verificationSource: verificationSource,
            mode: input.mode,
            isDuplicate: true,
            refundStatus: "pending",
            refundReason: `Duplicate payment detected for order already paid via ${existingPaymentId}.`,
            failureReason: "",
            failureCode: "",
          });
          return { outcome: "duplicate_payment_flagged", orderData: order };
        }
        // Sync any missing milestone timestamps (e.g., payment.captured arriving after payment.authorized)
        const syncPatch: Record<string, unknown> = {};
        if (isWebhookCall) {
          syncPatch.lastWebhookReceivedAt = FieldValue.serverTimestamp();
        }
        if (gatewayCreatedTs) {
          setImmutableMilestone(syncPatch, order, "paymentInitiatedAt", gatewayCreatedTs);
        }
        setImmutableMilestone(syncPatch, order, "paymentCapturedAt", FieldValue.serverTimestamp());
        if (!existingPaymentId && paymentId) {
          syncPatch.razorpayPaymentId = paymentId;
        }
        if (!existingRzpOrderId && razorpayOrderId) {
          syncPatch.razorpayOrderId = razorpayOrderId;
        }
        if (Object.keys(syncPatch).length > 0) {
          syncPatch.updatedAt = FieldValue.serverTimestamp();
          tx.update(orderRef, syncPatch);
        }
        upsertPayment({
          status: "Success",
          rawGatewayStatus: rawStatus,
          verified: true,
          verificationSource: verificationSource,
          mode: input.mode,
          failureReason: "",
          failureCode: "",
        });
        return { outcome: "already_confirmed_idempotent", orderData: order };
      }

      // Case E: Already flagged refund_required / refunded
      if (existingOrderStatus === "refund_required" || existingOrderStatus === "refunded") {
        if (existingPaymentId && existingPaymentId !== paymentId) {
          const nextDuplicates = existingDuplicates.includes(paymentId)
            ? existingDuplicates
            : [...existingDuplicates, paymentId].slice(0, 20);
          tx.update(orderRef, {
            duplicatePaymentIds: nextDuplicates,
            updatedAt: FieldValue.serverTimestamp(),
          });
          upsertPayment({
            status: "Success",
            rawGatewayStatus: rawStatus,
            verified: true,
            verificationSource: verificationSource,
            mode: input.mode,
            isDuplicate: true,
            refundStatus: "pending",
            failureReason: "",
            failureCode: "",
          });
          return { outcome: "duplicate_payment_flagged", orderData: order };
        }
        return { outcome: "already_refund_flagged", orderData: order };
      }

      // Case F: Amount mismatch check (1 INR tolerance for rounding)
      if (finalTotal > 0 && amountInRupees > 0 && Math.abs(finalTotal - amountInRupees) > 1) {
        const refundReason = `Amount mismatch: captured ₹${amountInRupees}, order total ₹${finalTotal}.`;
        tx.update(orderRef, {
          orderStatus: "refund_required",
          paymentStatus: "Refund Required",
          refundStatus: "pending",
          refundReason,
          razorpayOrderId: razorpayOrderId || existingRzpOrderId,
          razorpayPaymentId: paymentId,
          razorpayMode: input.mode,
          updatedAt: FieldValue.serverTimestamp(),
        });
        upsertPayment({
          status: "Success",
          rawGatewayStatus: rawStatus,
          verified: true,
          verificationSource: verificationSource,
          mode: input.mode,
          refundStatus: "pending",
          refundReason,
          failureReason: refundReason,
          failureCode: "amount_mismatch",
        });
        return { outcome: "flagged_refund_amount_mismatch", orderData: { ...order, refundReason } };
      }

      // Case G: Verify live stock & deduct strictly once
      if (!existingStockDeducted) {
        const checks = await Promise.all(
          items.slice(0, 30).map(async (item) => {
            const pId = String(item.id || "").trim();
            const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
            const ref = pId && SAFE_ID_RE.test(pId) ? db.collection("products").doc(pId) : null;
            const snap = ref ? await tx.get(ref) : null;
            return { item, pId, qty, ref, snap };
          })
        );

        for (const check of checks) {
          if (!check.ref || check.qty <= 0) continue;
          const pData = check.snap?.data() || {};
          const currentStock = Math.max(0, Math.floor(Number(pData.stock) || 0));
          const isAvail = Boolean(pData.isAvailable);
          if (!check.snap?.exists || !isAvail || currentStock < check.qty) {
            const name = clampText(pData.name || check.item.name || check.pId, 80);
            const refundReason = `${name} became unavailable (needed ${check.qty}, available ${currentStock}) before automatic webhook confirmation.`;
            tx.update(orderRef, {
              orderStatus: "refund_required",
              paymentStatus: "Refund Required",
              stockDeducted: false,
              refundStatus: "pending",
              refundReason,
              razorpayOrderId: razorpayOrderId || existingRzpOrderId,
              razorpayPaymentId: paymentId,
              razorpayMode: input.mode,
              updatedAt: FieldValue.serverTimestamp(),
            });
            upsertPayment({
              status: "Success",
              rawGatewayStatus: rawStatus,
              verified: true,
              verificationSource: verificationSource,
              mode: input.mode,
              refundStatus: "pending",
              refundReason,
              failureReason: "",
              failureCode: "",
            });
            return { outcome: "flagged_refund_stock_unavailable", orderData: { ...order, refundReason } };
          }
        }

        for (const check of checks) {
          if (!check.ref || check.qty <= 0 || !check.snap?.exists) continue;
          const currentStock = Math.max(0, Math.floor(Number(check.snap.data()?.stock) || 0));
          const nextStock = Math.max(0, currentStock - check.qty);
          tx.update(check.ref, {
            stock: nextStock,
            isAvailable: nextStock > 0,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      // Case H: Confirm order atomically
      const confirmPatch: Record<string, unknown> = {
        orderStatus: "confirmed",
        paymentStatus: "Paid",
        stockDeducted: true,
        recoveredFromPayment: true,
        recoveredAt: FieldValue.serverTimestamp(),
        recoveryReason:
          verificationSource === "razorpay_webhook"
            ? "Automatically confirmed by verified Razorpay webhook."
            : "Confirmed by server-side Razorpay verification.",
        razorpayOrderId: razorpayOrderId || existingRzpOrderId,
        razorpayPaymentId: paymentId,
        razorpayMode: input.mode,
        statusUpdatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (isWebhookCall) confirmPatch.lastWebhookReceivedAt = FieldValue.serverTimestamp();
      if (gatewayCreatedTs) {
        setImmutableMilestone(confirmPatch, order, "paymentInitiatedAt", gatewayCreatedTs);
      }
      setImmutableMilestone(confirmPatch, order, "paymentCapturedAt", FieldValue.serverTimestamp());
      setImmutableMilestone(confirmPatch, order, "confirmedAt", FieldValue.serverTimestamp());
      tx.update(orderRef, confirmPatch);
      upsertPayment({
        status: "Success",
        rawGatewayStatus: rawStatus,
        verified: true,
        verificationSource: verificationSource,
        mode: input.mode,
        recoveredOrder: true,
        failureReason: "",
        failureCode: "",
      });

      return { outcome: "order_confirmed_by_webhook", orderData: order };
    });

    // 4. Post-transaction side effects (non-blocking for confirmation integrity)
    let emailSent = false;
    let cartCleared = false;
    const orderData = txResult.orderData;
    if (orderData && txResult.outcome === "order_confirmed_by_webhook") {
      const userId = String(orderData.userId || "");
      const items = Array.isArray(orderData.items) ? (orderData.items as Array<Record<string, unknown>>) : [];
      cartCleared = await clearPurchasedCartItems(db, userId, matchedOrderId, items);

      emailSent = await queueAndSendEmailServer(db, {
        dedupeKey: `order_confirmation_${matchedOrderId}`,
        type: "order_confirmation",
        to: String(orderData.email || ""),
        userId,
        orderId: matchedOrderId,
        orderNumber: String(orderData.orderNumber || matchedOrderId),
        paymentId,
        amount: amountInRupees || Number(orderData.finalTotal) || 0,
      });
    } else if (orderData && txResult.outcome === "already_confirmed_idempotent") {
      // Idempotent self-heal: marker `cart_cleared_{orderId}` ensures zero double-subtraction
      const userId = String(orderData.userId || "");
      const items = Array.isArray(orderData.items) ? (orderData.items as Array<Record<string, unknown>>) : [];
      cartCleared = await clearPurchasedCartItems(db, userId, matchedOrderId, items);
    } else if (
      orderData &&
      (txResult.outcome === "flagged_refund_stock_unavailable" ||
        txResult.outcome === "flagged_refund_amount_mismatch" ||
        txResult.outcome === "duplicate_payment_flagged")
    ) {
      emailSent = await queueAndSendEmailServer(db, {
        dedupeKey: `refund_update_${matchedOrderId}_${paymentId}`,
        type: "refund_update",
        to: String(orderData.email || ""),
        userId: String(orderData.userId || ""),
        orderId: matchedOrderId,
        orderNumber: String(orderData.orderNumber || matchedOrderId),
        paymentId,
        amount: amountInRupees || Number(orderData.finalTotal) || 0,
        reason: String(orderData.refundReason || "Refund review queued automatically."),
      });
    } else if (orderData && txResult.outcome === "marked_failed") {
      emailSent = await queueAndSendEmailServer(db, {
        dedupeKey: `payment_failed_${matchedOrderId}_${paymentId}`,
        type: "payment_failed",
        to: String(orderData.email || ""),
        userId: String(orderData.userId || ""),
        orderId: matchedOrderId,
        orderNumber: String(orderData.orderNumber || matchedOrderId),
        paymentId,
        reason: clampText(p.error_description || p.error_reason || "", 200),
      });
    }

    // 4b. Append immutable deduplicated order activity timeline records
    const isWebhookSource = verificationSource === "razorpay_webhook";
    const gatewayCreatedTsPost = gatewayEpochToTimestamp(p.created_at);
    const activitySource = isWebhookSource ? "razorpay_webhook" : "razorpay_verify";
    if (matchedOrderId) {
      if (txResult.outcome === "authorized_awaiting_capture") {
        await recordOrderActivity(db, {
          orderId: matchedOrderId,
          eventId: buildDeterministicActivityId("payment_authorized", paymentId || input.eventId),
          eventType: "payment_authorized",
          label: `Payment authorized (${paymentId}) — awaiting capture`,
          actor: "gateway",
          source: activitySource,
          gatewayEventAt: gatewayCreatedTsPost,
          webhookReceivedAt: isWebhookSource ? FieldValue.serverTimestamp() : undefined,
          webhookEventId: isWebhookSource ? input.eventId : undefined,
          paymentId: paymentId || undefined,
          razorpayOrderId: razorpayOrderId || undefined,
          nextStatus: "Pending Capture",
        }).catch(() => undefined);
      } else if (
        txResult.outcome === "order_confirmed_by_webhook" ||
        txResult.outcome === "already_confirmed_idempotent"
      ) {
        await recordOrderActivity(db, {
          orderId: matchedOrderId,
          eventId: buildDeterministicActivityId("payment_captured", paymentId || input.eventId),
          eventType: "payment_captured",
          label: `Payment captured (${paymentId})`,
          actor: "gateway",
          source: activitySource,
          gatewayEventAt: gatewayCreatedTsPost,
          webhookReceivedAt: isWebhookSource ? FieldValue.serverTimestamp() : undefined,
          webhookEventId: isWebhookSource ? input.eventId : undefined,
          paymentId: paymentId || undefined,
          razorpayOrderId: razorpayOrderId || undefined,
          nextStatus: "Captured",
        }).catch(() => undefined);
        await recordOrderActivity(db, {
          orderId: matchedOrderId,
          eventId: buildDeterministicActivityId("order_confirmed", matchedOrderId),
          eventType: "order_confirmed",
          label: `Order confirmed after verified captured payment`,
          actor: "system",
          source: activitySource,
          gatewayEventAt: gatewayCreatedTsPost,
          webhookReceivedAt: isWebhookSource ? FieldValue.serverTimestamp() : undefined,
          webhookEventId: isWebhookSource ? input.eventId : undefined,
          paymentId: paymentId || undefined,
          razorpayOrderId: razorpayOrderId || undefined,
          nextStatus: "confirmed",
        }).catch(() => undefined);
      } else if (txResult.outcome === "marked_failed") {
        await recordOrderActivity(db, {
          orderId: matchedOrderId,
          eventId: buildDeterministicActivityId("payment_failed", paymentId || input.eventId),
          eventType: "payment_failed",
          label: `Payment failed at gateway${paymentId ? ` (${paymentId})` : ""}`,
          actor: "gateway",
          source: activitySource,
          gatewayEventAt: gatewayCreatedTsPost,
          webhookReceivedAt: isWebhookSource ? FieldValue.serverTimestamp() : undefined,
          webhookEventId: isWebhookSource ? input.eventId : undefined,
          paymentId: paymentId || undefined,
          razorpayOrderId: razorpayOrderId || undefined,
          note: clampText(p.error_description || p.error_reason || "", 300) || undefined,
          nextStatus: "Payment Failed",
        }).catch(() => undefined);
      } else if (txResult.outcome === "duplicate_payment_flagged") {
        await recordOrderActivity(db, {
          orderId: matchedOrderId,
          eventId: buildDeterministicActivityId("duplicate_payment_detected", paymentId || input.eventId),
          eventType: "duplicate_payment_detected",
          label: `Duplicate payment detected (${paymentId}) — queued for refund review`,
          actor: "gateway",
          source: activitySource,
          gatewayEventAt: gatewayCreatedTsPost,
          webhookReceivedAt: isWebhookSource ? FieldValue.serverTimestamp() : undefined,
          webhookEventId: isWebhookSource ? input.eventId : undefined,
          paymentId: paymentId || undefined,
          razorpayOrderId: razorpayOrderId || undefined,
          nextStatus: "Refund Pending",
        }).catch(() => undefined);
      } else if (
        txResult.outcome === "flagged_refund_amount_mismatch" ||
        txResult.outcome === "flagged_refund_stock_unavailable"
      ) {
        await recordOrderActivity(db, {
          orderId: matchedOrderId,
          eventId: buildDeterministicActivityId("refund_requested", paymentId || input.eventId),
          eventType: "refund_requested",
          label:
            txResult.outcome === "flagged_refund_amount_mismatch"
              ? "Refund flagged: payment amount mismatch"
              : "Refund flagged: item out of stock",
          actor: "system",
          source: activitySource,
          gatewayEventAt: gatewayCreatedTsPost,
          webhookReceivedAt: isWebhookSource ? FieldValue.serverTimestamp() : undefined,
          webhookEventId: isWebhookSource ? input.eventId : undefined,
          paymentId: paymentId || undefined,
          razorpayOrderId: razorpayOrderId || undefined,
          note: String(orderData?.refundReason || "") || undefined,
          nextStatus: "Refund Required",
        }).catch(() => undefined);
      }
    }

    await eventRef.update({
      outcome: txResult.outcome,
      paymentId: paymentId.slice(0, 64),
      razorpayOrderId: razorpayOrderId.slice(0, 64),
      processedAt: FieldValue.serverTimestamp(),
    });

    return {
      duplicate: false,
      outcome: txResult.outcome,
      orderId: matchedOrderId,
      paymentId,
      emailSent,
      cartCleared,
    };
  } catch (err) {
    // Release dedupe marker on transient failure so Razorpay retries cleanly
    await eventRef.delete().catch(() => undefined);
    throw err;
  }
}
