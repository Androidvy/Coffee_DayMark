import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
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
import { clampStr, db, handleFirestoreError, OperationType } from "../lib/firebase";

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
    await setDoc(doc(db, "payments", attemptId), {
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
      transactionRef: sanitizeTransactionRef(input.transactionRef),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return attemptId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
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
  failureReason: string;
  failureCode: string;
  mode: "test" | "live";
  checkedAt: string;
}

export async function checkRazorpayPaymentStatusApi(
  idToken: string,
  params: { paymentId?: string; razorpayOrderId?: string }
): Promise<GatewayStatusCheckResult> {
  const resp = await fetch("/api/razorpay/check-status", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      paymentId: params.paymentId || "",
      razorpayOrderId: params.razorpayOrderId || "",
    }),
  });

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
    verified: Boolean(data.verified && status === "Success"),
    status,
    rawGatewayStatus,
    paymentId: clampStr(data.paymentId, 64),
    razorpayOrderId: clampStr(data.razorpayOrderId, 64),
    method: normalizePaymentMethodLabel(data.method),
    paymentMethodDetail: clampStr(data.paymentMethodDetail, 60),
    methodProvider: clampStr(data.methodProvider, 60),
    transactionRef: sanitizeTransactionRef(data.transactionRef),
    amountInRupees: typeof data.amountInRupees === "number" ? data.amountInRupees : null,
    failureReason: sanitizePaymentFailureReason(data.failureReason),
    failureCode: clampStr(data.failureCode, 64),
    mode: data.mode === "live" ? "live" : "test",
    checkedAt: typeof data.checkedAt === "string" ? data.checkedAt : new Date().toISOString(),
  };
}

export async function reconcilePaymentAttemptAdmin(
  idToken: string,
  payment: PaymentRecord
): Promise<PaymentRecord> {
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
      verified: checked.verified,
      mode: checked.mode,
      updatedAt: serverTimestamp(),
    });

    // Keep linked order payment status synchronized when gateway status is conclusive
    if (payment.orderId && SAFE_ID_RE.test(payment.orderId)) {
      if (checked.status === "Success") {
        const orderPatch: Record<string, unknown> = {
          paymentStatus: "Paid",
          updatedAt: serverTimestamp(),
        };
        if (/^pay_[A-Za-z0-9]+$/.test(safePaymentId)) {
          orderPatch.razorpayPaymentId = safePaymentId;
        }
        await updateDoc(doc(db, "orders", payment.orderId), orderPatch).catch(() => undefined);
      } else if (checked.status === "Failed") {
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
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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
    if (checked.status === "Success" && /^pay_[A-Za-z0-9]+$/.test(safePaymentId)) {
      await updateDoc(doc(db, "orders", payment.orderId), {
        paymentStatus: "Paid",
        razorpayPaymentId: safePaymentId,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    } else if (checked.status === "Failed") {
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

