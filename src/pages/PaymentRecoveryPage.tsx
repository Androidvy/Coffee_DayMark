import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  Loader2,
  Mail,
  MapPin,
  Package,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { PaymentRecord } from "../../shared/paymentTypes";
import { formatPrice } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import {
  confirmPendingOrderAtomically,
  deriveRazorpayOrderDocId,
  findExistingOrderByRazorpayPaymentId,
  subscribeCustomerOrderById,
  type AdminOrderRecord,
} from "../services/firebaseStore";
import {
  clearPendingPaymentRecovery,
  linkPaymentAttemptToOrder,
  loadLastPaymentSession,
  loadPendingPaymentRecovery,
  reconcilePendingPaymentForCustomer,
  saveLastPaymentSession,
  subscribePaymentAttemptById,
} from "../services/paymentStore";
import { submitOrderApi } from "../services/shippingApi";
import { queueAndSendTransactionalEmail } from "../services/emailOutbox";
import { ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";
import { formatIstDateTime, NOT_AVAILABLE } from "../utils/dateTime";

const POLL_DELAYS_MS = [2500, 6000, 12000, 22000, 35000];
const SUPPORT_EMAIL = "support@daymarkcoffee.in";

function formatDateTime(iso?: string): string {
  const formatted = formatIstDateTime(iso);
  return formatted === NOT_AVAILABLE ? "—" : formatted;
}

export function PaymentRecoveryPage() {
  const { user } = useAuth();
  const { navigate, products, productMap, showToast, completeOrder } = useCart();

  const urlParams = useMemo(() => {
    if (typeof window === "undefined") return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);

  const sessionFallback = useMemo(() => loadLastPaymentSession(), []);
  const recoveryDraft = useMemo(
    () => (user?.uid ? loadPendingPaymentRecovery(user.uid) : null),
    [user?.uid]
  );

  const activeOrderId =
    urlParams.get("order") || recoveryDraft?.orderId || sessionFallback?.orderId || "";
  const activeAttemptId =
    urlParams.get("attempt") || recoveryDraft?.attemptId || sessionFallback?.attemptId || "";

  const [liveOrder, setLiveOrder] = useState<AdminOrderRecord | null>(null);
  const [livePayment, setLivePayment] = useState<PaymentRecord | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pollCount, setPollCount] = useState(0);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const autoConfirmRef = useRef<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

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

  const effectiveStatus: "confirming" | "confirmed" | "refund_required" | "refunded" | "failed" =
    useMemo(() => {
      if (liveOrder?.orderStatus === "refunded" || liveOrder?.paymentStatus === "Refunded") {
        return "refunded";
      }
      if (
        liveOrder?.orderStatus === "refund_required" ||
        liveOrder?.paymentStatus === "Refund Required"
      ) {
        return "refund_required";
      }
      if (liveOrder?.orderStatus === "confirmed" || liveOrder?.paymentStatus === "Paid") {
        return "confirmed";
      }
      if (livePayment?.status === "Failed") {
        return "failed";
      }
      return "confirming";
    }, [liveOrder, livePayment]);

  useRevealObserver(`recovery-${effectiveStatus}`);

  // Attempt atomic confirmation whenever payment is verified Success and order is still awaiting_payment
  useEffect(() => {
    if (!user || confirming) return;
    if (effectiveStatus !== "confirming") return;
    if (
      !livePayment ||
      livePayment.status !== "Success" ||
      !livePayment.verified ||
      livePayment.rawGatewayStatus !== "captured"
    ) {
      return;
    }
    const payId = livePayment.paymentId;
    if (!payId || autoConfirmRef.current === payId) return;

    autoConfirmRef.current = payId;
    setConfirming(true);
    setRecoveryError(null);

    void (async () => {
      try {
        // Preferred path: existing pending order created before Razorpay checkout
        if (activeOrderId && liveOrder) {
          const res = await confirmPendingOrderAtomically({
            uid: user.uid,
            orderId: activeOrderId,
            razorpayOrderId: livePayment.razorpayOrderId || liveOrder.razorpayOrderId || "",
            razorpayPaymentId: payId,
            razorpayMode: livePayment.mode === "live" ? "live" : "test",
            recoveredFromPayment: true,
            recoveryReason: "Automatically confirmed on Payment Recovery page after Razorpay verification.",
          });
          setLiveOrder(res.order);
          await linkPaymentAttemptToOrder(livePayment.id, res.order.id, res.order.orderNumber).catch(
            () => undefined
          );
          clearPendingPaymentRecovery(user.uid);
          saveLastPaymentSession({
            attemptId: livePayment.id,
            orderId: res.order.id,
            items: recoveryDraft?.itemSnapshots || sessionFallback?.items,
            email: res.order.email,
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
                paymentId: payId,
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
                paymentId: payId,
                amount: res.order.finalTotal,
                reason: res.refundReason,
              }).catch(() => undefined);
            }
          }
          if (res.outcome === "confirmed" || res.outcome === "already_confirmed") {
            showToast("Payment verified — your order is confirmed!");
            completeOrder(res.order, livePayment.id, { serverCartCleared: Boolean(res.cartCleared) });
          } else {
            showToast("Payment received — refund queued because an item sold out.");
          }
          return;
        }

        // Legacy fallback: payment succeeded without a pre-created pending order
        const existing = await findExistingOrderByRazorpayPaymentId(user.uid, payId);
        if (existing) {
          await linkPaymentAttemptToOrder(livePayment.id, existing.id, existing.orderNumber).catch(
            () => undefined
          );
          setLiveOrder(existing);
          clearPendingPaymentRecovery(user.uid);
          completeOrder(existing, livePayment.id);
          return;
        }

        if (recoveryDraft && products.length > 0) {
          const created = await submitOrderApi({
            uid: user.uid,
            email: recoveryDraft.email,
            phone: recoveryDraft.phone,
            address: recoveryDraft.address,
            items: recoveryDraft.items,
            discountCode: recoveryDraft.discountCode,
            paymentMethod: "prepaid",
            paymentOption: recoveryDraft.paymentOption,
            selectedCourierId: recoveryDraft.selectedCourierId,
            products,
            razorpayOrderId: livePayment.razorpayOrderId || recoveryDraft.razorpayOrderId,
            razorpayPaymentId: payId,
            razorpayMode: livePayment.mode === "live" ? "live" : "test",
            idempotencyOrderId: deriveRazorpayOrderDocId(payId),
          });
          await linkPaymentAttemptToOrder(livePayment.id, created.id, created.orderNumber).catch(
            () => undefined
          );
          setLiveOrder(created);
          clearPendingPaymentRecovery(user.uid);
          completeOrder(created, livePayment.id);
        }
      } catch (err) {
        autoConfirmRef.current = null;
        setRecoveryError(
          err instanceof Error
            ? err.message
            : "Still confirming your order. Please do not pay again."
        );
      } finally {
        setConfirming(false);
      }
    })();
  }, [
    user,
    confirming,
    effectiveStatus,
    livePayment,
    liveOrder,
    activeOrderId,
    recoveryDraft,
    sessionFallback,
    products,
    completeOrder,
    showToast,
  ]);

  const checkGatewayNow = useCallback(
    async (manual = false) => {
      if (!user || checking || !livePayment || livePayment.status !== "Pending") return;
      setChecking(true);
      try {
        const idToken = await user.getIdToken();
        const updated = await reconcilePendingPaymentForCustomer(idToken, livePayment);
        setLivePayment(updated);
        setLastCheckedAt(new Date().toISOString());
        if (manual) {
          showToast(
            updated.status === "Success"
              ? "Payment verified! Finalizing your order…"
              : updated.status === "Failed"
                ? "Payment did not succeed."
                : "Still awaiting confirmation from Razorpay. Do not pay again."
          );
        }
      } catch (err) {
        if (manual) {
          showToast(
            err instanceof Error ? err.message : "Could not check payment status right now."
          );
        }
      } finally {
        setChecking(false);
      }
    },
    [user, checking, livePayment, showToast]
  );

  // Bounded polling while payment is still confirming
  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (
      effectiveStatus !== "confirming" ||
      !livePayment ||
      livePayment.status !== "Pending" ||
      pollCount >= POLL_DELAYS_MS.length
    ) {
      return;
    }
    pollTimerRef.current = window.setTimeout(() => {
      setPollCount((c) => c + 1);
      void checkGatewayNow(false);
    }, POLL_DELAYS_MS[pollCount]);
    return () => {
      if (pollTimerRef.current) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [effectiveStatus, livePayment, pollCount, checkGatewayNow]);

  const displayAmount =
    livePayment?.amount ?? liveOrder?.finalTotal ?? recoveryDraft?.amountInRupees ?? 0;
  const displayPaymentId =
    livePayment?.paymentId || liveOrder?.razorpayPaymentId || recoveryDraft?.razorpayPaymentId || "";
  const displayRzpOrderId =
    livePayment?.razorpayOrderId ||
    liveOrder?.razorpayOrderId ||
    recoveryDraft?.razorpayOrderId ||
    "";
  const displayRef = displayPaymentId || displayRzpOrderId || activeOrderId || activeAttemptId;

  const displayItems = useMemo(() => {
    if (liveOrder?.items?.length) {
      return liveOrder.items.map((item) => {
        const prod = productMap.get(item.id);
        return {
          id: item.id,
          name: prod?.name || item.name,
          qty: item.qty,
          price: item.unitPrice ?? prod?.price ?? 0,
          image: prod?.image || "/images/first-light.svg",
          fallbackImage: prod?.fallbackImage || "/images/first-light.svg",
          bg: prod?.bg || "#F9CB55",
        };
      });
    }
    if (recoveryDraft?.itemSnapshots?.length) {
      return recoveryDraft.itemSnapshots.map((item) => ({
        id: item.id,
        name: item.name,
        qty: item.qty,
        price: item.unitPrice,
        image: item.image || "/images/first-light.svg",
        fallbackImage: item.fallbackImage || "/images/first-light.svg",
        bg: item.bg || "#F9CB55",
      }));
    }
    return [];
  }, [liveOrder, recoveryDraft, productMap]);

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
    <main id="paymentRecoveryPage" className="ck-page-v2">
      <section
        className={`oc-hero-v2${
          effectiveStatus === "failed"
            ? " is-failed"
            : effectiveStatus === "confirmed"
              ? ""
              : " is-pending"
        }`}
      >
        <div className="ck-container">
          <div className="oc-hero-content">
            {effectiveStatus === "confirmed" ? (
              <div className="oc-check-badge" aria-hidden="true">
                <svg className="oc-check-svg" viewBox="0 0 52 52" fill="none">
                  <circle
                    className="oc-check-circle"
                    cx="26"
                    cy="26"
                    r="23"
                    stroke="currentColor"
                    strokeWidth="2.8"
                  />
                  <path
                    className="oc-check-mark"
                    d="M15.5 27.2L22.6 34.3L36.8 19.2"
                    stroke="currentColor"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            ) : effectiveStatus === "refund_required" || effectiveStatus === "failed" ? (
              <div className="oc-state-badge is-failed" aria-hidden="true">
                <AlertTriangle size={30} strokeWidth={2.2} />
              </div>
            ) : (
              <div className="oc-state-badge is-pending" aria-hidden="true">
                {checking || confirming ? (
                  <Loader2 size={28} className="admin-spin" strokeWidth={2.2} />
                ) : (
                  <Clock3 size={30} strokeWidth={2.2} />
                )}
              </div>
            )}

            <div className="oc-hero-text">
              <p className="oc-hero-kicker">
                <span>
                  {effectiveStatus === "confirmed"
                    ? "Order Confirmed"
                    : effectiveStatus === "refunded"
                      ? "Refund Completed"
                      : effectiveStatus === "refund_required"
                        ? "Refund Required"
                        : effectiveStatus === "failed"
                          ? "Payment Failed"
                          : "Automatic Order Recovery"}
                </span>
                {liveOrder?.orderNumber && (
                  <>
                    <span className="oc-hero-kicker-sep" aria-hidden="true">
                      ·
                    </span>
                    <span className="tabular-nums">{liveOrder.orderNumber}</span>
                  </>
                )}
              </p>

              <h1 className="oc-title-v2">
                {effectiveStatus === "confirmed"
                  ? "Order Confirmed!"
                  : effectiveStatus === "refunded"
                    ? "Payment Refunded"
                    : effectiveStatus === "refund_required"
                      ? "Refund Required"
                      : effectiveStatus === "failed"
                        ? "Payment Not Completed"
                        : "Payment Received – Confirming Your Order"}
              </h1>

              <p className="oc-lead-v2">
                {effectiveStatus === "confirmed"
                  ? "Your payment has been verified and your order is safely confirmed for roasting."
                  : effectiveStatus === "refunded"
                    ? "Your refund has been processed back to your original payment method."
                    : effectiveStatus === "refund_required"
                      ? liveOrder?.refundReason ||
                        "We received your payment, but stock ran out before confirmation. Our team has queued a full refund."
                      : effectiveStatus === "failed"
                        ? livePayment?.failureReason ||
                          "No order was confirmed and no stock was deducted. You can retry safely from checkout."
                        : "Do not pay again — your payment is safe while we verify it with Razorpay and confirm your order automatically."}
              </p>
            </div>

            {displayAmount > 0 && (
              <div className="oc-hero-total">
                <span className="oc-hero-total-label">
                  {effectiveStatus === "refunded" ? "Amount refunded" : "Amount paid"}
                </span>
                <span className="oc-hero-total-value tabular-nums">
                  {formatPrice(liveOrder?.refundAmount || displayAmount)}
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
              {/* Do Not Pay Again Notice */}
              {(effectiveStatus === "confirming" || effectiveStatus === "refund_required") && (
                <div className="oc-pay-banner is-pending mb-5" role="status">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <ShieldCheck size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0">
                      <strong className="block">Do not pay again</strong>
                      <p className="mb-0 text-sm">
                        {effectiveStatus === "refund_required"
                          ? "Your payment is safely recorded and queued for refund. Do not place a second payment for the same order."
                          : "Your transaction is being verified automatically with Razorpay. Even if you close this page, our background recovery system will confirm your order once settled."}
                      </p>
                      {lastCheckedAt && (
                        <span className="block mt-1 text-xs tabular-nums opacity-75">
                          Last checked: {formatDateTime(lastCheckedAt)}
                        </span>
                      )}
                    </div>
                  </div>
                  {effectiveStatus === "confirming" && livePayment?.status === "Pending" && (
                    <button
                      type="button"
                      className="btn-pill btn-pill-outline shrink-0"
                      disabled={checking}
                      onClick={() => void checkGatewayNow(true)}
                    >
                      <RefreshCw size={14} className={checking ? "animate-spin" : ""} aria-hidden="true" />
                      <span>Check Now</span>
                    </button>
                  )}
                </div>
              )}

              {recoveryError && (
                <div className="oc-pay-banner is-failed mb-5" role="alert">
                  <AlertTriangle size={18} className="shrink-0" aria-hidden="true" />
                  <p className="mb-0 text-sm">{recoveryError}</p>
                </div>
              )}

              {/* Transaction Reference Card */}
              <div className="ck-card">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div className="oc-info-head mb-0">
                    <Package size={18} className="oc-info-icon" aria-hidden="true" />
                    <h2 className="ck-card-heading mb-0">Payment &amp; recovery reference</h2>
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
                    <dt>Order ID</dt>
                    <dd className="tabular-nums">
                      {liveOrder?.orderNumber || activeOrderId || "Generating…"}
                    </dd>
                  </div>
                  <div className="oc-pay-tx-item">
                    <dt>Razorpay Payment ID</dt>
                    <dd className="tabular-nums">{displayPaymentId || "Awaiting gateway ID"}</dd>
                  </div>
                  {displayRzpOrderId && (
                    <div className="oc-pay-tx-item">
                      <dt>Razorpay Order ID</dt>
                      <dd className="tabular-nums">{displayRzpOrderId}</dd>
                    </div>
                  )}
                  {livePayment?.transactionRef && (
                    <div className="oc-pay-tx-item">
                      <dt>Bank / Transaction Ref</dt>
                      <dd className="tabular-nums">{livePayment.transactionRef}</dd>
                    </div>
                  )}
                  {liveOrder?.refundId && (
                    <div className="oc-pay-tx-item">
                      <dt>Refund ID</dt>
                      <dd className="tabular-nums">{liveOrder.refundId}</dd>
                    </div>
                  )}
                  <div className="oc-pay-tx-item">
                    <dt>Current Status</dt>
                    <dd className="font-bold">
                      {effectiveStatus === "confirmed"
                        ? "Confirmed"
                        : effectiveStatus === "refunded"
                          ? "Refunded"
                          : effectiveStatus === "refund_required"
                            ? "Refund Required"
                            : effectiveStatus === "failed"
                              ? "Failed"
                              : "Verifying Payment"}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Order Items */}
              {displayItems.length > 0 && (
                <div className="ck-card">
                  <h2 className="ck-card-heading mb-4">Order details</h2>
                  <ul className="ck-items-v2 mb-0">
                    {displayItems.map((item) => (
                      <li className="ck-item-v2" key={item.id}>
                        <div className="ck-thumb-v2" style={{ background: item.bg }}>
                          <ResilientImage
                            src={item.image}
                            fallbackSrc={item.fallbackImage}
                            alt={item.name}
                            width={76}
                            height={76}
                            loading="lazy"
                          />
                          <span className="ck-qty-v2 tabular-nums">{item.qty}</span>
                        </div>
                        <div className="ck-item-info-v2">
                          <span className="ck-item-name-v2">{item.name}</span>
                          <span className="ck-item-unit-v2 tabular-nums">
                            Qty {item.qty} × {formatPrice(item.price)}
                          </span>
                        </div>
                        <span className="ck-item-total-v2 tabular-nums">
                          {formatPrice(item.price * item.qty)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Delivery Address if available */}
              {liveOrder?.address && (
                <div className="ck-card">
                  <div className="oc-info-head">
                    <MapPin size={17} className="oc-info-icon" aria-hidden="true" />
                    <h2 className="ck-card-heading mb-0">Delivery address</h2>
                  </div>
                  <address className="oc-address-v2">
                    <span>
                      {liveOrder.address.firstName} {liveOrder.address.lastName}
                    </span>
                    <span>{liveOrder.address.address}</span>
                    {liveOrder.address.apartment && <span>{liveOrder.address.apartment}</span>}
                    <span>
                      {liveOrder.address.city}, {liveOrder.address.state} {liveOrder.address.postal}
                    </span>
                  </address>
                </div>
              )}
            </div>

            {/* Sidebar Support & Navigation */}
            <div className="ck-summary-col">
              <aside className="ck-summary-v2">
                <h2 className="ck-summary-title mb-3">Need help?</h2>
                <p className="text-sm opacity-80 mb-4">
                  Share your reference ID with our roastery support team if your order hasn&apos;t
                  updated within 10 minutes.
                </p>
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                    `Payment Verification Help — ${displayRef || "DAYMARK"}`
                  )}`}
                  className="flex items-center gap-2 text-sm font-semibold mb-5 hover:underline"
                >
                  <Mail size={16} aria-hidden="true" />
                  <span>{SUPPORT_EMAIL}</span>
                </a>

                <div className="flex flex-col gap-3">
                  {effectiveStatus === "confirmed" && liveOrder && (
                    <button
                      type="button"
                      className="btn-pill btn-pill-dark w-full"
                      onClick={() =>
                        navigate(
                          `/order-confirmation?order=${encodeURIComponent(liveOrder.id)}${
                            activeAttemptId ? `&attempt=${encodeURIComponent(activeAttemptId)}` : ""
                          }`
                        )
                      }
                    >
                      <span>View Order Receipt</span>
                      <ArrowRightIcon />
                    </button>
                  )}
                  {effectiveStatus === "failed" && (
                    <button
                      type="button"
                      className="btn-pill btn-pill-dark w-full"
                      onClick={() => navigate("/checkout")}
                    >
                      <span>Return to Checkout</span>
                      <ArrowRightIcon />
                    </button>
                  )}
                  <a
                    href="/account"
                    className={`btn-pill ${
                      effectiveStatus === "confirmed" || effectiveStatus === "failed"
                        ? "btn-pill-outline"
                        : "btn-pill-dark"
                    } w-full`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/account");
                    }}
                  >
                    <span>View My Orders</span>
                    <ArrowRightIcon />
                  </a>
                  <a
                    href="/shop"
                    className="btn-pill btn-pill-outline w-full"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/shop");
                    }}
                  >
                    Continue Shopping
                  </a>
                </div>
              </aside>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
