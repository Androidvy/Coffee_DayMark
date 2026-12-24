import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Copy, Mail, ShieldCheck, XCircle } from "lucide-react";
import type { PaymentRecord } from "../../shared/paymentTypes";
import { formatPrice } from "../data/products";
import { useCart } from "../context/CartContext";
import {
  subscribeCustomerOrderById,
  type AdminOrderRecord,
} from "../services/firebaseStore";
import {
  loadLastPaymentSession,
  subscribePaymentAttemptById,
} from "../services/paymentStore";
import { ArrowRightIcon } from "../components/Icons";

const SUPPORT_EMAIL = "support@daymarkcoffee.in";

export function PaymentFailedPage() {
  const { navigate, search, showToast } = useCart();

  const urlParams = useMemo(() => new URLSearchParams(search || ""), [search]);
  const lastSession = useMemo(() => loadLastPaymentSession(), []);

  const activeOrderId = urlParams.get("order") || lastSession?.orderId || "";
  const activeAttemptId = urlParams.get("attempt") || lastSession?.attemptId || "";

  const [liveOrder, setLiveOrder] = useState<AdminOrderRecord | null>(null);
  const [livePayment, setLivePayment] = useState<PaymentRecord | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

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
                  <button
                    type="button"
                    className="btn-pill btn-pill-dark w-full"
                    onClick={() => navigate("/checkout")}
                  >
                    <span>Try Payment Again</span>
                    <ArrowRightIcon />
                  </button>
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
