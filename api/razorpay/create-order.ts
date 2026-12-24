import { FieldValue } from "firebase-admin/firestore";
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
import { getFirebaseAdminDb, sanitizeDocId } from "../_firebaseAdmin.js";
import {
  processVerifiedWebhookWithAdmin,
  type RazorpayWebhookPaymentEntity,
} from "../_webhookProcessor.js";
import {
  buildDeterministicActivityId,
  setImmutableMilestone,
  writeOrderActivityInTx,
} from "../_activityLog.js";

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{2,128}$/;
const RZP_ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;
const RETRY_IN_PROGRESS_WINDOW_MS = 10 * 60 * 1000;
const RETRY_CLICK_COOLDOWN_MS = 25 * 1000;

interface RazorpayOrderResponse {
  id?: string;
  amount?: number;
  currency?: string;
  created_at?: number;
  status?: string;
  error?: { description?: string; code?: string };
}

function toMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof val === "string") {
    const t = Date.parse(val);
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof val === "object") {
    if ("toMillis" in val && typeof (val as { toMillis?: unknown }).toMillis === "function") {
      return Number((val as { toMillis: () => number }).toMillis()) || 0;
    }
    if ("seconds" in val) {
      const secs = Number((val as { seconds?: unknown }).seconds);
      if (Number.isFinite(secs)) return secs * 1000;
    }
  }
  return 0;
}

async function createRazorpayOrderUpstream(params: {
  keyId: string;
  keySecret: string;
  amountInPaise: number;
  receipt: string;
  notes: Record<string, string>;
}): Promise<{ ok: boolean; status: number; data: RazorpayOrderResponse }> {
  const rzpResp = await fetchWithTimeoutAndRetry(
    "https://api.razorpay.com/v1/orders",
    {
      method: "POST",
      headers: {
        Authorization: buildRazorpayAuthHeader(params.keyId, params.keySecret),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: params.amountInPaise,
        currency: "INR",
        receipt: params.receipt,
        notes: params.notes,
      }),
    },
    { timeoutMs: 15_000, retries: 0 }
  );
  const data = (await rzpResp.json().catch(() => ({}))) as RazorpayOrderResponse;
  return { ok: rzpResp.ok && Boolean(data.id), status: rzpResp.status, data };
}

async function inspectExistingRazorpayOrders(
  razorpayOrderIds: string[],
  authHeader: string
): Promise<
  | { state: "captured"; payment: RazorpayWebhookPaymentEntity; razorpayOrderId: string }
  | { state: "pending"; payment: RazorpayWebhookPaymentEntity; razorpayOrderId: string }
  | { state: "clear" }
> {
  const nowSec = Math.floor(Date.now() / 1000);
  const uniqueIds = Array.from(new Set(razorpayOrderIds.filter((id) => RZP_ORDER_ID_RE.test(id)))).slice(0, 3);

  for (const rzpOrderId of uniqueIds) {
    try {
      const resp = await fetchWithTimeoutAndRetry(
        `https://api.razorpay.com/v1/orders/${encodeURIComponent(rzpOrderId)}/payments`,
        { method: "GET", headers: { Authorization: authHeader } },
        { timeoutMs: 10_000, retries: 1, retryDelaysMs: [400] }
      );
      if (!resp.ok) continue;
      const body = (await resp.json().catch(() => ({}))) as { items?: RazorpayWebhookPaymentEntity[] };
      const items = Array.isArray(body.items) ? body.items : [];
      const captured = items.find((p) => p.status === "captured" || p.status === "authorized");
      if (captured && captured.id) {
        return { state: "captured", payment: captured, razorpayOrderId: rzpOrderId };
      }
      const activePending = items.find((p) => {
        const st = String(p.status || "").toLowerCase();
        if (st !== "created" && st !== "pending") return false;
        const createdAtSec = typeof p.created_at === "number" ? p.created_at : 0;
        if (!createdAtSec) return true;
        return (nowSec - createdAtSec) * 1000 < RETRY_IN_PROGRESS_WINDOW_MS;
      });
      if (activePending && activePending.id) {
        return { state: "pending", payment: activePending, razorpayOrderId: rzpOrderId };
      }
    } catch {
      // Non-fatal: continue inspecting remaining order IDs
    }
  }
  return { state: "clear" };
}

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

  const isRetry = body.retry === true;
  const paymentOption: "upi" | "card" | "prepaid" =
    body.paymentOption === "card" ? "card" : body.paymentOption === "upi" ? "upi" : "prepaid";
  const daymarkOrderId =
    typeof body.orderId === "string"
      ? body.orderId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)
      : "";

  // ---------- Retry Payment Path (links strictly to an existing DAYMARK order) ----------
  if (isRetry) {
    if (!daymarkOrderId || !SAFE_ID_RE.test(daymarkOrderId)) {
      sendJson(res, 400, { error: "A valid order ID is required to retry payment." });
      return;
    }

    const adminDb = getFirebaseAdminDb();
    if (!adminDb) {
      sendJson(res, 503, {
        error:
          "Retry payment is unavailable because Firebase Admin credentials are not configured on the server.",
      });
      return;
    }

    try {
      const orderRef = adminDb.collection("orders").doc(daymarkOrderId);
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists) {
        sendJson(res, 404, { error: "Order not found.", code: "ORDER_NOT_FOUND" });
        return;
      }

      const order = (orderSnap.data() || {}) as Record<string, unknown>;
      if (String(order.userId || "") !== caller.uid) {
        sendJson(res, 403, {
          error: "You do not have permission to retry payment for this order.",
          code: "OWNER_MISMATCH",
        });
        return;
      }
      if (order.paymentMethod !== "prepaid") {
        sendJson(res, 400, {
          error: "Only online prepaid orders can be retried here.",
          code: "NOT_PREPAID",
        });
        return;
      }

      const existingOrderStatus = String(order.orderStatus || "awaiting_payment");
      const existingPaymentStatus = String(order.paymentStatus || "Pending Payment");
      if (existingOrderStatus === "confirmed" || existingPaymentStatus === "Paid") {
        sendJson(res, 409, {
          error: "This order has already been paid and confirmed.",
          code: "ALREADY_PAID",
          alreadyPaid: true,
          orderId: daymarkOrderId,
          paymentId: String(order.razorpayPaymentId || ""),
        });
        return;
      }
      if (
        existingOrderStatus === "refund_required" ||
        existingOrderStatus === "refunded" ||
        existingPaymentStatus === "Refund Required" ||
        existingPaymentStatus === "Refunded"
      ) {
        sendJson(res, 409, {
          error: "This order is in refund review and cannot be retried.",
          code: "ORDER_REFUND_STATE",
          orderId: daymarkOrderId,
        });
        return;
      }

      // Inspect previous payment attempts linked to this order
      const paySnap = await adminDb
        .collection("payments")
        .where("orderId", "==", daymarkOrderId)
        .limit(50)
        .get();
      const attemptDocs = paySnap.docs.map((d) => ({ id: d.id, data: (d.data() || {}) as Record<string, unknown> }));
      attemptDocs.sort((a, b) => toMillis(b.data.createdAt) - toMillis(a.data.createdAt));

      const maxAttemptNumber = attemptDocs.reduce((max, doc) => {
        const n = Math.floor(Number(doc.data.attemptNumber) || 1);
        return Math.max(max, n);
      }, 0);

      // Collect existing Razorpay Order IDs to verify no prior attempt actually succeeded or is still processing
      const candidateRzpOrderIds: string[] = [];
      const currentOrderRzpId = String(order.razorpayOrderId || "").trim();
      if (RZP_ORDER_ID_RE.test(currentOrderRzpId)) candidateRzpOrderIds.push(currentOrderRzpId);
      for (const d of attemptDocs) {
        const rid = String(d.data.razorpayOrderId || "").trim();
        if (RZP_ORDER_ID_RE.test(rid)) candidateRzpOrderIds.push(rid);
      }

      const authHeader = buildRazorpayAuthHeader(config.keyId, config.keySecret);
      const liveCheck = await inspectExistingRazorpayOrders(candidateRzpOrderIds, authHeader);

      if (liveCheck.state === "captured") {
        // Confirm the order right now instead of charging the customer a second time
        const capturedStatus = String(liveCheck.payment.status || "captured").toLowerCase();
        const confirmResult = await processVerifiedWebhookWithAdmin(adminDb, {
          eventId: `retry_guard_${liveCheck.payment.id}_${capturedStatus}`,
          eventName: capturedStatus === "authorized" ? "payment.authorized" : "payment.captured",
          paymentEntity: liveCheck.payment,
          razorpayOrderIdFallback: liveCheck.razorpayOrderId,
          mode: config.mode,
          verificationSource: "razorpay_verified",
          expectedUserId: caller.uid,
        });
        sendJson(res, 409, {
          error: "We found a completed payment for this order! Syncing your confirmation now.",
          code: "ALREADY_PAID",
          alreadyPaid: true,
          orderId: daymarkOrderId,
          paymentId: String(liveCheck.payment.id || ""),
          serverOrderOutcome: confirmResult.outcome,
        });
        return;
      }

      if (liveCheck.state === "pending") {
        sendJson(res, 409, {
          error:
            "A previous payment attempt is still processing with your bank or UPI app. Please wait while we verify it before paying again.",
          code: "PAYMENT_IN_PROGRESS",
          inProgress: true,
          orderId: daymarkOrderId,
          razorpayOrderId: liveCheck.razorpayOrderId,
          paymentId: String(liveCheck.payment.id || ""),
        });
        return;
      }

      // Guard against rapid duplicate clicks spawning simultaneous Razorpay orders
      const newest = attemptDocs[0];
      if (newest) {
        const createdMs = toMillis(newest.data.createdAt);
        const rawGw = String(newest.data.rawGatewayStatus || "").toLowerCase();
        const st = String(newest.data.status || "");
        if (
          st === "Pending" &&
          (rawGw === "created" || rawGw === "pending") &&
          createdMs > 0 &&
          Date.now() - createdMs < RETRY_CLICK_COOLDOWN_MS &&
          RZP_ORDER_ID_RE.test(String(newest.data.razorpayOrderId || ""))
        ) {
          sendJson(res, 409, {
            error: "A payment window was just opened for this order. Please wait a moment before retrying.",
            code: "PAYMENT_IN_PROGRESS",
            inProgress: true,
            orderId: daymarkOrderId,
            razorpayOrderId: String(newest.data.razorpayOrderId || ""),
            attemptId: newest.id,
          });
          return;
        }
      }

      // Re-validate live stock for every item before creating a retry payment order (never deducts stock here!)
      const items = Array.isArray(order.items) ? (order.items as Array<Record<string, unknown>>) : [];
      if (items.length === 0) {
        sendJson(res, 400, { error: "Order has no valid items to pay for.", code: "EMPTY_ORDER" });
        return;
      }

      const productSnaps = await Promise.all(
        items.slice(0, 30).map(async (item) => {
          const id = String(item.id || "").trim();
          const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
          const ref = id && SAFE_ID_RE.test(id) ? adminDb.collection("products").doc(id) : null;
          const snap = ref ? await ref.get() : null;
          return { item, id, qty, ref, snap };
        })
      );

      for (const check of productSnaps) {
        if (!check.ref || check.qty <= 0) continue;
        if (!check.snap?.exists) {
          sendJson(res, 409, {
            error: `${String(check.item.name || "An item")} is no longer available. Please return to your bag.`,
            code: "OUT_OF_STOCK",
          });
          return;
        }
        const pData = (check.snap.data() || {}) as Record<string, unknown>;
        const currentStock = Math.max(0, Math.floor(Number(pData.stock) || 0));
        const isAvail = Boolean(pData.isAvailable);
        const name = String(pData.name || check.item.name || check.id).slice(0, 80);
        if (!isAvail || currentStock <= 0) {
          sendJson(res, 409, {
            error: `${name} is currently out of stock. No payment was started.`,
            code: "OUT_OF_STOCK",
          });
          return;
        }
        if (currentStock < check.qty) {
          sendJson(res, 409, {
            error: `${name} only has ${currentStock} bag${currentStock === 1 ? "" : "s"} left (this order needs ${check.qty}). No payment was started.`,
            code: "INSUFFICIENT_STOCK",
          });
          return;
        }
      }

      // Use authoritative server-side order total (never trust client-supplied amount)
      const finalTotalRupees = Number(order.finalTotal) || 0;
      const retryAmountInPaise = Math.round(finalTotalRupees * 100);
      if (!Number.isFinite(retryAmountInPaise) || retryAmountInPaise < 100 || retryAmountInPaise > 55_000_000) {
        sendJson(res, 400, { error: "Order total is invalid for online payment.", code: "INVALID_AMOUNT" });
        return;
      }

      const nextAttemptNumber = Math.min(50, Math.max(1, maxAttemptNumber + 1));
      const orderNumber = String(order.orderNumber || daymarkOrderId).slice(0, 24);
      const resolvedOption: "upi" | "card" =
        paymentOption === "card"
          ? "card"
          : paymentOption === "upi"
            ? "upi"
            : order.paymentOption === "card"
              ? "card"
              : "upi";
      const receipt = `dmr-${daymarkOrderId.slice(-12)}-${nextAttemptNumber}`
        .replace(/[^a-zA-Z0-9_-]/g, "")
        .slice(0, 40);

      const created = await createRazorpayOrderUpstream({
        keyId: config.keyId,
        keySecret: config.keySecret,
        amountInPaise: retryAmountInPaise,
        receipt,
        notes: {
          userId: caller.uid.slice(0, 64),
          email: String(order.email || caller.email || "").slice(0, 120),
          paymentOption: resolvedOption,
          orderId: daymarkOrderId,
          orderNumber,
          retryAttempt: String(nextAttemptNumber),
          store: "DAYMARK Specialty Coffee",
        },
      });

      if (!created.ok || !created.data.id) {
        sendJson(res, created.status >= 400 && created.status < 500 ? 400 : 502, {
          error:
            created.data.error?.description ||
            "Razorpay could not create a retry payment order. Please try again.",
        });
        return;
      }

      const newRzpOrderId = created.data.id;
      const attemptId = sanitizeDocId(
        `payatt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
        64
      );
      const addr = (order.address || {}) as Record<string, unknown>;
      const customerName = `${String(addr.firstName || "")} ${String(addr.lastName || "")}`.trim() || "Customer";

      // Record new attempt & re-open order atomically without deducting stock or finalizing order
      const txOutcome = await adminDb.runTransaction(async (tx) => {
        const freshSnap = await tx.get(orderRef);
        if (!freshSnap.exists) return "missing" as const;
        const fresh = (freshSnap.data() || {}) as Record<string, unknown>;
        if (fresh.orderStatus === "confirmed" || fresh.paymentStatus === "Paid") {
          return "already_paid" as const;
        }
        tx.set(adminDb.collection("payments").doc(attemptId), {
          id: attemptId,
          paymentId: "",
          orderId: daymarkOrderId,
          orderNumber,
          razorpayOrderId: newRzpOrderId,
          customerId: caller.uid,
          customerEmail: String(order.email || caller.email || "").slice(0, 160),
          customerName: customerName.slice(0, 120),
          amount: Math.round(retryAmountInPaise) / 100,
          currency: "INR",
          method: resolvedOption === "card" ? "Card" : "UPI",
          status: "Pending",
          rawGatewayStatus: "created",
          failureReason: "",
          failureCode: "",
          verificationSource: "checkout_client",
          verified: false,
          mode: config.mode,
          attemptNumber: nextAttemptNumber,
          lastWebhookEventId: "",
          paymentMethodDetail: "",
          methodProvider: "",
          initiatedAt: FieldValue.serverTimestamp(),
          gatewayCreatedAt: FieldValue.serverTimestamp(),
          retriedAt: FieldValue.serverTimestamp(),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        const retryOrderPatch: Record<string, unknown> = {
          razorpayOrderId: newRzpOrderId,
          razorpayMode: config.mode,
          paymentOption: resolvedOption,
          orderStatus: "awaiting_payment",
          paymentStatus: "Pending Payment",
          paymentRetriedAt: FieldValue.serverTimestamp(),
          statusUpdatedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };
        setImmutableMilestone(
          retryOrderPatch,
          fresh,
          "paymentInitiatedAt",
          FieldValue.serverTimestamp(),
        );
        tx.update(orderRef, retryOrderPatch);
        writeOrderActivityInTx(tx, adminDb, {
          orderId: daymarkOrderId,
          eventId: buildDeterministicActivityId("payment_retry", newRzpOrderId),
          eventType: "payment_retry",
          label: `Payment retry attempt #${nextAttemptNumber} initiated`,
          actor: "customer",
          actorEmail: String(order.email || caller.email || ""),
          source: "server_api",
          razorpayOrderId: newRzpOrderId,
          previousStatus: String(fresh.paymentStatus || ""),
          nextStatus: "Pending Payment",
        });
        return "ready" as const;
      });

      if (txOutcome === "already_paid") {
        sendJson(res, 409, {
          error: "This order was just paid and confirmed!",
          code: "ALREADY_PAID",
          alreadyPaid: true,
          orderId: daymarkOrderId,
        });
        return;
      }

      sendJson(res, 200, {
        orderId: newRzpOrderId,
        daymarkOrderId,
        daymarkOrderNumber: orderNumber,
        attemptId,
        attemptNumber: nextAttemptNumber,
        amount: created.data.amount ?? retryAmountInPaise,
        currency: created.data.currency || "INR",
        keyId: config.keyId,
        mode: config.mode,
        paymentOption: resolvedOption,
        receipt,
      });
      return;
    } catch {
      sendJson(res, 502, {
        error: "Unable to start retry payment right now. Please try again shortly.",
      });
      return;
    }
  }

  // ---------- Standard Checkout Path (with atomic server-side order & payment sync) ----------
  let amountInPaise = Math.round(Number(body.amountInPaise));
  const rawReceipt = typeof body.receipt === "string" ? body.receipt : `dm-${Date.now().toString(36)}`;
  const receipt = rawReceipt.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || `dm-${Date.now().toString(36)}`;
  let daymarkOrderNumber =
    typeof body.orderNumber === "string"
      ? body.orderNumber.replace(/[^#a-zA-Z0-9_-]/g, "").slice(0, 24)
      : "";

  const adminDb = daymarkOrderId && SAFE_ID_RE.test(daymarkOrderId) ? getFirebaseAdminDb() : null;
  let nextStdAttemptNumber = 1;
  let resolvedEmail = caller.email;
  let customerName = "DAYMARK Customer";
  let resolvedOption: "upi" | "card" = paymentOption === "card" ? "card" : "upi";

  if (adminDb && daymarkOrderId) {
    try {
      const orderSnap = await adminDb.collection("orders").doc(daymarkOrderId).get();
      if (!orderSnap.exists) {
        sendJson(res, 404, { error: "Order draft not found.", code: "ORDER_NOT_FOUND" });
        return;
      }
      const orderData = (orderSnap.data() || {}) as Record<string, unknown>;
      if (String(orderData.userId || "") !== caller.uid) {
        sendJson(res, 403, { error: "Order ownership mismatch.", code: "OWNER_MISMATCH" });
        return;
      }
      const existingOrderStatus = String(orderData.orderStatus || "awaiting_payment");
      const existingPaymentStatus = String(orderData.paymentStatus || "Pending Payment");
      if (existingOrderStatus === "confirmed" || existingPaymentStatus === "Paid") {
        sendJson(res, 409, {
          error: "This order has already been paid and confirmed.",
          code: "ALREADY_PAID",
          alreadyPaid: true,
          orderId: daymarkOrderId,
          paymentId: String(orderData.razorpayPaymentId || ""),
        });
        return;
      }
      daymarkOrderNumber = String(orderData.orderNumber || daymarkOrderNumber || daymarkOrderId).slice(0, 24);
      resolvedEmail = String(orderData.email || caller.email || "").slice(0, 160);
      resolvedOption =
        paymentOption === "card" || (paymentOption === "prepaid" && orderData.paymentOption === "card")
          ? "card"
          : "upi";
      const addr = (orderData.address || {}) as Record<string, unknown>;
      customerName =
        `${String(addr.firstName || "")} ${String(addr.lastName || "")}`.trim() ||
        "DAYMARK Customer";
      const authRupees = Number(orderData.finalTotal) || 0;
      if (authRupees >= 1) {
        amountInPaise = Math.round(authRupees * 100);
      }

      const existingAttempts = await adminDb
        .collection("payments")
        .where("orderId", "==", daymarkOrderId)
        .limit(50)
        .get();
      const maxAtt = existingAttempts.docs.reduce((max, d) => {
        const n = Math.floor(Number(d.data()?.attemptNumber) || 1);
        return Math.max(max, n);
      }, 0);
      nextStdAttemptNumber = Math.min(50, Math.max(1, maxAtt + 1));
    } catch {
      /* proceed safely; client validation checks below */
    }
  }

  if (!Number.isFinite(amountInPaise) || amountInPaise < 100 || amountInPaise > 55_000_000) {
    sendJson(res, 400, {
      error: "Order amount must be between ₹1 and ₹5,50,000.",
    });
    return;
  }

  try {
    const created = await createRazorpayOrderUpstream({
      keyId: config.keyId,
      keySecret: config.keySecret,
      amountInPaise,
      receipt,
      notes: {
        userId: caller.uid.slice(0, 64),
        email: resolvedEmail.slice(0, 120),
        paymentOption: resolvedOption,
        ...(daymarkOrderId ? { orderId: daymarkOrderId } : {}),
        ...(daymarkOrderNumber ? { orderNumber: daymarkOrderNumber } : {}),
        store: "DAYMARK Specialty Coffee",
      },
    });

    if (!created.ok || !created.data.id) {
      sendJson(res, created.status >= 400 && created.status < 500 ? 400 : 502, {
        error:
          created.data.error?.description ||
          "Razorpay could not create a payment order. Confirm your test API keys are valid.",
      });
      return;
    }

    const rzpOrderId = created.data.id;
    let attemptId = "";
    let serverSynced = false;

    if (adminDb && daymarkOrderId && SAFE_ID_RE.test(daymarkOrderId)) {
      attemptId = sanitizeDocId(
        `payatt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
        64
      );
      const orderRef = adminDb.collection("orders").doc(daymarkOrderId);
      const payRef = adminDb.collection("payments").doc(attemptId);
      try {
        await adminDb.runTransaction(async (tx) => {
          const freshOrder = await tx.get(orderRef);
          if (!freshOrder.exists) return;
          const freshData = (freshOrder.data() || {}) as Record<string, unknown>;
          if (freshData.orderStatus === "confirmed" || freshData.paymentStatus === "Paid") {
            return;
          }
          tx.set(payRef, {
            id: attemptId,
            paymentId: "",
            orderId: daymarkOrderId,
            orderNumber: daymarkOrderNumber || String(freshData.orderNumber || daymarkOrderId),
            razorpayOrderId: rzpOrderId,
            customerId: caller.uid,
            customerEmail: resolvedEmail.slice(0, 160),
            customerName: customerName.slice(0, 120),
            amount: Math.round(Number(created.data.amount ?? amountInPaise)) / 100,
            currency: "INR",
            method: resolvedOption === "card" ? "Card" : "UPI",
            status: "Pending",
            rawGatewayStatus: "created",
            failureReason: "",
            failureCode: "",
            verificationSource: "checkout_client",
            verified: false,
            mode: config.mode,
            attemptNumber: nextStdAttemptNumber,
            lastWebhookEventId: "",
            paymentMethodDetail: "",
            methodProvider: "",
            initiatedAt: FieldValue.serverTimestamp(),
            gatewayCreatedAt: FieldValue.serverTimestamp(),
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          const orderPatch: Record<string, unknown> = {
            razorpayOrderId: rzpOrderId,
            razorpayMode: config.mode,
            updatedAt: FieldValue.serverTimestamp(),
          };
          setImmutableMilestone(
            orderPatch,
            freshData,
            "paymentInitiatedAt",
            FieldValue.serverTimestamp()
          );
          tx.update(orderRef, orderPatch);
          writeOrderActivityInTx(tx, adminDb, {
            orderId: daymarkOrderId,
            eventId: buildDeterministicActivityId("payment_initiated", rzpOrderId),
            eventType: "payment_initiated",
            label: `Razorpay checkout initiated (${rzpOrderId})`,
            actor: "customer",
            actorEmail: resolvedEmail,
            source: "server_api",
            razorpayOrderId: rzpOrderId,
            nextStatus: "Pending Payment",
          });
        });
        serverSynced = true;
      } catch (syncErr) {
        console.warn("[razorpay-create-order] failed to sync initial payment doc server-side", {
          daymarkOrderId,
          rzpOrderId,
          message: syncErr instanceof Error ? syncErr.message : "unknown",
        });
      }
    }

    sendJson(res, 200, {
      orderId: rzpOrderId,
      daymarkOrderId: daymarkOrderId || undefined,
      daymarkOrderNumber: daymarkOrderNumber || undefined,
      attemptId: attemptId || undefined,
      attemptNumber: nextStdAttemptNumber,
      serverSynced,
      amount: created.data.amount ?? amountInPaise,
      currency: created.data.currency || "INR",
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
