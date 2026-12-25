import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clock3, Loader2, Lock, Mail, Package, RefreshCw, ShieldCheck } from "lucide-react";
import type { PaymentRecord } from "../../shared/paymentTypes";
import { formatPrice } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import {
  confirmPendingOrderAtomically,
  fetchCustomerOrders,
  subscribeCustomerOrderById,
  type AdminOrderRecord,
} from "../services/firebaseStore";
import {
  clearPendingPaymentRecovery,
  clearPendingVerificationSession,
  linkPaymentAttemptToOrder,
  loadLastPaymentSession,
  loadPendingPaymentRecovery,
  loadPendingVerificationSession,
  saveLastPaymentSession,
  subscribePaymentAttemptById,
} from "../services/paymentStore";
import { queueAndSendTransactionalEmail } from "../services/emailOutbox";
import { formatIstDateTime } from "../utils/dateTime";
import { ArrowRightIcon } from "../components/Icons";

const SUPPORT_EMAIL = "support@daymarkcoffee.in";
const RETRY_DELAYS_MS = [1500, 3000, 5000, 8000, 12000, 18000, 25000, 30000];
const STEADY_POLL_MS = 30000;

interface BackendVerifyResponse {
  verified?: boolean;
  pending?: boolean;
  failed?: boolean;
  retryable?: boolean;
  rawStatus?: string;
  rawGatewayStatus?: string;
  status?: string;
  orderId?: string;
  razorpayOrderId?: string;
  paymentId?: string;
  mode?: "test" | "live";
  amount?: number;
  amountInRupees?: number | null;
  currency?: string;
  failureReason?: string;
  failureCode?: string;
  orderConfirmedServerSide?: boolean;
  cartClearedServerSide?: boolean;
  serverOrderOutcome?: string;
  serverOrderId?: string;
  error?: string;
}

function buildQuery(params: { orderId?: string; attemptId?: string }): string {
  const qs = new URLSearchParams();
  if (params.orderId) qs.set("order", params.orderId);
  if (params.attemptId) qs.set("attempt", params.attemptId);
  const str = qs.toString();
  return str ? `?${str}` : "";
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 16_000
): Promise<{ resp: Response; data: BackendVerifyResponse }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    const data = (await resp.json().catch(() => ({}))) as BackendVerifyResponse;
    return { resp, data };
  } finally {
    window.clearTimeout(timer);
  }
}

export function PaymentVerificationPage() {
  const { user, authReady } = useAuth();
  const { navigate, search, showToast, completeOrder } = useCart();

  const urlParams = useMemo(() => new URLSearchParams(search || ""), [search]);
  const verificationSession = useMemo(() => loadPendingVerificationSession(), []);
  const recoveryDraft = useMemo(
    () => (user?.uid ? loadPendingPaymentRecovery(user.uid) : null),
    [user?.uid]
  );
  const lastSession = useMemo(() => loadLastPaymentSession(), []);

  const activeOrderId =
    urlParams.get("order") ||
    verificationSession?.orderId ||
    recoveryDraft?.orderId ||
    lastSession?.orderId ||
    "";
  const activeAttemptId =
    urlParams.get("attempt") ||
    verificationSession?.attemptId ||
    recoveryDraft?.attemptId ||
    lastSession?.attemptId ||
    "";

  const [liveOrder, setLiveOrder] = useState<AdminOrderRecord | null>(null);
  const [livePayment, setLivePayment] = useState<PaymentRecord | null>(null);
  const [checking, setChecking] = useState(false);
  const [attemptCount, setAttemptCount] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string>(
    "Checking payment authenticity with Razorpay..."
  );
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const redirectedRef = useRef(false);
  const fallbackConfirmRef = useRef<string | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const signatureTriedRef = useRef(false);

  const activeRzpOrderId =
    verificationSession?.razorpayOrderId ||
    livePayment?.razorpayOrderId ||
    liveOrder?.razorpayOrderId ||
    recoveryDraft?.razorpayOrderId ||
    "";
  const activeRzpPaymentId =
    verificationSession?.razorpayPaymentId ||
    livePayment?.paymentId ||
    liveOrder?.razorpayPaymentId ||
    recoveryDraft?.razorpayPaymentId ||
    "";
  const activeAmountInRupees =
    verificationSession?.amountInRupees ||
    liveOrder?.finalTotal ||
    livePayment?.amount ||
    recoveryDraft?.amountInRupees ||
    0;
  const activeExpectedPaise =
    verificationSession?.expectedAmountInPaise ||
    (activeAmountInRupees > 0 ? Math.round(activeAmountInRupees * 100) : 0);
  const activeMode: "test" | "live" =
    verificationSession?.mode === "live" || livePayment?.mode === "live" || liveOrder?.razorpayMode === "live"
      ? "live"
      : "test";

  const hasContext = Boolean(activeOrderId || activeAttemptId || activeRzpOrderId || activeRzpPaymentId);

  const stopTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const redirectToConfirmed = useCallback(
    (order: AdminOrderRecord, serverCartCleared?: boolean) => {
      if (redirectedRef.current) return;
      redirectedRef.current = true;
      stopTimer();
      saveLastPaymentSession({
        attemptId: activeAttemptId || order.id,
        orderId: order.id,
        items: verificationSession?.items || recoveryDraft?.itemSnapshots || lastSession?.items,
        email: order.email || verificationSession?.email || recoveryDraft?.email,
      });
      clearPendingVerificationSession();
      if (user?.uid) clearPendingPaymentRecovery(user.uid);
      if (activeAttemptId) {
        void linkPaymentAttemptToOrder(activeAttemptId, order.id, order.orderNumber).catch(
          () => undefined
        );
      }
      showToast("Payment verified! Your order is confirmed.");
      completeOrder(order, activeAttemptId || undefined, { serverCartCleared });
    },
    [
      activeAttemptId,
      completeOrder,
      lastSession?.items,
      recoveryDraft,
      showToast,
      stopTimer,
      user?.uid,
      verificationSession,
    ]
  );

  const redirectToRecovery = useCallback(
    (orderId?: string) => {
      if (redirectedRef.current) return;
      redirectedRef.current = true;
      stopTimer();
      const targetOrderId = orderId || activeOrderId;
      saveLastPaymentSession({
        attemptId: activeAttemptId || targetOrderId,
        orderId: targetOrderId,
        items: verificationSession?.items || recoveryDraft?.itemSnapshots || lastSession?.items,
        email: liveOrder?.email || verificationSession?.email || recoveryDraft?.email,
      });
      clearPendingVerificationSession();
      if (user?.uid) clearPendingPaymentRecovery(user.uid);
      navigate(`/payment-recovery${buildQuery({ orderId: targetOrderId, attemptId: activeAttemptId })}`, {
        replace: true,
      });
    },
    [
      activeAttemptId,
      activeOrderId,
      lastSession?.items,
      liveOrder?.email,
      navigate,
      recoveryDraft,
      stopTimer,
      user?.uid,
      verificationSession,
    ]
  );

  const redirectToFailed = useCallback(
    (targetOrderId?: string) => {
      if (redirectedRef.current) return;
      redirectedRef.current = true;
      stopTimer();
      const resolvedOrderId = targetOrderId || activeOrderId;
      saveLastPaymentSession({
        attemptId: activeAttemptId || resolvedOrderId,
        orderId: resolvedOrderId,
        items: verificationSession?.items || recoveryDraft?.itemSnapshots || lastSession?.items,
        email: liveOrder?.email || verificationSession?.email || recoveryDraft?.email,
      });
      clearPendingVerificationSession();
      if (user?.uid) clearPendingPaymentRecovery(user.uid);
      navigate(`/payment-failed${buildQuery({ orderId: resolvedOrderId, attemptId: activeAttemptId })}`, {
        replace: true,
      });
    },
    [
      activeAttemptId,
      activeOrderId,
      lastSession?.items,
      liveOrder?.email,
      navigate,
      recoveryDraft,
      stopTimer,
      user?.uid,
      verificationSession,
    ]
  );

  // Warn user before accidentally closing/refreshing while verification is active
  useEffect(() => {
    if (!hasContext) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (redirectedRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasContext]);

  // Live Firestore subscriptions: instant redirect if webhook resolves first
  useEffect(() => {
    if (!activeOrderId) return;
    return subscribeCustomerOrderById(
      activeOrderId,
      (remote) => {
        if (remote) setLiveOrder(remote);
      },
      () => undefined
    );
  }, [activeOrderId]);

  useEffect(() => {
    if (!activeAttemptId) return;
    return subscribePaymentAttemptById(
      activeAttemptId,
      (remote) => {
        if (remote) setLivePayment(remote);
      },
      () => undefined
    );
  }, [activeAttemptId]);

  // Watch live Firestore order/payment state for authoritative final outcomes
  useEffect(() => {
    if (redirectedRef.current) return;

    if (
      liveOrder?.orderStatus === "refund_required" ||
      liveOrder?.paymentStatus === "Refund Required" ||
      liveOrder?.orderStatus === "refunded" ||
      liveOrder?.paymentStatus === "Refunded"
    ) {
      redirectToRecovery(liveOrder.id);
      return;
    }

    if (liveOrder?.orderStatus === "confirmed" || liveOrder?.paymentStatus === "Paid") {
      redirectToConfirmed(liveOrder);
      return;
    }

    if (
      liveOrder?.orderStatus === "cancelled" ||
      (livePayment?.status === "Failed" && livePayment.verificationSource !== "checkout_client")
    ) {
      redirectToFailed(liveOrder?.id);
    }
  }, [liveOrder, livePayment, redirectToConfirmed, redirectToFailed, redirectToRecovery]);

  // Fallback atomic confirmation only if server reported verified payment without Admin SDK confirmation
  const finalizeVerifiedCapture = useCallback(
    async (opts: {
      paymentId: string;
      razorpayOrderId: string;
      mode: "test" | "live";
      orderConfirmedServerSide?: boolean;
      cartClearedServerSide?: boolean;
      serverOrderOutcome?: string;
      serverOrderId?: string;
    }) => {
      if (!user || redirectedRef.current) return;
      if (fallbackConfirmRef.current === opts.paymentId) return;
      fallbackConfirmRef.current = opts.paymentId;

      const targetOrderId = opts.serverOrderId || activeOrderId;

      if (
        opts.serverOrderOutcome === "flagged_refund_stock_unavailable" ||
        opts.serverOrderOutcome === "flagged_refund_amount_mismatch"
      ) {
        redirectToRecovery(targetOrderId);
        return;
      }

      if (opts.orderConfirmedServerSide) {
        setStatusMessage("Payment verified! Loading your order confirmation...");
        try {
          const orders = await fetchCustomerOrders(user.uid);
          const matched =
            orders.find((o) => o.id === targetOrderId) ||
            orders.find((o) => o.razorpayPaymentId === opts.paymentId) ||
            null;
          if (matched) {
            if (matched.orderStatus === "refund_required" || matched.orderStatus === "refunded") {
              redirectToRecovery(matched.id);
              return;
            }
            const idToken = await user.getIdToken().catch(() => "");
            if (idToken && matched.email) {
              void queueAndSendTransactionalEmail({
                idToken,
                dedupeKey: `order-confirm-${matched.id}`,
                type: "order_confirmation",
                to: matched.email,
                userId: user.uid,
                orderId: matched.id,
                orderNumber: matched.orderNumber,
                paymentId: opts.paymentId,
                amount: matched.finalTotal,
              }).catch(() => undefined);
            }
            redirectToConfirmed(matched, Boolean(opts.cartClearedServerSide));
            return;
          }
        } catch {
          /* live snapshot or next retry will deliver the order */
        }
        // Release guard so snapshot/next retry can finish cleanly
        fallbackConfirmRef.current = null;
        return;
      }

      // Preview / non-Admin fallback: confirm atomically via Firestore transaction (never double-deducts stock)
      if (activeOrderId) {
        try {
          setStatusMessage("Payment verified! Finalizing your order...");
          const res = await confirmPendingOrderAtomically({
            uid: user.uid,
            orderId: activeOrderId,
            razorpayOrderId: opts.razorpayOrderId,
            razorpayPaymentId: opts.paymentId,
            razorpayMode: opts.mode,
          });
          const idToken = await user.getIdToken().catch(() => "");
          if (idToken && res.order.email) {
            if (res.outcome === "confirmed" || res.outcome === "already_confirmed") {
              void queueAndSendTransactionalEmail({
                idToken,
                dedupeKey: `order-confirm-${res.order.id}`,
                type: "order_confirmation",
                to: res.order.email,
                userId: user.uid,
                orderId: res.order.id,
                orderNumber: res.order.orderNumber,
                paymentId: opts.paymentId,
                amount: res.order.finalTotal,
              }).catch(() => undefined);
            } else if (res.outcome === "refund_required") {
              void queueAndSendTransactionalEmail({
                idToken,
                dedupeKey: `refund-req-${res.order.id}`,
                type: "refund_update",
                to: res.order.email,
                userId: user.uid,
                orderId: res.order.id,
                orderNumber: res.order.orderNumber,
                paymentId: opts.paymentId,
                amount: res.order.finalTotal,
                reason: res.refundReason,
              }).catch(() => undefined);
            }
          }
          if (res.outcome === "refund_required") {
            redirectToRecovery(res.order.id);
          } else {
            redirectToConfirmed(res.order, Boolean(res.cartCleared));
          }
          return;
        } catch {
          fallbackConfirmRef.current = null;
          setStatusMessage("Payment received. Finalizing order confirmation automatically...");
        }
      }
    },
    [activeOrderId, redirectToConfirmed, redirectToRecovery, user]
  );

  // Authoritative backend verification call
  const runVerification = useCallback(
    async (manual = false) => {
      if (!authReady || !user || redirectedRef.current || inFlightRef.current) return;
      if (!activeRzpOrderId && !activeRzpPaymentId) return;

      inFlightRef.current = true;
      setChecking(true);

      try {
        let idToken = await user.getIdToken();
        const canUseSignatureEndpoint = Boolean(
          !signatureTriedRef.current &&
            verificationSession?.razorpaySignature &&
            verificationSession?.razorpayPaymentId &&
            verificationSession?.razorpayOrderId
        );

        const callEndpoint = async (token: string, useSignature: boolean) => {
          if (useSignature && verificationSession) {
            return fetchJsonWithTimeout("/api/razorpay/verify-payment", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                razorpay_order_id: verificationSession.razorpayOrderId,
                razorpay_payment_id: verificationSession.razorpayPaymentId,
                razorpay_signature: verificationSession.razorpaySignature,
                expectedAmountInPaise: activeExpectedPaise || undefined,
              }),
            });
          }
          return fetchJsonWithTimeout("/api/razorpay/check-status", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              ...(activeRzpPaymentId ? { paymentId: activeRzpPaymentId } : {}),
              ...(activeRzpOrderId ? { razorpayOrderId: activeRzpOrderId } : {}),
            }),
          });
        };

        let { resp, data } = await callEndpoint(idToken, canUseSignatureEndpoint);

        // Refresh expired ID token once if needed
        if (resp.status === 401) {
          try {
            idToken = await user.getIdToken(true);
            ({ resp, data } = await callEndpoint(idToken, canUseSignatureEndpoint));
          } catch {
            /* handled below as retryable pending state */
          }
        }

        setLastCheckedAt(new Date().toISOString());

        // Consume signature verification attempt once unless transient error occurred
        const isTransient =
          resp.status === 408 ||
          resp.status === 429 ||
          resp.status >= 500 ||
          Boolean(data.retryable);
        if (canUseSignatureEndpoint && !isTransient) {
          signatureTriedRef.current = true;
        }

        if (isTransient) {
          setStatusMessage("Still awaiting confirmation from Razorpay. Retrying automatically...");
          if (manual) showToast("Still waiting for Razorpay. We will keep checking automatically.");
          return;
        }

        const rawStatus = String(data.rawStatus || data.rawGatewayStatus || "").toLowerCase();

        // Conclusive Captured-only verification (never confirm uncaptured "authorized" payments)
        if (resp.ok && data.verified === true && rawStatus === "captured") {
          const verifiedPaymentId = data.paymentId || activeRzpPaymentId;
          const verifiedRzpOrderId = data.razorpayOrderId || data.orderId || activeRzpOrderId;
          if (!verifiedPaymentId || !verifiedRzpOrderId) {
            setStatusMessage("Finalizing payment confirmation with Razorpay...");
            return;
          }
          // Verify amount matches order total when known
          const returnedPaise =
            typeof data.amount === "number"
              ? Math.round(data.amount)
              : typeof data.amountInRupees === "number"
                ? Math.round(data.amountInRupees * 100)
                : activeExpectedPaise;
          if (activeExpectedPaise > 0 && returnedPaise > 0 && returnedPaise !== activeExpectedPaise) {
            setStatusMessage("Payment amount could not be matched.");
            redirectToFailed(activeOrderId);
            return;
          }

          await finalizeVerifiedCapture({
            paymentId: verifiedPaymentId,
            razorpayOrderId: verifiedRzpOrderId,
            mode: data.mode === "live" ? "live" : activeMode,
            orderConfirmedServerSide: Boolean(data.orderConfirmedServerSide),
            cartClearedServerSide: Boolean(data.cartClearedServerSide),
            serverOrderOutcome: data.serverOrderOutcome,
            serverOrderId: data.serverOrderId,
          });
          return;
        }

        // Conclusive Failure (gateway failed, signature mismatch, amount/order mismatch)
        const isConclusiveFailure =
          data.failed === true ||
          rawStatus === "failed" ||
          data.status === "Failed" ||
          (resp.status === 400 && !data.pending && !canUseSignatureEndpoint) ||
          (canUseSignatureEndpoint && resp.status === 400 && !data.pending);

        if (isConclusiveFailure) {
          redirectToFailed(data.serverOrderId || activeOrderId);
          return;
        }

        // Authorized / Pending / Created — keep polling on loading page until captured
        setStatusMessage(
          rawStatus === "authorized"
            ? "Payment is authorized and awaiting capture confirmation from Razorpay..."
            : "Payment is still processing with your bank or UPI app. Checking again..."
        );
        if (manual) {
          showToast(
            rawStatus === "authorized"
              ? "Payment is authorized and waiting for Razorpay capture confirmation."
              : "Payment is still pending. Please wait while we verify it."
          );
        }
      } catch {
        setStatusMessage("Connection interrupted while checking payment. Retrying automatically...");
        if (manual) showToast("Network issue while checking status. Retrying automatically.");
      } finally {
        inFlightRef.current = false;
        setChecking(false);
      }
    },
    [
      activeExpectedPaise,
      activeMode,
      activeOrderId,
      activeRzpOrderId,
      activeRzpPaymentId,
      authReady,
      finalizeVerifiedCapture,
      redirectToFailed,
      showToast,
      user,
      verificationSession,
    ]
  );

  // Run first backend verification immediately on mount, then automatically retry while pending
  useEffect(() => {
    if (!authReady || !user || !hasContext || redirectedRef.current) return;
    if (!activeRzpOrderId && !activeRzpPaymentId) return;

    if (attemptCount === 0) {
      setAttemptCount(1);
      void runVerification(false);
      return;
    }

    stopTimer();
    const delay =
      attemptCount - 1 < RETRY_DELAYS_MS.length
        ? RETRY_DELAYS_MS[attemptCount - 1]
        : STEADY_POLL_MS;

    retryTimerRef.current = window.setTimeout(() => {
      if (document.visibilityState === "hidden") {
        // Still increment smoothly when tab becomes visible again
        setAttemptCount((c) => c + 1);
        return;
      }
      setAttemptCount((c) => c + 1);
      void runVerification(false);
    }, delay);

    return stopTimer;
  }, [
    activeRzpOrderId,
    activeRzpPaymentId,
    attemptCount,
    authReady,
    hasContext,
    runVerification,
    stopTimer,
    user,
  ]);

  // Immediately re-check when customer returns to this tab
  useEffect(() => {
    if (!hasContext || !user) return;
    const onVisible = () => {
      if (document.visibilityState === "visible" && !redirectedRef.current) {
        void runVerification(false);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [hasContext, runVerification, user]);

  if (!hasContext) {
    return (
      <main id="paymentVerificationPage" className="ck-page-v2">
        <section className="ck-wrap-v2">
          <div className="ck-container">
            <div className="ck-card ck-empty-card">
              <Package size={36} strokeWidth={1.6} aria-hidden="true" style={{ color: "var(--dm-green)" }} />
              <h1 className="bag-empty-title mt-3">No active payment to verify</h1>
              <p className="bag-empty-text">
                Start a checkout to verify a payment, or view your recent orders in My Account.
              </p>
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  className="btn-pill btn-pill-dark"
                  onClick={() => navigate("/checkout")}
                >
                  <span>Go to Checkout</span>
                  <ArrowRightIcon />
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-outline"
                  onClick={() => navigate("/account")}
                >
                  <span>View My Orders</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main id="paymentVerificationPage" className="ck-page-v2">
      <section className="oc-hero-v2 is-pending" aria-live="polite" aria-busy="true">
        <div className="ck-container">
          <div className="dm-verify-shell">
            <div className="dm-verify-spinner-wrap" role="status" aria-label="Verifying your payment">
              <span className="dm-verify-spinner" aria-hidden="true" />
              <Lock size={20} strokeWidth={2} className="dm-verify-spinner-icon" aria-hidden="true" />
            </div>

            <p className="oc-hero-kicker justify-center mt-5 mb-2">
              <span>Secure Payment Verification</span>
              {(liveOrder?.orderNumber || verificationSession?.orderNumber) && (
                <>
                  <span className="oc-hero-kicker-sep" aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {liveOrder?.orderNumber || verificationSession?.orderNumber}
                  </span>
                </>
              )}
            </p>

            <h1 className="oc-title-v2 text-center">Verifying Your Payment...</h1>
            <p className="oc-lead-v2 text-center max-w-xl mx-auto">
              Please wait while we verify your payment.
            </p>

            <div className="dm-verify-status-row mt-6" role="group" aria-label="Verification status">
              <div className="dm-verify-status-card">
                <span className="dm-verify-status-label">Payment Status</span>
                <span className="dm-verify-status-value">
                  <Clock3 size={15} aria-hidden="true" />
                  <span>Pending</span>
                </span>
              </div>
              <div className="dm-verify-status-card">
                <span className="dm-verify-status-label">Order Status</span>
                <span className="dm-verify-status-value">
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                  <span>Processing</span>
                </span>
              </div>
              {activeAmountInRupees > 0 && (
                <div className="dm-verify-status-card">
                  <span className="dm-verify-status-label">Amount</span>
                  <span className="dm-verify-status-value tabular-nums">
                    {formatPrice(activeAmountInRupees)}
                  </span>
                </div>
              )}
            </div>

            <div className="oc-pay-banner is-pending mt-6 text-left max-w-xl w-full" role="alert">
              <div className="flex items-start gap-3 flex-1 min-w-0">
                <ShieldCheck size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <strong className="block">Please do not refresh or close this page.</strong>
                  <p className="mb-0 text-sm opacity-90">{statusMessage}</p>
                  {lastCheckedAt && (
                    <p className="mb-0 mt-1 text-xs tabular-nums opacity-75">
                      Last verified with server: {formatIstDateTime(lastCheckedAt)}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="ck-wrap-v2">
        <div className="ck-container max-w-2xl">
          <div className="ck-card">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="ck-card-heading mb-0">Transaction reference</h2>
              {activeMode === "test" && (
                <span className="text-xs font-semibold uppercase tracking-wider opacity-70">
                  Test Mode
                </span>
              )}
            </div>

            <dl className="oc-pay-tx-grid">
              <div className="oc-pay-tx-item">
                <dt>Order Reference</dt>
                <dd className="tabular-nums">
                  {liveOrder?.orderNumber || verificationSession?.orderNumber || activeOrderId || "—"}
                </dd>
              </div>
              <div className="oc-pay-tx-item">
                <dt>Razorpay Payment ID</dt>
                <dd className="tabular-nums">{activeRzpPaymentId || "Awaiting gateway ID"}</dd>
              </div>
              <div className="oc-pay-tx-item">
                <dt>Razorpay Order ID</dt>
                <dd className="tabular-nums">{activeRzpOrderId || "—"}</dd>
              </div>
              <div className="oc-pay-tx-item">
                <dt>Verification Method</dt>
                <dd>Server Signature &amp; Gateway Check</dd>
              </div>
              <div className="oc-pay-tx-item">
                <dt>Payment Initiated (IST)</dt>
                <dd className="tabular-nums">
                  {formatIstDateTime(liveOrder?.paymentInitiatedAt || livePayment?.initiatedAt || liveOrder?.createdAt)}
                </dd>
              </div>
            </dl>

            <p className="text-xs opacity-75 mt-4 mb-0">
              Your order is only confirmed and stock is only reserved once Razorpay verifies that
              your payment is captured. Even if your connection drops or you close this tab, our
              background webhook will finish processing it automatically.
            </p>

            {attemptCount >= 3 && (
              <div className="flex flex-wrap items-center justify-between gap-3 mt-5 pt-4 border-t border-black/10">
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                    `Payment Verification Help — ${activeRzpPaymentId || activeOrderId || "DAYMARK"}`
                  )}`}
                  className="inline-flex items-center gap-2 text-sm font-semibold hover:underline"
                >
                  <Mail size={15} aria-hidden="true" />
                  <span>{SUPPORT_EMAIL}</span>
                </a>
                <div className="flex flex-wrap items-center gap-2">
                  {attemptCount >= 5 && (
                    <button
                      type="button"
                      className="btn-pill btn-pill-outline"
                      onClick={() => navigate("/account")}
                    >
                      <span>Go to My Orders</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-pill btn-pill-outline"
                    disabled={checking}
                    onClick={() => void runVerification(true)}
                  >
                    <RefreshCw size={14} className={checking ? "animate-spin" : ""} aria-hidden="true" />
                    <span>Check Now</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
