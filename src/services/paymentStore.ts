import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import {
  mapGatewayToPaymentStatus,
  normalizeGatewayStatus,
  normalizePaymentMethodLabel,
  sanitizePaymentFailureReason,
  sanitizeTransactionRef,
  type PaymentAttemptStatus,
  type PaymentGatewayStatus,
  type PaymentMethodLabel,
  type PaymentMode,
  type PaymentRecord,
  type PaymentVerificationSource,
} from "../../shared/paymentTypes";
export type { PaymentRecord };
import { clampStr, db, handleFirestoreError, OperationType } from "../lib/firebase";
import { confirmOrderFromAdminRecovery } from "./firebaseStore";

const PAYMENT_ID_RE = /^(pay_[A-Za-z0-9]+|cod_[A-Za-z0-9_-]+)$/;
const RZP_ORDER_ID_RE = /^order_[A-Za-z0-9]+$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    return value;
  }
  if (value && typeof value === "object" && "seconds" in value) {
    const secs = Number((value as { seconds?: unknown }).seconds);
    if (Number.isFinite(secs)) {
      return new Date(secs * 1000).toISOString();
    }
  }
  return new Date().toISOString();
}

function optionalTimestampToIso(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as { toDate: () => Date }).toDate === "function"
  ) {
    try {
      const d = (value as { toDate: () => Date }).toDate();
      return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
    } catch {
      return undefined;
    }
  }
  if (value && typeof value === "object" && "seconds" in value) {
    const secs = Number((value as { seconds?: unknown }).seconds);
    if (Number.isFinite(secs) && secs > 0) {
      const nanos = Number((value as { nanoseconds?: unknown }).nanoseconds) || 0;
      return new Date(secs * 1000 + nanos / 1e6).toISOString();
    }
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  return undefined;
}

export function generatePaymentAttemptId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `payatt-${Date.now().toString(36)}-${rand}`.slice(0, 64);
}

function sanitizePaymentId(val: unknown): string {
  const str = clampStr(val, 64);
  return PAYMENT_ID_RE.test(str) ? str : "";
}

function sanitizeRazorpayOrderId(val: unknown): string {
  const str = clampStr(val, 64);
  return RZP_ORDER_ID_RE.test(str) ? str : "";
}

function sanitizeSafeId(val: unknown): string {
  const str = clampStr(val, 64);
  return SAFE_ID_RE.test(str) ? str : "";
}

function mapPaymentDoc(id: string, data: Record<string, unknown>): PaymentRecord {
  const rawGatewayStatus = normalizeGatewayStatus(data.rawGatewayStatus);
  const statusRaw = String(data.status || "");
  const status: PaymentAttemptStatus =
    statusRaw === "Success" || statusRaw === "Failed" || statusRaw === "Pending"
      ? statusRaw
      : mapGatewayToPaymentStatus(rawGatewayStatus);
  const modeRaw = String(data.mode || "test");
  const mode: PaymentMode = modeRaw === "live" || modeRaw === "cod" ? modeRaw : "test";
  const srcRaw = String(data.verificationSource || "checkout_client");
  const verificationSource: PaymentVerificationSource =
    srcRaw === "razorpay_verified" ||
    srcRaw === "razorpay_webhook" ||
    srcRaw === "razorpay_status_check" ||
    srcRaw === "cod_order" ||
    srcRaw === "admin_manual"
      ? srcRaw
      : "checkout_client";

  return {
    id,
    paymentId: clampStr(data.paymentId, 64),
    orderId: clampStr(data.orderId, 64),
    orderNumber: clampStr(data.orderNumber, 24),
    razorpayOrderId: clampStr(data.razorpayOrderId, 64),
    customerId: clampStr(data.customerId, 128),
    customerEmail: clampStr(data.customerEmail, 160),
    customerName: clampStr(data.customerName, 120),
    amount: Math.max(0, Math.min(550000, Number(data.amount) || 0)),
    currency: "INR",
    method: normalizePaymentMethodLabel(data.method),
    status,
    rawGatewayStatus,
    failureReason: sanitizePaymentFailureReason(data.failureReason),
    failureCode: clampStr(data.failureCode, 64),
    verificationSource,
    verified: Boolean(data.verified),
    mode,
    attemptNumber: Math.max(1, Math.min(50, Math.floor(Number(data.attemptNumber) || 1))),
    lastWebhookEventId: clampStr(data.lastWebhookEventId, 128),
    paymentMethodDetail: clampStr(data.paymentMethodDetail, 60),
    methodProvider: clampStr(data.methodProvider, 60),
    transactionRef: sanitizeTransactionRef(data.transactionRef),
    refundId: typeof data.refundId === "string" && data.refundId ? clampStr(data.refundId, 64) : undefined,
    refundStatus:
      data.refundStatus === "none" ||
      data.refundStatus === "pending" ||
      data.refundStatus === "processed" ||
      data.refundStatus === "failed"
        ? data.refundStatus
        : undefined,
    refundAmount: typeof data.refundAmount === "number" ? data.refundAmount : undefined,
    refundReason: typeof data.refundReason === "string" && data.refundReason ? sanitizePaymentFailureReason(data.refundReason) : undefined,
    refundedAt: optionalTimestampToIso(data.refundedAt),
    isDuplicate: data.isDuplicate === true ? true : undefined,
    recoveredOrder: data.recoveredOrder === true ? true : undefined,
    initiatedAt: optionalTimestampToIso(data.initiatedAt),
    gatewayCreatedAt: optionalTimestampToIso(data.gatewayCreatedAt),
    authorizedAt: optionalTimestampToIso(data.authorizedAt),
    capturedAt: optionalTimestampToIso(data.capturedAt),
    failedAt: optionalTimestampToIso(data.failedAt),
    cancelledAt: optionalTimestampToIso(data.cancelledAt),
    expiredAt: optionalTimestampToIso(data.expiredAt),
    retriedAt: optionalTimestampToIso(data.retriedAt),
    webhookReceivedAt: optionalTimestampToIso(data.webhookReceivedAt),
    refundRequestedAt: optionalTimestampToIso(data.refundRequestedAt),
    refundProcessedAt: optionalTimestampToIso(data.refundProcessedAt),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export interface CreatePaymentAttemptInput {
  attemptId?: string;
  paymentId?: string;
  orderId?: string;
  orderNumber?: string;
  razorpayOrderId?: string;
  customerId: string;
  customerEmail: string;
  customerName: string;
  amount: number;
  method: PaymentMethodLabel;
  status: "Pending" | "Failed";
  rawGatewayStatus: PaymentGatewayStatus;
  failureReason?: string;
  failureCode?: string;
  verificationSource: "checkout_client" | "cod_order" | "razorpay_verified";
  mode: PaymentMode;
  attemptNumber: number;
  paymentMethodDetail?: string;
  methodProvider?: string;
  transactionRef?: string;
}

/**
 * Always writes a brand-new payment attempt document so retries never overwrite previous history.
 */
export async function createPaymentAttempt(input: CreatePaymentAttemptInput): Promise<string> {
  const attemptId =
    input.attemptId && SAFE_ID_RE.test(input.attemptId)
      ? input.attemptId.slice(0, 64)
      : generatePaymentAttemptId();
  const path = `payments/${attemptId}`;
  try {
    const txRef = sanitizeTransactionRef(input.transactionRef);
    const payload: Record<string, unknown> = {
      id: attemptId,
      paymentId: sanitizePaymentId(input.paymentId),
      orderId: sanitizeSafeId(input.orderId),
      orderNumber: clampStr(input.orderNumber, 24),
      razorpayOrderId: sanitizeRazorpayOrderId(input.razorpayOrderId),
      customerId: clampStr(input.customerId, 128),
      customerEmail: clampStr(input.customerEmail, 160),
      customerName: clampStr(input.customerName, 120),
      amount: Math.max(0, Math.min(550000, Math.round(Number(input.amount) * 100) / 100 || 0)),
      currency: "INR",
      method: normalizePaymentMethodLabel(input.method),
      status: input.status,
      rawGatewayStatus: normalizeGatewayStatus(input.rawGatewayStatus),
      failureReason: sanitizePaymentFailureReason(input.failureReason),
      failureCode: clampStr(input.failureCode, 64),
      verificationSource: input.verificationSource,
      verified: false,
      mode: input.mode,
      attemptNumber: Math.max(1, Math.min(50, Math.floor(Number(input.attemptNumber) || 1))),
      lastWebhookEventId: "",
      paymentMethodDetail: clampStr(input.paymentMethodDetail, 60),
      methodProvider: clampStr(input.methodProvider, 60),
      initiatedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (txRef) {
      payload.transactionRef = txRef;
    }
    await setDoc(doc(db, "payments", attemptId), payload);
    return attemptId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Records a client-side checkout dismissal/failure without modifying restricted
 * verification or gateway payment ID fields (hardened firestore.rules compliant).
 */
export async function recordClientPaymentAttemptFailed(
  attemptId: string,
  info: { failureReason?: string; failureCode?: string; cancelled?: boolean }
): Promise<void> {
  if (!attemptId || !SAFE_ID_RE.test(attemptId)) return;
  try {
    if (info.cancelled) {
      await updateDoc(doc(db, "payments", attemptId), {
        rawGatewayStatus: "cancelled",
        failureReason: sanitizePaymentFailureReason(info.failureReason || "Checkout modal dismissed before completion."),
        failureCode: clampStr(info.failureCode || "checkout_cancelled", 64),
        cancelledAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }
    await updateDoc(doc(db, "payments", attemptId), {
      status: "Failed",
      rawGatewayStatus: "failed",
      failureReason: sanitizePaymentFailureReason(info.failureReason),
      failureCode: clampStr(info.failureCode, 64),
      failedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    /* non-fatal; server webhook or admin SDK remains authoritative */
  }
}

export async function updatePaymentAttemptOutcome(
  attemptId: string,
  patch: {
    paymentId?: string;
    method?: PaymentMethodLabel;
    paymentMethodDetail?: string;
    methodProvider?: string;
    transactionRef?: string;
    status: PaymentAttemptStatus;
    rawGatewayStatus: PaymentGatewayStatus;
    failureReason?: string;
    failureCode?: string;
    verificationSource: "checkout_client" | "razorpay_verified" | "razorpay_status_check";
    verified: boolean;
    mode?: PaymentMode;
  }
): Promise<void> {
  if (!attemptId || !SAFE_ID_RE.test(attemptId)) return;
  const path = `payments/${attemptId}`;
  try {
    const updatePayload: Record<string, unknown> = {
      paymentId: sanitizePaymentId(patch.paymentId),
      method: normalizePaymentMethodLabel(patch.method),
      paymentMethodDetail: clampStr(patch.paymentMethodDetail, 60),
      methodProvider: clampStr(patch.methodProvider, 60),
      transactionRef: sanitizeTransactionRef(patch.transactionRef),
      rawGatewayStatus: normalizeGatewayStatus(patch.rawGatewayStatus),
      failureReason: sanitizePaymentFailureReason(patch.failureReason),
      failureCode: clampStr(patch.failureCode, 64),
      verificationSource: patch.verificationSource,
      updatedAt: serverTimestamp(),
    };

    if (patch.status !== "Pending") {
      updatePayload.status = patch.status;
      updatePayload.verified = patch.status === "Success" ? Boolean(patch.verified) : false;
      if (patch.status === "Success" && patch.mode) {
        updatePayload.mode = patch.mode;
      }
    }

    await updateDoc(doc(db, "payments", attemptId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function linkPaymentAttemptToOrder(
  attemptId: string,
  orderId: string,
  orderNumber: string
): Promise<void> {
  if (!attemptId || !SAFE_ID_RE.test(attemptId) || !orderId || !SAFE_ID_RE.test(orderId)) return;
  const path = `payments/${attemptId}`;
  try {
    await updateDoc(doc(db, "payments", attemptId), {
      orderId: orderId.slice(0, 64),
      orderNumber: clampStr(orderNumber, 24),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeAllPaymentsAdmin(
  onData: (payments: PaymentRecord[]) => void,
  onError?: (error: unknown) => void
): () => void {
  const path = "payments";
  const q = query(collection(db, path), orderBy("createdAt", "desc"), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => mapPaymentDoc(d.id, d.data() as Record<string, unknown>)));
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export async function fetchAllPaymentsAdmin(): Promise<PaymentRecord[]> {
  const path = "payments";
  try {
    const q = query(collection(db, path), orderBy("createdAt", "desc"), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapPaymentDoc(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export async function fetchCustomerPayments(customerId: string): Promise<PaymentRecord[]> {
  const cleanId = customerId.trim();
  if (!cleanId) return [];
  const path = "payments";
  try {
    const q = query(collection(db, path), where("customerId", "==", cleanId), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapPaymentDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
    return [];
  }
}

export function subscribePaymentAttemptById(
  attemptId: string,
  onData: (payment: PaymentRecord | null) => void,
  onError?: (error: unknown) => void
): () => void {
  const cleanId = attemptId.trim();
  if (!cleanId || !SAFE_ID_RE.test(cleanId)) {
    onData(null);
    return () => undefined;
  }
  const ref = doc(db, "payments", cleanId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapPaymentDoc(snap.id, snap.data() as Record<string, unknown>));
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export interface GatewayStatusCheckResult {
  verified: boolean;
  status: PaymentAttemptStatus;
  rawGatewayStatus: PaymentGatewayStatus;
  paymentId: string;
  razorpayOrderId: string;
  method: PaymentMethodLabel;
  paymentMethodDetail: string;
  methodProvider: string;
  transactionRef: string;
  amountInRupees: number | null;
  currency?: string;
  customerEmail?: string;
  noteUserId?: string;
  paymentCreatedAt?: string;
  failureReason: string;
  failureCode: string;
  expired?: boolean;
  orderStatusAtGateway?: string;
  orderConfirmedServerSide?: boolean;
  cartClearedServerSide?: boolean;
  serverOrderOutcome?: string;
  serverOrderId?: string;
  verifiedViaRestApi?: boolean;
  mode: "test" | "live";
  keyId?: string;
  rawGatewayResponse?: Record<string, unknown>;
  checkedAt: string;
}

export async function checkRazorpayPaymentStatusApi(
  idToken: string,
  params: { paymentId?: string; razorpayOrderId?: string }
): Promise<GatewayStatusCheckResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 16_000);
  let resp: Response;
  try {
    resp = await fetch("/api/razorpay/check-status", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        paymentId: params.paymentId || "",
        razorpayOrderId: params.razorpayOrderId || "",
      }),
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }

  const data = (await resp.json().catch(() => ({}))) as Partial<GatewayStatusCheckResult> & {
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || "Could not verify payment status with Razorpay.");
  }

  const rawGatewayStatus = normalizeGatewayStatus(data.rawGatewayStatus);
  const status: PaymentAttemptStatus =
    data.status === "Success" || data.status === "Failed" || data.status === "Pending"
      ? data.status
      : mapGatewayToPaymentStatus(rawGatewayStatus);

  return {
    verified: Boolean(data.verified && status === "Success" && rawGatewayStatus === "captured"),
    status,
    rawGatewayStatus,
    paymentId: clampStr(data.paymentId, 64),
    razorpayOrderId: clampStr(data.razorpayOrderId, 64),
    method: normalizePaymentMethodLabel(data.method),
    paymentMethodDetail: clampStr(data.paymentMethodDetail, 60),
    methodProvider: clampStr(data.methodProvider, 60),
    transactionRef: sanitizeTransactionRef(data.transactionRef),
    amountInRupees: typeof data.amountInRupees === "number" ? data.amountInRupees : null,
    currency: typeof data.currency === "string" ? data.currency : "INR",
    customerEmail: typeof data.customerEmail === "string" ? data.customerEmail : "",
    noteUserId: typeof data.noteUserId === "string" ? data.noteUserId : "",
    paymentCreatedAt: typeof data.paymentCreatedAt === "string" ? data.paymentCreatedAt : "",
    failureReason: sanitizePaymentFailureReason(data.failureReason),
    failureCode: clampStr(data.failureCode, 64),
    expired: data.expired === true,
    orderStatusAtGateway:
      typeof data.orderStatusAtGateway === "string" ? data.orderStatusAtGateway : undefined,
    orderConfirmedServerSide: Boolean(data.orderConfirmedServerSide),
    cartClearedServerSide: Boolean(data.cartClearedServerSide),
    serverOrderOutcome:
      typeof data.serverOrderOutcome === "string" ? data.serverOrderOutcome : undefined,
    serverOrderId: typeof data.serverOrderId === "string" ? data.serverOrderId : undefined,
    verifiedViaRestApi: Boolean(data.verifiedViaRestApi),
    mode: data.mode === "live" ? "live" : "test",
    keyId: typeof data.keyId === "string" ? data.keyId : undefined,
    rawGatewayResponse: data.rawGatewayResponse && typeof data.rawGatewayResponse === "object" ? data.rawGatewayResponse : undefined,
    checkedAt: typeof data.checkedAt === "string" ? data.checkedAt : new Date().toISOString(),
  };
}

export interface AdminReconcileOutcome {
  payment: PaymentRecord;
  liveCheck: GatewayStatusCheckResult;
}

export async function reconcilePaymentAttemptWithDiagnosticsAdmin(
  idToken: string,
  payment: PaymentRecord
): Promise<AdminReconcileOutcome> {
  if (payment.mode === "cod") {
    throw new Error("Cash on Delivery payments are settled upon delivery and verified manually.");
  }
  if (!payment.paymentId && !payment.razorpayOrderId) {
    throw new Error("This attempt has no Razorpay order or payment ID to verify.");
  }

  const checked = await checkRazorpayPaymentStatusApi(idToken, {
    paymentId: payment.paymentId,
    razorpayOrderId: payment.razorpayOrderId,
  });

  const path = `payments/${payment.id}`;
  const nextMethod = checked.method !== "Online" ? checked.method : payment.method;
  const nextDetail = checked.paymentMethodDetail || payment.paymentMethodDetail || "";
  const nextProvider = checked.methodProvider || payment.methodProvider || "";
  const nextRef = checked.transactionRef || payment.transactionRef || "";
  const safePaymentId = sanitizePaymentId(checked.paymentId || payment.paymentId);
  const isCapturedSuccess =
    checked.verified &&
    checked.status === "Success" &&
    checked.rawGatewayStatus === "captured";
  try {
    await updateDoc(doc(db, "payments", payment.id), {
      paymentId: safePaymentId,
      method: nextMethod,
      paymentMethodDetail: clampStr(nextDetail, 60),
      methodProvider: clampStr(nextProvider, 60),
      transactionRef: sanitizeTransactionRef(nextRef),
      status: checked.status,
      rawGatewayStatus: checked.rawGatewayStatus,
      failureReason: checked.failureReason,
      failureCode: checked.failureCode,
      verificationSource: "razorpay_status_check",
      verified: isCapturedSuccess,
      mode: checked.mode,
      updatedAt: serverTimestamp(),
    });

    // Keep linked order synchronized atomically (stock-deducting) without bypassing Admin SDK confirmation
    if (payment.orderId && SAFE_ID_RE.test(payment.orderId)) {
      const orderRef = doc(db, "orders", payment.orderId);
      const orderSnap = await getDoc(orderRef).catch(() => null);
      const existingOrderData = orderSnap?.exists()
        ? (orderSnap.data() as Record<string, unknown>)
        : null;
      const alreadyConfirmed =
        existingOrderData?.orderStatus === "confirmed" ||
        existingOrderData?.paymentStatus === "Paid";

      if (isCapturedSuccess && !alreadyConfirmed && !checked.orderConfirmedServerSide && safePaymentId) {
        await confirmOrderFromAdminRecovery({
          orderId: payment.orderId,
          razorpayOrderId: checked.razorpayOrderId || payment.razorpayOrderId || "",
          razorpayPaymentId: safePaymentId,
          razorpayMode: checked.mode,
          recoveryReason: "Confirmed after Admin live Razorpay REST API verification.",
        }).catch(() => undefined);
      } else if (checked.status === "Failed" && !alreadyConfirmed) {
        await updateDoc(orderRef, {
          paymentStatus: "Payment Failed",
          orderStatus: "cancelled",
          ...( /^pay_[A-Za-z0-9]+$/.test(safePaymentId)
            ? { razorpayPaymentId: safePaymentId }
            : {} ),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
    }

    return {
      liveCheck: checked,
      payment: {
        ...payment,
        paymentId: safePaymentId,
        method: nextMethod,
        paymentMethodDetail: nextDetail,
        methodProvider: nextProvider,
        transactionRef: nextRef,
        status: checked.status,
        rawGatewayStatus: checked.rawGatewayStatus,
        failureReason: checked.failureReason,
        failureCode: checked.failureCode,
        verificationSource: "razorpay_status_check",
        verified: isCapturedSuccess,
        mode: checked.mode,
        updatedAt: checked.checkedAt,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reconcilePaymentAttemptAdmin(
  idToken: string,
  payment: PaymentRecord
): Promise<PaymentRecord> {
  const res = await reconcilePaymentAttemptWithDiagnosticsAdmin(idToken, payment);
  return res.payment;
}

/**
 * Automatically checks a customer's Pending Razorpay payment via the backend
 * verification endpoint and synchronizes both Firestore payments/{id} and
 * orders/{orderId}. Respects strict owner rules (never modifies terminal states).
 */
export async function reconcilePendingPaymentForCustomer(
  idToken: string,
  payment: PaymentRecord
): Promise<PaymentRecord> {
  if (payment.status !== "Pending" || payment.mode === "cod") {
    return payment;
  }
  if (!payment.paymentId && !payment.razorpayOrderId) {
    return payment;
  }

  const checked = await checkRazorpayPaymentStatusApi(idToken, {
    paymentId: payment.paymentId,
    razorpayOrderId: payment.razorpayOrderId,
  });

  const safePaymentId = sanitizePaymentId(checked.paymentId || payment.paymentId);
  const nextMethod = checked.method !== "Online" ? checked.method : payment.method;
  const nextDetail = checked.paymentMethodDetail || payment.paymentMethodDetail || "";
  const nextProvider = checked.methodProvider || payment.methodProvider || "";
  const nextRef = checked.transactionRef || payment.transactionRef || "";

  await updatePaymentAttemptOutcome(payment.id, {
    paymentId: safePaymentId,
    method: nextMethod,
    paymentMethodDetail: nextDetail,
    methodProvider: nextProvider,
    transactionRef: nextRef,
    status: checked.status,
    rawGatewayStatus: checked.rawGatewayStatus,
    failureReason: checked.failureReason,
    failureCode: checked.failureCode,
    verificationSource: "razorpay_status_check",
    verified: checked.verified,
    mode: checked.mode,
  }).catch(() => undefined);

  if (payment.orderId && SAFE_ID_RE.test(payment.orderId)) {
    // Only mark Payment Failed on non-confirmed drafts; authoritative order confirmation
    // happens server-side via /api/razorpay/check-status or webhook (which deducts stock atomically).
    if (checked.status === "Failed") {
      await updateDoc(doc(db, "orders", payment.orderId), {
        paymentStatus: "Payment Failed",
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }
  }

  return {
    ...payment,
    paymentId: safePaymentId,
    method: nextMethod,
    paymentMethodDetail: nextDetail,
    methodProvider: nextProvider,
    transactionRef: nextRef,
    status: checked.status,
    rawGatewayStatus: checked.rawGatewayStatus,
    failureReason: checked.failureReason,
    failureCode: checked.failureCode,
    verificationSource: "razorpay_status_check",
    verified: checked.verified,
    mode: checked.mode,
    updatedAt: checked.checkedAt,
  };
}

export async function upsertVerifiedPaymentAttemptAdmin(input: {
  existingAttemptId?: string;
  paymentId: string;
  razorpayOrderId: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerEmail: string;
  customerName: string;
  amount: number;
  method: PaymentMethodLabel;
  paymentMethodDetail?: string;
  methodProvider?: string;
  transactionRef?: string;
  rawGatewayStatus: PaymentGatewayStatus;
  mode: "test" | "live";
}): Promise<PaymentRecord> {
  const safePaymentId = sanitizePaymentId(input.paymentId);
  const safeRzpOrderId = sanitizeRazorpayOrderId(input.razorpayOrderId);
  if (!safePaymentId || !safeRzpOrderId) {
    throw new Error("Verified Razorpay Payment ID and Order ID are required.");
  }

  let targetId =
    input.existingAttemptId && SAFE_ID_RE.test(input.existingAttemptId)
      ? input.existingAttemptId
      : "";

  if (!targetId) {
    try {
      const byPaySnap = await getDocs(
        query(collection(db, "payments"), where("paymentId", "==", safePaymentId), limit(1))
      );
      if (!byPaySnap.empty) {
        targetId = byPaySnap.docs[0].id;
      } else {
        const byOrderSnap = await getDocs(
          query(
            collection(db, "payments"),
            where("razorpayOrderId", "==", safeRzpOrderId),
            limit(5)
          )
        );
        const unlinked = byOrderSnap.docs.find((d) => {
          const data = d.data();
          return !data.orderId && (data.paymentId === safePaymentId || !data.paymentId);
        });
        if (unlinked) targetId = unlinked.id;
      }
    } catch {
      /* fallback to deterministic record ID */
    }
  }

  const nowIso = new Date().toISOString();
  const baseFields = {
    paymentId: safePaymentId,
    orderId: sanitizeSafeId(input.orderId),
    orderNumber: clampStr(input.orderNumber, 24),
    razorpayOrderId: safeRzpOrderId,
    customerId: clampStr(input.customerId, 128),
    customerEmail: clampStr(input.customerEmail, 160),
    customerName: clampStr(input.customerName, 120),
    amount: Math.max(0, Math.min(550000, Math.round(Number(input.amount) * 100) / 100 || 0)),
    currency: "INR" as const,
    method: normalizePaymentMethodLabel(input.method),
    status: "Success" as const,
    rawGatewayStatus: normalizeGatewayStatus(input.rawGatewayStatus),
    failureReason: "",
    failureCode: "",
    verificationSource: "razorpay_status_check" as const,
    verified: true,
    mode: input.mode,
    paymentMethodDetail: clampStr(input.paymentMethodDetail, 60),
    methodProvider: clampStr(input.methodProvider, 60),
    transactionRef: sanitizeTransactionRef(input.transactionRef),
  };

  if (targetId) {
    const path = `payments/${targetId}`;
    try {
      await updateDoc(doc(db, "payments", targetId), {
        paymentId: baseFields.paymentId,
        orderId: baseFields.orderId,
        orderNumber: baseFields.orderNumber,
        method: baseFields.method,
        status: baseFields.status,
        rawGatewayStatus: baseFields.rawGatewayStatus,
        failureReason: "",
        failureCode: "",
        verificationSource: baseFields.verificationSource,
        verified: true,
        mode: baseFields.mode,
        paymentMethodDetail: baseFields.paymentMethodDetail,
        methodProvider: baseFields.methodProvider,
        transactionRef: baseFields.transactionRef,
        updatedAt: serverTimestamp(),
      });
      return {
        id: targetId,
        ...baseFields,
        attemptNumber: 1,
        lastWebhookEventId: "",
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  const newId = `payrec-${safePaymentId.replace(/^pay_/, "")}`.slice(0, 64);
  const path = `payments/${newId}`;
  try {
    await setDoc(doc(db, "payments", newId), {
      id: newId,
      ...baseFields,
      attemptNumber: 1,
      lastWebhookEventId: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: newId,
      ...baseFields,
      attemptNumber: 1,
      lastWebhookEventId: "",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export interface AttemptedOrderItemSnapshot {
  id: string;
  name: string;
  qty: number;
  unitPrice: number;
  image?: string;
  fallbackImage?: string;
  bg?: string;
}

export interface LastPaymentSession {
  attemptId: string;
  orderId?: string;
  items?: AttemptedOrderItemSnapshot[];
  email?: string;
}

const LAST_PAYMENT_SESSION_KEY = "daymark-last-payment-attempt";

export function saveLastPaymentSession(session: LastPaymentSession): void {
  try {
    window.sessionStorage.setItem(LAST_PAYMENT_SESSION_KEY, JSON.stringify(session));
  } catch {
    /* storage unavailable */
  }
}

export function loadLastPaymentSession(): LastPaymentSession | null {
  try {
    const raw = window.sessionStorage.getItem(LAST_PAYMENT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastPaymentSession>;
    if (!parsed || typeof parsed.attemptId !== "string" || !SAFE_ID_RE.test(parsed.attemptId)) {
      return null;
    }
    return {
      attemptId: parsed.attemptId,
      orderId: typeof parsed.orderId === "string" && SAFE_ID_RE.test(parsed.orderId) ? parsed.orderId : undefined,
      items: Array.isArray(parsed.items) ? parsed.items : undefined,
      email: typeof parsed.email === "string" ? parsed.email : undefined,
    };
  } catch {
    return null;
  }
}

export interface PendingVerificationSession {
  orderId: string;
  orderNumber?: string;
  attemptId: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  expectedAmountInPaise: number;
  amountInRupees: number;
  mode: "test" | "live";
  paymentOption: "upi" | "card";
  email?: string;
  items?: AttemptedOrderItemSnapshot[];
  failureHint?: string;
  failureCodeHint?: string;
  createdAt: string;
}

const PENDING_VERIFICATION_KEY = "daymark-pending-verification";
const SIGNATURE_HEX_RE = /^[a-fA-F0-9]{32,128}$/;

export function savePendingVerificationSession(session: PendingVerificationSession): void {
  try {
    if (!SAFE_ID_RE.test(session.orderId) || !SAFE_ID_RE.test(session.attemptId)) return;
    window.sessionStorage.setItem(PENDING_VERIFICATION_KEY, JSON.stringify(session));
  } catch {
    /* storage unavailable */
  }
}

export function loadPendingVerificationSession(): PendingVerificationSession | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_VERIFICATION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingVerificationSession>;
    if (
      !parsed ||
      typeof parsed.orderId !== "string" ||
      !SAFE_ID_RE.test(parsed.orderId) ||
      typeof parsed.attemptId !== "string" ||
      !SAFE_ID_RE.test(parsed.attemptId) ||
      typeof parsed.razorpayOrderId !== "string" ||
      !RZP_ORDER_ID_RE.test(parsed.razorpayOrderId)
    ) {
      return null;
    }
    const paymentId =
      typeof parsed.razorpayPaymentId === "string" && /^pay_[A-Za-z0-9]{6,40}$/.test(parsed.razorpayPaymentId)
        ? parsed.razorpayPaymentId
        : undefined;
    const signature =
      typeof parsed.razorpaySignature === "string" && SIGNATURE_HEX_RE.test(parsed.razorpaySignature)
        ? parsed.razorpaySignature
        : undefined;
    return {
      orderId: parsed.orderId,
      orderNumber: typeof parsed.orderNumber === "string" ? clampStr(parsed.orderNumber, 24) : undefined,
      attemptId: parsed.attemptId,
      razorpayOrderId: parsed.razorpayOrderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: signature,
      expectedAmountInPaise: Math.max(0, Math.round(Number(parsed.expectedAmountInPaise) || 0)),
      amountInRupees: Math.max(0, Number(parsed.amountInRupees) || 0),
      mode: parsed.mode === "live" ? "live" : "test",
      paymentOption: parsed.paymentOption === "card" ? "card" : "upi",
      email: typeof parsed.email === "string" ? clampStr(parsed.email, 160) : undefined,
      items: Array.isArray(parsed.items) ? parsed.items : undefined,
      failureHint:
        typeof parsed.failureHint === "string"
          ? sanitizePaymentFailureReason(parsed.failureHint)
          : undefined,
      failureCodeHint:
        typeof parsed.failureCodeHint === "string" ? clampStr(parsed.failureCodeHint, 64) : undefined,
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function clearPendingVerificationSession(): void {
  try {
    window.sessionStorage.removeItem(PENDING_VERIFICATION_KEY);
  } catch {
    /* storage unavailable */
  }
}

export interface PendingPaymentRecoveryRecord {
  attemptId: string;
  orderId?: string;
  orderNumber?: string;
  uid: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  amountInRupees: number;
  paymentOption: "upi" | "card";
  mode: "test" | "live";
  email: string;
  phone?: string;
  address: {
    firstName: string;
    lastName: string;
    address: string;
    apartment?: string;
    city: string;
    state: string;
    postal: string;
  };
  items: Array<{ id: string; qty: number }>;
  itemSnapshots: AttemptedOrderItemSnapshot[];
  discountCode?: string;
  selectedCourierId?: string;
  createdAt: string;
}

const PENDING_RECOVERY_KEY = "daymark-pending-payment-recovery";

function readRecoveryMap(): Record<string, PendingPaymentRecoveryRecord> {
  try {
    const raw = window.localStorage.getItem(PENDING_RECOVERY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, PendingPaymentRecoveryRecord>)
      : {};
  } catch {
    return {};
  }
}

function writeRecoveryMap(map: Record<string, PendingPaymentRecoveryRecord>): void {
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(PENDING_RECOVERY_KEY);
    } else {
      window.localStorage.setItem(PENDING_RECOVERY_KEY, JSON.stringify(map));
    }
  } catch {
    /* storage unavailable */
  }
}

export function savePendingPaymentRecovery(record: PendingPaymentRecoveryRecord): void {
  if (!record.uid || !SAFE_ID_RE.test(record.attemptId)) return;
  const map = readRecoveryMap();
  map[record.uid] = record;
  writeRecoveryMap(map);
}

export function loadPendingPaymentRecovery(uid: string): PendingPaymentRecoveryRecord | null {
  if (!uid) return null;
  const map = readRecoveryMap();
  const entry = map[uid];
  if (!entry || entry.uid !== uid || !SAFE_ID_RE.test(entry.attemptId)) return null;
  if (!entry.razorpayOrderId && !entry.razorpayPaymentId) return null;
  if (!Array.isArray(entry.items) || entry.items.length === 0) return null;
  return entry;
}

export function updatePendingPaymentRecovery(
  uid: string,
  patch: Partial<Pick<PendingPaymentRecoveryRecord, "razorpayPaymentId" | "razorpayOrderId" | "attemptId">>
): void {
  if (!uid) return;
  const map = readRecoveryMap();
  const existing = map[uid];
  if (!existing) return;
  map[uid] = { ...existing, ...patch };
  writeRecoveryMap(map);
}

export function clearPendingPaymentRecovery(uid: string): void {
  if (!uid) return;
  const map = readRecoveryMap();
  if (!(uid in map)) return;
  delete map[uid];
  writeRecoveryMap(map);
}

export async function issueRazorpayRefundApi(
  idToken: string,
  params: {
    paymentId: string;
    orderId?: string;
    amountInRupees?: number;
    reason: string;
  }
): Promise<{
  refundId: string;
  status: "pending" | "processed";
  amountInRupees: number;
  mode: "test" | "live";
}> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20_000);
  try {
    const resp = await fetch("/api/razorpay/refund", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    const data = (await resp.json().catch(() => ({}))) as {
      refundId?: string;
      status?: "pending" | "processed";
      amountInRupees?: number;
      mode?: "test" | "live";
      error?: string;
    };
    if (!resp.ok || !data.refundId) {
      throw new Error(data.error || "Could not process refund with Razorpay.");
    }
    return {
      refundId: data.refundId,
      status: data.status === "processed" ? "processed" : "pending",
      amountInRupees: typeof data.amountInRupees === "number" ? data.amountInRupees : params.amountInRupees || 0,
      mode: data.mode === "live" ? "live" : "test",
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export interface BatchReconcileResultItem {
  orderId: string;
  razorpayOrderId: string;
  paymentId: string;
  status: PaymentAttemptStatus;
  rawGatewayStatus: PaymentGatewayStatus;
  verified: boolean;
  amountInRupees: number;
  method?: PaymentMethodLabel;
  paymentMethodDetail?: string;
  methodProvider?: string;
  transactionRef?: string;
  failureReason?: string;
  failureCode?: string;
  serverOrderOutcome?: string;
  serverOrderId?: string;
  mode?: "test" | "live";
}

export async function runBatchReconcileApi(
  idToken: string,
  items: Array<{ orderId?: string; paymentId?: string; razorpayOrderId?: string }>
): Promise<{ checked: number; mode: "test" | "live"; results: BatchReconcileResultItem[] }> {
  const resp = await fetch("/api/razorpay/reconcile", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ items }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    checked?: number;
    mode?: "test" | "live";
    results?: BatchReconcileResultItem[];
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || "Could not run payment reconciliation right now.");
  }
  return {
    checked: Number(data.checked) || 0,
    mode: data.mode === "live" ? "live" : "test",
    results: Array.isArray(data.results) ? data.results : [],
  };
}
