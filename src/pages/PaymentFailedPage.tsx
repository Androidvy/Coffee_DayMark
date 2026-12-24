import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Mail, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import type { PaymentRecord } from "../../shared/paymentTypes";
import { formatPrice } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import {
  subscribeCustomerOrderById,
  type AdminOrderRecord,
} from "../services/firebaseStore";
import {
  loadLastPaymentSession,
  saveLastPaymentSession,
  savePendingVerificationSession,
  subscribePaymentAttemptById,
} from "../services/paymentStore";
import {
  openRazorpayRetryPaymentFlow,
  type RazorpayFlowError,
} from "../services/razorpayClient";
import { canRetryOrderPayment } from "../utils/orderStatus";
import { formatIstDateTime } from "../utils/dateTime";
import { ArrowRightIcon } from "../components/Icons";

const SUPPORT_EMAIL = "support@daymarkcoffee.in";

export function PaymentFailedPage() {
  const { navigate, search, showToast } = useCart();
  const { user, profile } = useAuth();

  const urlParams = useMemo(() => new URLSearchParams(search || ""), [search]);
  const lastSession = useMemo(() => loadLastPaymentSession(), []);

  const activeOrderId = urlParams.get("order") || lastSession?.orderId || "";
  const activeAttemptId = urlParams.get("attempt") || lastSession?.attemptId || "";

  const [liveOrder, setLiveOrder] = useState<AdminOrderRecord | null>(null);
  const [livePayment, setLivePayment] = useState<PaymentRecord | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const retryLockRef = useRef(false);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        retryLockRef.current = false;
        setRetrying(false);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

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

  // Safety guard: never display a false failure if backend later confirmed the payment
  useEffect(() => {
    if (
      liveOrder?.orderStatus === "confirmed" ||
      liveOrder?.paymentStatus === "Paid"
    ) {
      const qs = new URLSearchParams();
      qs.set("order", liveOrder.id);
      if (activeAttemptId) qs.set("attempt", activeAttemptId);
      navigate(`/order-confirmation?${qs.toString()}`, { replace: true });
      return;
    }
    if (
      liveOrder?.orderStatus === "refund_required" ||
      liveOrder?.paymentStatus === "Refund Required" ||
      liveOrder?.orderStatus === "refunded" ||
      liveOrder?.paymentStatus === "Refunded"
    ) {
      const qs = new URLSearchParams();
      qs.set("order", liveOrder.id);
      if (activeAttemptId) qs.set("attempt", activeAttemptId);
      navigate(`/payment-recovery?${qs.toString()}`, { replace: true });
    }
  }, [activeAttemptId, liveOrder, navigate]);

  const displayAmount = livePayment?.amount ?? liveOrder?.finalTotal ?? 0;
  const displayPaymentId = livePayment?.paymentId || liveOrder?.razorpayPaymentId || "";
  const displayRazorpayOrderId = livePayment?.razorpayOrderId || liveOrder?.razorpayOrderId || "";
  const displayRef = displayPaymentId || displayRazorpayOrderId || activeOrderId || activeAttemptId;
  const failureReason =
    livePayment?.failureReason ||
    "Your payment could not be completed. No order was confirmed and no stock was reserved.";

  const copyReference = async () => {
    if (!displayRef) return;
    try {
      await navigator.clipboard.writeText(displayRef);
      setCopiedRef(true);
      showToast("Reference ID copied.");
      window.setTimeout(() => setCopiedRef(false), 2000);
    } catch {
      showToast("Select and copy the reference ID shown below.");
    }
  };

  const canDirectRetry = Boolean(liveOrder?.id && user && canRetryOrderPayment(liveOrder));

  const handleRetryPayment = useCallback(async () => {
    if (!liveOrder || !user) {
      navigate("/checkout");
      return;
    }
    if (retryLockRef.current) return;
    retryLockRef.current = true;
    setRetrying(true);
    setRetryError(null);

    const paymentOption: "upi" | "card" = liveOrder.paymentOption === "card" ? "card" : "upi";
    const customerName =
      `${liveOrder.address?.firstName || ""} ${liveOrder.address?.lastName || ""}`.trim() ||
      profile?.displayName ||
      user.displayName ||
      "DAYMARK Customer";

    try {
      const idToken = await user.getIdToken();
      await openRazorpayRetryPaymentFlow({
        idToken,
        orderId: liveOrder.id,
        paymentOption,
        customerName,
        customerEmail: liveOrder.email || user.email || "",
        customerPhone: liveOrder.phone || profile?.phone || "",
        description: `Retry payment for ${liveOrder.orderNumber}`,
        timeoutSeconds: 300,
        onPaymentSubmitted: async (info) => {
          saveLastPaymentSession({
            attemptId: info.attemptId,
            orderId: liveOrder.id,
            items: lastSession?.items,
            email: liveOrder.email || user.email || undefined,
          });
          savePendingVerificationSession({
            orderId: liveOrder.id,
            orderNumber: liveOrder.orderNumber,
            attemptId: info.attemptId,
            razorpayOrderId: info.razorpayOrderId,
            razorpayPaymentId: info.razorpayPaymentId,
            razorpaySignature: info.razorpaySignature,
            expectedAmountInPaise: info.expectedAmountInPaise,
            amountInRupees: Math.round(info.expectedAmountInPaise) / 100,
            mode: info.mode,
            paymentOption: info.paymentOption,
            email: liveOrder.email || user.email || undefined,
            items: lastSession?.items,
            createdAt: new Date().toISOString(),
          });
          navigate(
            `/payment-verification?order=${encodeURIComponent(liveOrder.id)}&attempt=${encodeURIComponent(info.attemptId)}`
          );
        },
        onPaymentFailedEvent: async (info) => {
          if (info.paymentId) {
            saveLastPaymentSession({
              attemptId: info.attemptId,
              orderId: liveOrder.id,
              items: lastSession?.items,
              email: liveOrder.email || user.email || undefined,
            });
            savePendingVerificationSession({
              orderId: liveOrder.id,
              orderNumber: liveOrder.orderNumber,
              attemptId: info.attemptId,
              razorpayOrderId: info.razorpayOrderId,
              razorpayPaymentId: info.paymentId,
              expectedAmountInPaise: info.expectedAmountInPaise,
              amountInRupees: Math.round(info.expectedAmountInPaise) / 100,
              mode: info.mode,
              paymentOption: info.paymentOption,
              email: liveOrder.email || user.email || undefined,
              items: lastSession?.items,
              failureHint: info.failureReason,
              failureCodeHint: info.failureCode,
              createdAt: new Date().toISOString(),
            });
            navigate(
              `/payment-verification?order=${encodeURIComponent(liveOrder.id)}&attempt=${encodeURIComponent(info.attemptId)}`
            );
            return;
          }
          setRetryError(info.failureReason);
        },
      });
    } catch (err) {
      const flowErr = err as RazorpayFlowError;
      if (flowErr?.retryCode === "ALREADY_PAID") {
        showToast("Payment already confirmed! Opening your order confirmation.");
        navigate(`/order-confirmation?order=${encodeURIComponent(liveOrder.id)}`);
        return;
      }
      if (flowErr?.retryCode === "PAYMENT_IN_PROGRESS") {
        const msg =
          flowErr.message ||
          "A payment attempt is already processing with Razorpay. Please check My Orders shortly.";
        setRetryError(msg);
        if (flowErr.razorpayOrderId && flowErr.attemptId) {
          savePendingVerificationSession({
            orderId: liveOrder.id,
            orderNumber: liveOrder.orderNumber,
            attemptId: flowErr.attemptId,
            razorpayOrderId: flowErr.razorpayOrderId,
            razorpayPaymentId: flowErr.paymentId,
            expectedAmountInPaise: Math.round((Number(liveOrder.finalTotal) || 0) * 100),
            amountInRupees: Number(liveOrder.finalTotal) || 0,
            mode: liveOrder.razorpayMode === "live" ? "live" : "test",
            paymentOption,
            email: liveOrder.email || user.email || undefined,
            items: lastSession?.items,
            createdAt: new Date().toISOString(),
          });
          navigate(
            `/payment-verification?order=${encodeURIComponent(liveOrder.id)}&attempt=${encodeURIComponent(flowErr.attemptId)}`
          );
          return;
        }
        showToast(msg);
        return;
      }
      if (flowErr?.paymentState === "cancelled") {
        showToast("Payment window closed. You can retry anytime.");
        return;
      }
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Unable to start retry payment right now. Please try again.";
      setRetryError(msg);
      showToast(msg);
    } finally {
      retryLockRef.current = false;
      setRetrying(false);
    }
  }, [lastSession?.items, liveOrder, navigate, profile, showToast, user]);

  return (
    <main id="paymentFailedPage" className="ck-page-v2">
      <section className="oc-hero-v2 is-failed">
        <div className="ck-container">
          <div className="oc-hero-content">
            <div className="oc-state-badge is-failed" aria-hidden="true">
              <XCircle size={30} strokeWidth={2.2} />
            </div>

            <div className="oc-hero-text">
              <p className="oc-hero-kicker">
                <span>Payment Not Completed</span>
                {liveOrder?.orderNumber && (
                  <>
                    <span className="oc-hero-kicker-sep" aria-hidden="true">·</span>
                    <span className="tabular-nums">{liveOrder.orderNumber}</span>
                  </>
                )}
              </p>
              <h1 className="oc-title-v2">Payment Failed</h1>
              <p className="oc-lead-v2">{failureReason}</p>
            </div>

            {displayAmount > 0 && (
              <div className="oc-hero-total">
                <span className="oc-hero-total-label">Attempted amount</span>
                <span className="oc-hero-total-value tabular-nums">
                  {formatPrice(displayAmount)}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="ck-wrap-v2">
        <div className="ck-container">
          <div className="ck-grid-v2">
            <div className="ck-form-col">
              <div className="oc-pay-banner is-failed mb-5" role="alert">
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  <AlertTriangle size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <strong className="block">No order was placed</strong>
                    <p className="mb-0 text-sm">
                      Your shopping bag is still saved and no stock was reserved. If any amount was
                      deducted from your bank account, Razorpay refunds it automatically within 5–7
                      working days.
                    </p>
                    {livePayment?.failureCode && (
                      <span className="block mt-1 text-xs tabular-nums opacity-80">
                        Error code: {livePayment.failureCode}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="ck-card">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div className="oc-info-head mb-0">
                    <ShieldCheck size={18} className="oc-info-icon" aria-hidden="true" />
                    <h2 className="ck-card-heading mb-0">Payment attempt details</h2>
                  </div>
                  {displayRef && (
                    <button
                      type="button"
                      className="btn-pill btn-pill-outline"
                      onClick={() => void copyReference()}
                    >
                      {copiedRef ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedRef ? "Copied" : "Copy Reference"}</span>
                    </button>
                  )}
                </div>

                <dl className="oc-pay-tx-grid">
                  <div className="oc-pay-tx-item">
                    <dt>Payment Status</dt>
                    <dd className="font-bold text-red-700">Failed</dd>
                  </div>
                  <div className="oc-pay-tx-item">
                    <dt>Order Status</dt>
                    <dd className="font-bold text-red-700">Cancelled</dd>
                  </div>
                  <div className="oc-pay-tx-item">
                    <dt>Order Reference</dt>
                    <dd className="tabular-nums">{liveOrder?.orderNumber || activeOrderId || "—"}</dd>
                  </div>
                  <div className="oc-pay-tx-item">
                    <dt>Razorpay Payment ID</dt>
                    <dd className="tabular-nums">{displayPaymentId || "Not assigned"}</dd>
                  </div>
                  {displayRazorpayOrderId && (
                    <div className="oc-pay-tx-item">
                      <dt>Razorpay Order ID</dt>
                      <dd className="tabular-nums">{displayRazorpayOrderId}</dd>
                    </div>
                  )}
                  <div className="oc-pay-tx-item">
                    <dt>Payment Initiated (IST)</dt>
                    <dd className="tabular-nums">
                      {formatIstDateTime(liveOrder?.paymentInitiatedAt || livePayment?.initiatedAt || liveOrder?.createdAt)}
                    </dd>
                  </div>
                  <div className="oc-pay-tx-item">
                    <dt>Payment Failed (IST)</dt>
                    <dd className="tabular-nums">
                      {formatIstDateTime(liveOrder?.paymentFailedAt || livePayment?.failedAt)}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className="ck-summary-col">
              <aside className="ck-summary-v2">
                <h2 className="ck-summary-title mb-3">Try again safely</h2>
                <p className="text-sm opacity-80 mb-5">
                  You can retry with UPI or a domestic Indian card from checkout. Your bag items
                  are untouched.
                </p>

                <div className="flex flex-col gap-3">
                  {retryError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                    >
                      {retryError}
                    </div>
                  )}
                  {canDirectRetry ? (
                    <>
                      <button
                        type="button"
                        className="btn-pill btn-pill-dark w-full"
                        disabled={retrying}
                        onClick={() => void handleRetryPayment()}
                      >
                        {retrying && <RefreshCw size={14} className="animate-spin" aria-hidden="true" />}
                        <span>{retrying ? "Starting Retry…" : "Retry Payment"}</span>
                        {!retrying && <ArrowRightIcon />}
                      </button>
                      <button
                        type="button"
                        className="btn-pill btn-pill-outline w-full"
                        onClick={() => navigate("/checkout")}
                      >
                        <span>Edit in Checkout</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-pill btn-pill-dark w-full"
                      onClick={() => navigate("/checkout")}
                    >
                      <span>Try Payment Again</span>
                      <ArrowRightIcon />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-pill btn-pill-outline w-full"
                    onClick={() => navigate("/cart")}
                  >
                    <span>Return to Bag</span>
                  </button>
                  <button
                    type="button"
                    className="btn-pill btn-pill-outline w-full"
                    onClick={() => navigate("/account")}
                  >
                    <span>View My Orders</span>
                  </button>
                </div>

                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                    `Failed Payment Help — ${displayRef || "DAYMARK"}`
                  )}`}
                  className="inline-flex items-center gap-2 text-sm font-semibold mt-5 hover:underline"
                >
                  <Mail size={15} aria-hidden="true" />
                  <span>{SUPPORT_EMAIL}</span>
                </a>
              </aside>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
