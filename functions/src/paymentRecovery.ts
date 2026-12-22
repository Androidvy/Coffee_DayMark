import crypto from "node:crypto";
import type { Auth } from "firebase-admin/auth";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { onCall, onRequest, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";

const ADMIN_BOOTSTRAP_EMAIL = "sivaprakashpalraj@gmail.com";
const RZP_PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;
const RZP_ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;
const RZP_REFUND_ID_RE = /^rfnd_[A-Za-z0-9]{6,40}$/;

const SUPPORTED_WEBHOOK_EVENTS = new Set([
  "payment.authorized",
  "payment.captured",
  "payment.failed",
  "order.paid",
  "refund.processed",
  "refund.failed",
]);

const UPI_HANDLE_TO_APP: ReadonlyArray<[RegExp, string]> = [
  [/@(okaxis|okhdfcbank|okicici|oksbi|okbizaxis)$/i, "Google Pay"],
  [/@(ybl|ibl|axl)$/i, "PhonePe"],
  [/@(paytm|ptsbi|pthdfc|ptaxis|ptyes|ptsb)$/i, "Paytm"],
];

interface RazorpayEntity {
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
}

interface RazorpayRefundEntity {
  id?: string;
  payment_id?: string;
  amount?: number;
  status?: string;
  notes?: Record<string, unknown>;
}

function getRazorpayEnv() {
  const keyId = (process.env.RAZORPAY_KEY_ID || "").trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
  const mode: "test" | "live" = keyId.startsWith("rzp_live_") ? "live" : "test";
  return {
    keyId,
    keySecret,
    webhookSecret,
    mode,
    configured: Boolean(keyId && keySecret),
  };
}

function buildBasicAuth(keyId: string, keySecret: string): string {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
}

function verifyWebhookSignature(rawBody: Buffer | string, signature: string, secret: string): boolean {
  const trimmed = signature.trim();
  if (!secret || !/^[a-f0-9]{64}$/i.test(trimmed)) return false;
  const expectedHex = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(trimmed, "hex");
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function sanitizeText(raw: unknown, maxLen: number): string {
  return String(raw ?? "")
    .replace(/\b(?:\d[ -]*?){12,19}\b/g, "[redacted]")
    .replace(/\b(?:cvv|cvc|pin|otp)\s*[:=-]?\s*\d{3,8}\b/gi, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function normalizeMethodLabel(raw: unknown): "UPI" | "Card" | "Netbanking" | "Wallet" | "EMI" | "Online" {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "upi") return "UPI";
  if (val === "card" || val === "credit_card" || val === "debit_card") return "Card";
  if (val === "netbanking" || val === "net_banking") return "Netbanking";
  if (val === "wallet") return "Wallet";
  if (val === "emi" || val === "cardless_emi" || val === "paylater") return "EMI";
  return "Online";
}

function extractSafePaymentDetails(entity: RazorpayEntity | null | undefined) {
  const method = normalizeMethodLabel(entity?.method);
  const acq = entity?.acquirer_data;
  const rawRef =
    acq?.upi_transaction_id || acq?.rrn || acq?.bank_transaction_id || acq?.auth_code || "";
  const transactionRef = String(rawRef).replace(/[^A-Za-z0-9_.:/-]/g, "").trim().slice(0, 64);

  if (method === "UPI") {
    const vpa = String(entity?.vpa || entity?.upi?.vpa || "").trim();
    let appLabel = "";
    if (vpa.includes("@")) {
      const handle = vpa.slice(vpa.lastIndexOf("@"));
      for (const [pattern, label] of UPI_HANDLE_TO_APP) {
        if (pattern.test(handle)) {
          appLabel = label;
          break;
        }
      }
    }
    return {
      method,
      paymentMethodDetail: appLabel || "UPI",
      methodProvider: appLabel,
      transactionRef,
    };
  }

  if (method === "Card") {
    const cardType = String(entity?.card?.type || "").trim().toLowerCase();
    const cardNetwork = String(entity?.card?.network || "")
      .replace(/[^A-Za-z0-9 -]/g, "")
      .trim()
      .slice(0, 32);
    return {
      method,
      paymentMethodDetail:
        cardType === "credit" ? "Credit Card" : cardType === "debit" ? "Debit Card" : "Card",
      methodProvider: cardNetwork,
      transactionRef,
    };
  }

  if (method === "Netbanking") {
    const bankCode = String(entity?.bank || "").replace(/[^A-Za-z0-9 -]/g, "").trim().slice(0, 32);
    return {
      method,
      paymentMethodDetail: "Net Banking",
      methodProvider: bankCode,
      transactionRef,
    };
  }

  if (method === "Wallet") {
    const wallet = String(entity?.wallet || "").replace(/[^A-Za-z0-9 -]/g, "").trim().slice(0, 32);
    return {
      method,
      paymentMethodDetail: "Wallet",
      methodProvider: wallet,
      transactionRef,
    };
  }

  return {
    method,
    paymentMethodDetail: method,
    methodProvider: "",
    transactionRef,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs = 12_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function createPaymentRecoveryHandlers(db: Firestore, adminAuth: Auth) {
  async function assertAdminCaller(
    auth: { uid: string; token: Record<string, unknown> } | undefined
  ): Promise<void> {
    if (!auth || auth.token.email_verified !== true) {
      throw new HttpsError("unauthenticated", "Sign in with a verified administrator account.");
    }
    const userRecord = await adminAuth.getUser(auth.uid);
    if (userRecord.disabled || !userRecord.emailVerified) {
      throw new HttpsError("permission-denied", "Administrator account is not active.");
    }
    const email = String(auth.token.email || userRecord.email || "").toLowerCase();
    const hasClaim = auth.token.admin === true;
    const adminDoc = await db.collection("admins").doc(auth.uid).get();
    if (!hasClaim && email !== ADMIN_BOOTSTRAP_EMAIL && !adminDoc.exists) {
      throw new HttpsError("permission-denied", "Administrator privileges required.");
    }
  }

  /**
   * Deduplicated transactional email writer + optional Resend sender.
   * Uses a deterministic Firestore doc ID in `emailOutbox/{dedupeKey}` so retries
   * and duplicate webhooks never send duplicate emails.
   */
  async function queueAndSendEmail(input: {
    dedupeKey: string;
    type: "order_confirmation" | "payment_pending" | "payment_failed" | "refund_update";
    to: string;
    subject: string;
    htmlBody: string;
    orderId?: string;
    paymentId?: string;
  }): Promise<boolean> {
    const to = sanitizeText(input.to, 160);
    if (!to || !to.includes("@")) return false;
    const docId = sanitizeDocId(input.dedupeKey);
    const outboxRef = db.collection("emailOutbox").doc(docId);

    const claimed = await db.runTransaction(async (tx) => {
      const existing = await tx.get(outboxRef);
      if (existing.exists) return false;
      tx.set(outboxRef, {
        dedupeKey: docId,
        type: input.type,
        to,
        subject: sanitizeText(input.subject, 200),
        orderId: sanitizeText(input.orderId || "", 64),
        paymentId: sanitizeText(input.paymentId || "", 64),
        status: "queued_no_provider",
        createdAt: FieldValue.serverTimestamp(),
      });
      return true;
    });

    if (!claimed) return false;

    const resendKey = (process.env.RESEND_API_KEY || "").trim();
    const emailFrom = (process.env.EMAIL_FROM || "").trim();
    if (!resendKey || !emailFrom) {
      return false;
    }

    try {
      const resp = await fetchJsonWithTimeout(
        "https://api.resend.com/emails",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: emailFrom,
            to: [to],
            subject: sanitizeText(input.subject, 200),
            html: input.htmlBody,
          }),
        },
        10_000
      );
      const data = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
      if (resp.ok) {
        await outboxRef.update({
          status: "sent",
          providerMessageId: sanitizeText(data.id || "", 128),
        });
        if (input.type === "order_confirmation" && input.orderId) {
          await db.collection("orders").doc(input.orderId).update({
            confirmationEmailSent: true,
            confirmationEmailSentAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        return true;
      }
      await outboxRef.update({
        status: "failed",
        error: sanitizeText(data.message || `HTTP ${resp.status}`, 300),
      });
      return false;
    } catch (err) {
      await outboxRef.update({
        status: "failed",
        error: sanitizeText(err instanceof Error ? err.message : "Email dispatch failed", 300),
      });
      return false;
    }
  }

  /**
   * Matches an existing DAYMARK order by notes.orderId, razorpayOrderId,
   * razorpayPaymentId, or legacy ord-rzp-{paymentId}.
   */
  async function findOrderForPayment(params: {
    notesOrderId?: string;
    razorpayOrderId?: string;
    paymentId?: string;
  }): Promise<string | null> {
    if (params.notesOrderId && /^[a-zA-Z0-9_-]{2,128}$/.test(params.notesOrderId)) {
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

      const legacyRef = await db.collection("orders").doc(`ord-rzp-${params.paymentId}`).get();
      if (legacyRef.exists) return legacyRef.id;
    }
    return null;
  }

  /**
   * Authoritative server-side payment -> order confirmation & recovery engine.
   * Executes inside a Firestore transaction to guarantee:
   * - Idempotent order confirmation (no duplicates)
   * - Stock deducted exactly once (`stockDeducted: true`)
   * - `refund_required` if stock became unavailable before recovery
   * - Duplicate payment detection on already-confirmed orders
   * - Separate payment ledger entry for every distinct `pay_...` ID
   */
  async function confirmOrderFromVerifiedPayment(input: {
    paymentEntity: RazorpayEntity;
    eventId: string;
    verificationSource: "razorpay_webhook" | "razorpay_status_check" | "razorpay_verified";
    mode: "test" | "live";
    recoveredFromPayment: boolean;
  }): Promise<{ outcome: string; orderId?: string }> {
    const p = input.paymentEntity;
    const paymentId = String(p.id || "").trim();
    const razorpayOrderId = String(p.order_id || "").trim();
    const rawStatus = String(p.status || "").trim().toLowerCase();
    const amountInRupees = typeof p.amount === "number" ? Math.round(p.amount) / 100 : 0;
    const safeDetails = extractSafePaymentDetails(p);
    const notesOrderId = typeof p.notes?.orderId === "string" ? p.notes.orderId.trim() : "";

    const matchedOrderId = await findOrderForPayment({
      notesOrderId,
      razorpayOrderId,
      paymentId,
    });

    // Find existing payment attempt doc by paymentId (preferred) or create a dedicated doc ID
    let paymentAttemptId = "";
    if (paymentId && RZP_PAYMENT_ID_RE.test(paymentId)) {
      const existingByPay = await db
        .collection("payments")
        .where("paymentId", "==", paymentId)
        .limit(1)
        .get();
      if (!existingByPay.empty) {
        paymentAttemptId = existingByPay.docs[0].id;
      } else {
        paymentAttemptId = sanitizeDocId(`pay-attempt-${paymentId}`);
      }
    }

    // If no order exists yet in Firestore, still persist the verified payment ledger entry
    // so Admin Recovery surfaces it immediately as an unlinked successful/failed payment.
    if (!matchedOrderId) {
      if (paymentAttemptId) {
        const payRef = db.collection("payments").doc(paymentAttemptId);
        const mappedStatus =
          rawStatus === "captured" || rawStatus === "authorized"
            ? "Success"
            : rawStatus === "failed"
              ? "Failed"
              : "Pending";
        await db.runTransaction(async (tx) => {
          const snap = await tx.get(payRef);
          const customerId = String(p.notes?.userId || snap.data()?.customerId || "unlinked_customer")
            .replace(/[^a-zA-Z0-9_-]/g, "_")
            .slice(0, 128);
          const customerEmail = sanitizeText(p.notes?.email || snap.data()?.customerEmail || "", 160);
          if (snap.exists) {
            tx.update(payRef, {
              paymentId,
              razorpayOrderId: razorpayOrderId || snap.data()?.razorpayOrderId || "",
              method: safeDetails.method,
              paymentMethodDetail: safeDetails.paymentMethodDetail,
              methodProvider: safeDetails.methodProvider,
              transactionRef: safeDetails.transactionRef,
              status: mappedStatus,
              rawGatewayStatus: mappedStatus === "Success" ? rawStatus : mappedStatus === "Failed" ? "failed" : "pending",
              failureReason:
                mappedStatus === "Failed"
                  ? sanitizeText(p.error_description || p.error_reason || "Payment failed at gateway.", 300)
                  : "",
              failureCode: mappedStatus === "Failed" ? sanitizeText(p.error_code || "payment_failed", 64) : "",
              verificationSource: input.verificationSource,
              verified: mappedStatus === "Success",
              mode: input.mode,
              lastWebhookEventId: sanitizeText(input.eventId, 128),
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
              rawGatewayStatus: mappedStatus === "Success" ? rawStatus : mappedStatus === "Failed" ? "failed" : "pending",
              failureReason:
                mappedStatus === "Failed"
                  ? sanitizeText(p.error_description || p.error_reason || "Payment failed at gateway.", 300)
                  : "",
              failureCode: mappedStatus === "Failed" ? sanitizeText(p.error_code || "payment_failed", 64) : "",
              verificationSource: input.verificationSource,
              verified: mappedStatus === "Success",
              mode: input.mode,
              attemptNumber: 1,
              lastWebhookEventId: sanitizeText(input.eventId, 128),
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        });
      }
      return { outcome: "unlinked_order_recorded" };
    }

    const orderRef = db.collection("orders").doc(matchedOrderId);
    const txResult = await db.runTransaction(async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) return { outcome: "order_missing", orderData: null as Record<string, unknown> | null };

      const order = orderSnap.data() || {};
      const orderNumber = String(order.orderNumber || matchedOrderId);
      const userId = String(order.userId || "");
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

      const upsertPayment = (patch: Record<string, unknown>) => {
        if (!payRef) return;
        if (paySnap?.exists) {
          tx.update(payRef, {
            ...patch,
            orderId: matchedOrderId,
            orderNumber,
            razorpayOrderId: razorpayOrderId || existingRzpOrderId,
            lastWebhookEventId: sanitizeText(input.eventId, 128),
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
            customerEmail: sanitizeText(order.email || "", 160),
            customerName: sanitizeText(
              `${String((order.address as Record<string, unknown> | undefined)?.firstName || "")} ${String((order.address as Record<string, unknown> | undefined)?.lastName || "")}`.trim() ||
                "Customer",
              120
            ),
            amount: amountInRupees || finalTotal,
            currency: "INR",
            method: safeDetails.method,
            paymentMethodDetail: safeDetails.paymentMethodDetail,
            methodProvider: safeDetails.methodProvider,
            transactionRef: safeDetails.transactionRef,
            attemptNumber: 1,
            lastWebhookEventId: sanitizeText(input.eventId, 128),
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
            ...patch,
          });
        }
      };

      // Case 1: Gateway reported failed payment
      if (rawStatus === "failed") {
        upsertPayment({
          status: "Failed",
          rawGatewayStatus: "failed",
          verified: false,
          verificationSource: input.verificationSource,
          mode: input.mode,
          failureReason: sanitizeText(p.error_description || p.error_reason || "Payment failed at gateway.", 300),
          failureCode: sanitizeText(p.error_code || "payment_failed", 64),
        });
        if (existingOrderStatus !== "confirmed" && existingPaymentStatus !== "Paid") {
          tx.update(orderRef, {
            paymentStatus: "Payment Failed",
            razorpayPaymentId: paymentId || existingPaymentId,
            updatedAt: FieldValue.serverTimestamp(),
          });
          return { outcome: "marked_failed", orderData: order };
        }
        return { outcome: "failed_ignored_confirmed", orderData: order };
      }

      // Case 2: Still pending/created
      if (rawStatus !== "captured" && rawStatus !== "authorized") {
        upsertPayment({
          status: "Pending",
          rawGatewayStatus: rawStatus === "pending" ? "pending" : "created",
          verified: false,
          verificationSource: input.verificationSource,
          mode: input.mode,
          failureReason: "",
          failureCode: "",
        });
        return { outcome: "still_pending", orderData: order };
      }

      // Case 3: Captured/authorized validation
      if (!RZP_PAYMENT_ID_RE.test(paymentId)) {
        return { outcome: "rejected_invalid_payment_id", orderData: order };
      }
      if (
        existingRzpOrderId &&
        razorpayOrderId &&
        existingRzpOrderId !== razorpayOrderId &&
        existingOrderStatus !== "confirmed"
      ) {
        return { outcome: "rejected_order_mismatch", orderData: order };
      }
      if (finalTotal > 0 && amountInRupees > 0 && Math.abs(finalTotal - amountInRupees) > 1) {
        tx.update(orderRef, {
          orderStatus: "refund_required",
          paymentStatus: "Refund Required",
          refundStatus: "pending",
          refundReason: `Amount mismatch: captured ₹${amountInRupees}, order total ₹${finalTotal}.`,
          updatedAt: FieldValue.serverTimestamp(),
        });
        upsertPayment({
          status: "Success",
          rawGatewayStatus: rawStatus,
          verified: true,
          verificationSource: input.verificationSource,
          mode: input.mode,
          failureReason: `Amount mismatch: captured ₹${amountInRupees}, order total ₹${finalTotal}.`,
          failureCode: "amount_mismatch",
        });
        return { outcome: "flagged_refund_amount_mismatch", orderData: order };
      }

      // Case 4: Order already confirmed / Paid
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
            verificationSource: input.verificationSource,
            mode: input.mode,
            isDuplicate: true,
            refundStatus: "pending",
            refundReason: `Duplicate payment detected for order already paid via ${existingPaymentId}.`,
            failureReason: "",
            failureCode: "",
          });
          return { outcome: "duplicate_payment_flagged", orderData: order };
        }
        upsertPayment({
          status: "Success",
          rawGatewayStatus: rawStatus,
          verified: true,
          verificationSource: input.verificationSource,
          mode: input.mode,
          failureReason: "",
          failureCode: "",
        });
        return { outcome: "already_confirmed_idempotent", orderData: order };
      }

      // Case 5: Order already flagged refund_required/refunded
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
            verificationSource: input.verificationSource,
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

      // Case 6: Verify live stock & deduct exactly once
      if (!existingStockDeducted) {
        const productChecks = await Promise.all(
          items.map(async (item) => {
            const pId = String(item.id || "");
            const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
            const ref = db.collection("products").doc(pId);
            const snap = await tx.get(ref);
            return { item, pId, qty, ref, snap };
          })
        );

        for (const check of productChecks) {
          if (!check.pId || check.qty <= 0) continue;
          const pData = check.snap.data() || {};
          const currentStock = Math.max(0, Math.floor(Number(pData.stock) || 0));
          const isAvail = Boolean(pData.isAvailable);
          if (!check.snap.exists || !isAvail || currentStock < check.qty) {
            const name = sanitizeText(pData.name || check.item.name || check.pId, 80);
            const refundReason = `${name} became unavailable (needed ${check.qty}, available ${currentStock}) before order recovery.`;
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
              verificationSource: input.verificationSource,
              mode: input.mode,
              refundStatus: "pending",
              refundReason,
              failureReason: "",
              failureCode: "",
            });
            return { outcome: "flagged_refund_stock_unavailable", orderData: { ...order, refundReason } };
          }
        }

        for (const check of productChecks) {
          if (!check.pId || check.qty <= 0 || !check.snap.exists) continue;
          const currentStock = Math.max(0, Math.floor(Number(check.snap.data()?.stock) || 0));
          const nextStock = Math.max(0, currentStock - check.qty);
          tx.update(check.ref, {
            stock: nextStock,
            isAvailable: nextStock > 0,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      tx.update(orderRef, {
        orderStatus: "confirmed",
        paymentStatus: "Paid",
        stockDeducted: true,
        razorpayOrderId: razorpayOrderId || existingRzpOrderId,
        razorpayPaymentId: paymentId,
        razorpayMode: input.mode,
        recoveredFromPayment: input.recoveredFromPayment,
        ...(input.recoveredFromPayment
          ? {
              recoveredAt: FieldValue.serverTimestamp(),
              recoveryReason: sanitizeText(`Recovered via ${input.verificationSource}`, 300),
            }
          : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });

      upsertPayment({
        status: "Success",
        rawGatewayStatus: rawStatus,
        verified: true,
        verificationSource: input.verificationSource,
        mode: input.mode,
        recoveredOrder: input.recoveredFromPayment,
        failureReason: "",
        failureCode: "",
      });

      // Clear user cart items for the confirmed order
      if (userId) {
        for (const item of items) {
          const pId = String(item.id || "");
          if (pId) {
            tx.delete(db.collection("users").doc(userId).collection("cart").doc(pId));
          }
        }
      }

      return { outcome: input.recoveredFromPayment ? "order_recovered_and_confirmed" : "order_confirmed", orderData: order };
    });

    // Send deduplicated transactional notifications AFTER transaction commits
    const orderData = txResult.orderData;
    const customerEmail = String(orderData?.email || "");
    const orderNumber = String(orderData?.orderNumber || matchedOrderId);
    const totalAmount = Number(orderData?.finalTotal) || amountInRupees;

    if (
      customerEmail &&
      (txResult.outcome === "order_confirmed" ||
        txResult.outcome === "order_recovered_and_confirmed" ||
        (txResult.outcome === "already_confirmed_idempotent" && !orderData?.confirmationEmailSent))
    ) {
      await queueAndSendEmail({
        dedupeKey: `order-confirm-${matchedOrderId}`,
        type: "order_confirmation",
        to: customerEmail,
        subject: `DAYMARK Order Confirmed (${orderNumber})`,
        htmlBody: `<div style="font-family:Georgia,serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 8px;">Order Confirmed — ${escapeHtml(orderNumber)}</h2>
          <p style="font-family:sans-serif;font-size:14px;line-height:1.6;">Thank you for your order with DAYMARK Specialty Coffee. We have verified your payment of <strong>₹${totalAmount.toLocaleString("en-IN")}</strong> (Payment ID: <code>${escapeHtml(paymentId)}</code>).</p>
          <p style="font-family:sans-serif;font-size:13px;color:#555;">We will roast and pack your coffee fresh and send dispatch details shortly.</p>
        </div>`,
        orderId: matchedOrderId,
        paymentId,
      });
    } else if (customerEmail && txResult.outcome === "marked_failed") {
      await queueAndSendEmail({
        dedupeKey: `payment-failed-${paymentId || matchedOrderId}`,
        type: "payment_failed",
        to: customerEmail,
        subject: `Payment could not be completed (${orderNumber})`,
        htmlBody: `<div style="font-family:sans-serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 8px;">Payment Failed</h2>
          <p style="font-size:14px;line-height:1.6;">Your payment attempt for order <strong>${escapeHtml(orderNumber)}</strong> was not completed. No stock was deducted and your order has not been confirmed. You can retry securely from your checkout page.</p>
        </div>`,
        orderId: matchedOrderId,
        paymentId,
      });
    } else if (customerEmail && txResult.outcome === "flagged_refund_stock_unavailable") {
      await queueAndSendEmail({
        dedupeKey: `refund-req-${matchedOrderId}`,
        type: "refund_update",
        to: customerEmail,
        subject: `Action Needed: Refund Queued for ${orderNumber}`,
        htmlBody: `<div style="font-family:sans-serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 8px;">Payment Received — Refund Queued</h2>
          <p style="font-size:14px;line-height:1.6;">We received your payment of <strong>₹${totalAmount.toLocaleString("en-IN")}</strong> (${escapeHtml(paymentId)}), but one of the items sold out before confirmation. Please do not pay again — our team has queued a full refund.</p>
        </div>`,
        orderId: matchedOrderId,
        paymentId,
      });
    }

    return { outcome: txResult.outcome, orderId: matchedOrderId };
  }

  /**
   * Handles Razorpay refund.processed and refund.failed webhook events.
   */
  async function handleRefundWebhook(refund: RazorpayRefundEntity, eventType: string) {
    const refundId = String(refund.id || "").trim();
    const paymentId = String(refund.payment_id || "").trim();
    const amountInRupees = typeof refund.amount === "number" ? Math.round(refund.amount) / 100 : 0;
    const isProcessed = eventType === "refund.processed";

    const orderId = await findOrderForPayment({ paymentId });
    if (orderId) {
      const orderRef = db.collection("orders").doc(orderId);
      const orderSnap = await orderRef.get();
      if (orderSnap.exists) {
        const order = orderSnap.data() || {};
        await orderRef.update({
          refundId: RZP_REFUND_ID_RE.test(refundId) ? refundId : order.refundId || "",
          refundStatus: isProcessed ? "processed" : "failed",
          ...(isProcessed
            ? {
                orderStatus: "refunded",
                paymentStatus: "Refunded",
                refundAmount: amountInRupees || Number(order.finalTotal) || 0,
                refundedAt: FieldValue.serverTimestamp(),
              }
            : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });

        const customerEmail = String(order.email || "");
        if (customerEmail && isProcessed && refundId) {
          await queueAndSendEmail({
            dedupeKey: `refund-${refundId}`,
            type: "refund_update",
            to: customerEmail,
            subject: `Refund Processed (${String(order.orderNumber || orderId)})`,
            htmlBody: `<div style="font-family:sans-serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
              <h2>Refund Processed</h2>
              <p>A refund of <strong>₹${(amountInRupees || Number(order.finalTotal) || 0).toLocaleString("en-IN")}</strong> (Refund ID: <code>${escapeHtml(refundId)}</code>) has been processed for payment <code>${escapeHtml(paymentId)}</code>.</p>
            </div>`,
            orderId,
            paymentId,
          });
        }
      }
    }

    if (paymentId) {
      const payQ = await db.collection("payments").where("paymentId", "==", paymentId).limit(1).get();
      if (!payQ.empty) {
        await payQ.docs[0].ref.update({
          refundId: RZP_REFUND_ID_RE.test(refundId) ? refundId : "",
          refundStatus: isProcessed ? "processed" : "failed",
          ...(isProcessed
            ? {
                rawGatewayStatus: "refunded",
                refundAmount: amountInRupees,
                refundedAt: FieldValue.serverTimestamp(),
              }
            : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }
  }

  /**
   * Scans awaiting_payment prepaid orders older than 90s and reconciles each
   * against Razorpay's official API.
   */
  async function runReconciliationBatch(): Promise<{
    scanned: number;
    recovered: number;
    failed: number;
    refundRequired: number;
    pending: number;
    skippedReason?: string;
  }> {
    const rzp = getRazorpayEnv();
    if (!rzp.configured) {
      return {
        scanned: 0,
        recovered: 0,
        failed: 0,
        refundRequired: 0,
        pending: 0,
        skippedReason: "RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not configured in Cloud Functions env.",
      };
    }

    const snap = await db
      .collection("orders")
      .where("orderStatus", "==", "awaiting_payment")
      .limit(50)
      .get();

    const nowMs = Date.now();
    let scanned = 0;
    let recovered = 0;
    let failed = 0;
    let refundRequired = 0;
    let pending = 0;

    for (const docSnap of snap.docs) {
      const order = docSnap.data() || {};
      if (order.paymentMethod !== "prepaid") continue;
      const rzpOrderId = String(order.razorpayOrderId || "").trim();
      if (!RZP_ORDER_ID_RE.test(rzpOrderId)) continue;

      const createdAtMs =
        typeof order.createdAt?.toMillis === "function" ? order.createdAt.toMillis() : 0;
      if (createdAtMs && nowMs - createdAtMs < 90_000) continue;

      scanned += 1;
      try {
        const resp = await fetchJsonWithTimeout(
          `https://api.razorpay.com/v1/orders/${encodeURIComponent(rzpOrderId)}/payments`,
          {
            method: "GET",
            headers: { Authorization: buildBasicAuth(rzp.keyId, rzp.keySecret) },
          },
          10_000
        );
        if (!resp.ok) {
          pending += 1;
          continue;
        }
        const json = (await resp.json().catch(() => ({}))) as { items?: RazorpayEntity[] };
        const items = Array.isArray(json.items) ? json.items : [];
        if (items.length === 0) {
          pending += 1;
          continue;
        }
        // Prefer captured/authorized payment if multiple attempts exist
        const winner =
          items.find((it) => it.status === "captured") ||
          items.find((it) => it.status === "authorized") ||
          items[0];
        const res = await confirmOrderFromVerifiedPayment({
          paymentEntity: winner,
          eventId: `reconcile-${winner.id || rzpOrderId}-${Date.now()}`,
          verificationSource: "razorpay_status_check",
          mode: rzp.mode,
          recoveredFromPayment: true,
        });
        if (res.outcome === "order_recovered_and_confirmed" || res.outcome === "order_confirmed") {
          recovered += 1;
        } else if (res.outcome === "flagged_refund_stock_unavailable" || res.outcome === "flagged_refund_amount_mismatch") {
          refundRequired += 1;
        } else if (res.outcome === "marked_failed") {
          failed += 1;
        } else {
          pending += 1;
        }
      } catch (err) {
        logger.warn("Reconciliation lookup failed for order", {
          orderId: docSnap.id,
          rzpOrderId,
          error: err instanceof Error ? err.message : String(err),
        });
        pending += 1;
      }
    }

    return { scanned, recovered, failed, refundRequired, pending };
  }

  /**
   * Authoritative Razorpay Webhook HTTP endpoint (Cloud Functions v2).
   * Configure in Razorpay Dashboard → Webhooks:
   * Events: payment.captured, payment.authorized, order.paid, payment.failed, refund.processed, refund.failed
   */
  const razorpayWebhook = onRequest(
    { region: "asia-south1", cors: false },
    async (req, res) => {
      if (req.method !== "POST") {
        res.status(405).json({ error: "Method not allowed." });
        return;
      }
      const rzp = getRazorpayEnv();
      if (!rzp.webhookSecret) {
        res.status(503).json({ error: "RAZORPAY_WEBHOOK_SECRET is not configured." });
        return;
      }

      const rawBody = req.rawBody;
      const signature = String(req.headers["x-razorpay-signature"] || "");
      if (!rawBody || !verifyWebhookSignature(rawBody, signature, rzp.webhookSecret)) {
        res.status(401).json({ error: "Invalid webhook signature." });
        return;
      }

      let parsed: {
        event?: string;
        payload?: {
          payment?: { entity?: RazorpayEntity };
          order?: { entity?: { id?: string; amount?: number; notes?: Record<string, unknown> } };
          refund?: { entity?: RazorpayRefundEntity };
        };
      };
      try {
        parsed = JSON.parse(rawBody.toString("utf8"));
      } catch {
        res.status(400).json({ error: "Invalid JSON payload." });
        return;
      }

      const eventType = String(parsed.event || "").trim();
      const paymentEntity = parsed.payload?.payment?.entity;
      const orderEntity = parsed.payload?.order?.entity;
      const refundEntity = parsed.payload?.refund?.entity;

      const headerEventId = String(req.headers["x-razorpay-event-id"] || "").trim();
      const eventId = sanitizeDocId(
        headerEventId ||
          `${eventType}-${paymentEntity?.id || refundEntity?.id || orderEntity?.id || "evt"}-${paymentEntity?.status || refundEntity?.status || ""}`
      );

      // Persistent Firestore deduplication
      const eventRef = db.collection("webhookEvents").doc(eventId);
      const isDuplicate = await db.runTransaction(async (tx) => {
        const snap = await tx.get(eventRef);
        if (snap.exists) return true;
        tx.set(eventRef, {
          eventId,
          eventType,
          paymentId: sanitizeText(paymentEntity?.id || refundEntity?.payment_id || "", 64),
          razorpayOrderId: sanitizeText(paymentEntity?.order_id || orderEntity?.id || "", 64),
          outcome: SUPPORTED_WEBHOOK_EVENTS.has(eventType) ? "processing" : "ignored",
          processedAt: FieldValue.serverTimestamp(),
        });
        return false;
      });

      if (isDuplicate) {
        res.status(200).json({ received: true, duplicate: true, eventId });
        return;
      }

      if (!SUPPORTED_WEBHOOK_EVENTS.has(eventType)) {
        res.status(200).json({ received: true, ignored: true, eventId });
        return;
      }

      try {
        let outcome = "ignored";
        if (eventType === "refund.processed" || eventType === "refund.failed") {
          await handleRefundWebhook(refundEntity || {}, eventType);
          outcome = eventType;
        } else {
          const entity: RazorpayEntity = paymentEntity || {
            order_id: orderEntity?.id,
            amount: orderEntity?.amount,
            status: eventType === "order.paid" ? "captured" : "pending",
            notes: orderEntity?.notes,
          };
          if (eventType === "order.paid" && entity.status !== "captured") {
            entity.status = "captured";
          }
          const result = await confirmOrderFromVerifiedPayment({
            paymentEntity: entity,
            eventId,
            verificationSource: "razorpay_webhook",
            mode: rzp.mode,
            recoveredFromPayment: true,
          });
          outcome = result.outcome;
        }

        await eventRef.update({ outcome });
        res.status(200).json({ received: true, duplicate: false, eventId, outcome });
      } catch (err) {
        logger.error("Error processing Razorpay webhook", {
          eventId,
          eventType,
          error: err instanceof Error ? err.message : String(err),
        });
        // Remove dedupe marker on unexpected transient failure so Razorpay retries cleanly
        await eventRef.delete().catch(() => {});
        res.status(500).json({ error: "Temporary webhook processing error." });
      }
    }
  );

  const reconcilePendingPaymentsScheduled = onSchedule(
    {
      schedule: "every 10 minutes",
      region: "asia-south1",
      timeoutSeconds: 120,
    },
    async () => {
      const summary = await runReconciliationBatch();
      logger.info("Scheduled payment reconciliation finished", summary);
    }
  );

  const triggerPaymentReconciliation = onCall(
    { region: "asia-south1" },
    async (request) => {
      await assertAdminCaller(request.auth);
      return await runReconciliationBatch();
    }
  );

  const initiateOrderRefund = onCall(
    { region: "asia-south1" },
    async (request) => {
      await assertAdminCaller(request.auth);
      const rzp = getRazorpayEnv();
      if (!rzp.configured) {
        throw new HttpsError(
          "failed-precondition",
          "RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set in Cloud Functions env."
        );
      }

      const payload = (request.data || {}) as Record<string, unknown>;
      const orderId = sanitizeText(payload.orderId || "", 64);
      const paymentId = sanitizeText(payload.paymentId || "", 64);
      const reason = sanitizeText(payload.reason || "Order could not be fulfilled", 300);
      const amountInRupees = Number(payload.amountInRupees);

      if (!RZP_PAYMENT_ID_RE.test(paymentId)) {
        throw new HttpsError("invalid-argument", "Provide a valid Razorpay Payment ID (pay_...).");
      }

      const body: Record<string, unknown> = {
        notes: {
          orderId,
          reason,
          initiatedBy: String(request.auth?.token.email || request.auth?.uid || "admin"),
        },
      };
      if (Number.isFinite(amountInRupees) && amountInRupees > 0) {
        body.amount = Math.round(amountInRupees * 100);
      }

      const resp = await fetchJsonWithTimeout(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`,
        {
          method: "POST",
          headers: {
            Authorization: buildBasicAuth(rzp.keyId, rzp.keySecret),
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        },
        15_000
      );
      const data = (await resp.json().catch(() => ({}))) as {
        id?: string;
        amount?: number;
        status?: string;
        error?: { description?: string };
      };
      if (!resp.ok || !data.id) {
        throw new HttpsError(
          "failed-precondition",
          data.error?.description || "Razorpay rejected the refund request."
        );
      }

      const refundedRupees =
        typeof data.amount === "number" ? Math.round(data.amount) / 100 : amountInRupees || 0;
      const refundStatus = data.status === "processed" ? "processed" : "pending";

      if (orderId) {
        const orderRef = db.collection("orders").doc(orderId);
        await db.runTransaction(async (tx) => {
          const orderSnap = await tx.get(orderRef);
          if (!orderSnap.exists) return;
          const order = orderSnap.data() || {};
          // Restore stock ONLY if stock was actually deducted
          if (order.stockDeducted === true && Array.isArray(order.items)) {
            for (const rawItem of order.items as Array<Record<string, unknown>>) {
              const pId = String(rawItem.id || "");
              const qty = Math.max(0, Math.floor(Number(rawItem.qty) || 0));
              if (!pId || qty <= 0) continue;
              const pRef = db.collection("products").doc(pId);
              const pSnap = await tx.get(pRef);
              if (pSnap.exists) {
                const nextStock = Math.max(0, Math.floor(Number(pSnap.data()?.stock) || 0)) + qty;
                tx.update(pRef, {
                  stock: nextStock,
                  isAvailable: nextStock > 0,
                  updatedAt: FieldValue.serverTimestamp(),
                });
              }
            }
          }
          tx.update(orderRef, {
            orderStatus: refundStatus === "processed" ? "refunded" : "refund_required",
            paymentStatus: refundStatus === "processed" ? "Refunded" : "Refund Required",
            stockDeducted: false,
            refundId: data.id,
            refundStatus,
            refundAmount: refundedRupees,
            refundReason: reason,
            ...(refundStatus === "processed" ? { refundedAt: FieldValue.serverTimestamp() } : {}),
            updatedAt: FieldValue.serverTimestamp(),
          });
        });

        const orderSnap = await orderRef.get();
        const email = String(orderSnap.data()?.email || "");
        if (email) {
          await queueAndSendEmail({
            dedupeKey: `refund-${data.id}`,
            type: "refund_update",
            to: email,
            subject: `Refund Initiated (${String(orderSnap.data()?.orderNumber || orderId)})`,
            htmlBody: `<div style="font-family:sans-serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
              <h2>Refund Initiated</h2>
              <p>A refund of <strong>₹${refundedRupees.toLocaleString("en-IN")}</strong> (Refund ID: <code>${escapeHtml(data.id)}</code>) has been initiated for your order. Reason: ${escapeHtml(reason)}.</p>
            </div>`,
            orderId,
            paymentId,
          });
        }
      }

      const payQ = await db.collection("payments").where("paymentId", "==", paymentId).limit(1).get();
      if (!payQ.empty) {
        await payQ.docs[0].ref.update({
          refundId: data.id,
          refundStatus,
          refundAmount: refundedRupees,
          refundReason: reason,
          ...(refundStatus === "processed"
            ? { rawGatewayStatus: "refunded", refundedAt: FieldValue.serverTimestamp() }
            : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      return {
        refundId: data.id,
        refundStatus,
        refundAmount: refundedRupees,
      };
    }
  );

  return {
    razorpayWebhook,
    reconcilePendingPaymentsScheduled,
    triggerPaymentReconciliation,
    initiateOrderRefund,
  };
}
