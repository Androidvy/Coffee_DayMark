import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatIstDateTime, NOT_AVAILABLE } from "../utils/dateTime";
import {
  AlertTriangle,
  Banknote,
  Check,
  CheckCircle2,
  Clock3,
  CreditCard,
  Flame,
  Loader2,
  MailCheck,
  MapPin,
  Navigation,
  Package,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Truck,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  formatPaymentMethodDisplay,
  type PaymentMethodLabel,
  type PaymentRecord,
} from "../../shared/paymentTypes";
import type { DeliveryStatus } from "../../shared/shippingTypes";
import { formatPrice, formatWeightGrams } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import {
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
  type LastPaymentSession,
} from "../services/paymentStore";
import { submitOrderApi } from "../services/shippingApi";
import { ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";

const CHECKOUT_STEPS = ["Bag", "Delivery", "Payment", "Confirmation"] as const;
const TRACKING_STAGES: Array<{
  status: DeliveryStatus;
  subtitle: string;
  Icon: typeof Receipt;
}> = [
  { status: "Order Placed", subtitle: "Order received", Icon: Receipt },
  { status: "Roasted & Packed", subtitle: "Small-batch roast", Icon: Flame },
  { status: "Dispatched", subtitle: "With courier", Icon: Truck },
  { status: "Out for Delivery", subtitle: "Arriving soon", Icon: Navigation },
  { status: "Delivered", subtitle: "Completed", Icon: CheckCircle2 },
];

const AUTO_VERIFY_DELAYS_MS = [3000, 7000, 15000, 25000];

function formatDateTime(iso?: string): string {
  if (!iso) return NOT_AVAILABLE;
  return formatIstDateTime(iso);
}

function getMethodIcon(method?: PaymentMethodLabel) {
  switch (method) {
    case "UPI":
      return <Smartphone size={16} aria-hidden="true" />;
    case "Card":
    case "EMI":
      return <CreditCard size={16} aria-hidden="true" />;
    case "Wallet":
      return <Wallet size={16} aria-hidden="true" />;
    case "COD":
      return <Banknote size={16} aria-hidden="true" />;
    default:
      return <Receipt size={16} aria-hidden="true" />;
  }
}

export function OrderConfirmationPage() {
  const { lastOrder, navigate, productMap, products, siteContent, showToast, completeOrder } =
    useCart();
  const { user } = useAuth();

  const urlParams = useMemo(() => {
    if (typeof window === "undefined") return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);

  const sessionFallback: LastPaymentSession | null = useMemo(
    () => loadLastPaymentSession(),
    []
  );

  const recoveryDraft = useMemo(
    () => (user?.uid ? loadPendingPaymentRecovery(user.uid) : null),
    [user?.uid]
  );

  const activeAttemptId =
    urlParams.get("attempt") || sessionFallback?.attemptId || recoveryDraft?.attemptId || "";
  const activeOrderId =
    urlParams.get("order") || sessionFallback?.orderId || lastOrder?.id || "";

  const [liveOrder, setLiveOrder] = useState<AdminOrderRecord | null>(null);
  const [livePayment, setLivePayment] = useState<PaymentRecord | null>(null);
  const [loadingPayment, setLoadingPayment] = useState<boolean>(Boolean(activeAttemptId));
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [recoveringOrder, setRecoveringOrder] = useState(false);
  const [autoCheckCount, setAutoCheckCount] = useState(0);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const autoVerifyTimerRef = useRef<number | null>(null);
  const autoRecoverOrderRef = useRef<string | null>(null);

  // Subscribe to live Firestore updates for the order
  useEffect(() => {
    if (!activeOrderId) {
      setLiveOrder(null);
      return;
    }
    const unsub = subscribeCustomerOrderById(
      activeOrderId,
      (remote) => {
        if (remote) setLiveOrder(remote);
      },
      () => undefined
    );
    return () => unsub();
  }, [activeOrderId]);

  // Subscribe to live Firestore updates for the payment attempt
  useEffect(() => {
    if (!activeAttemptId) {
      setLivePayment(null);
      setLoadingPayment(false);
      return;
    }
    setLoadingPayment(true);
    const unsub = subscribePaymentAttemptById(
      activeAttemptId,
      (remote) => {
        setLivePayment(remote);
        setLoadingPayment(false);
      },
      () => {
        setLoadingPayment(false);
      }
    );
    return () => unsub();
  }, [activeAttemptId]);

  const order = liveOrder || (lastOrder && (!activeOrderId || lastOrder.id === activeOrderId) ? lastOrder : null);
  const isCodOrder = order?.paymentMethod === "cod" || livePayment?.mode === "cod";

  // Determine exact payment view state strictly from verified DB records
  const paymentViewState: "success" | "failed" | "pending" | "cod" | "refund_required" | "refunded" | "empty" = useMemo(() => {
    if (!order && !livePayment) return loadingPayment ? "pending" : "empty";
    if (order?.orderStatus === "refunded" || order?.paymentStatus === "Refunded") {
      return "refunded";
    }
    if (order?.orderStatus === "refund_required" || order?.paymentStatus === "Refund Required") {
      return "refund_required";
    }
    if (livePayment?.status === "Failed" || order?.paymentStatus === "Payment Failed") {
      return "failed";
    }
    if (
      (livePayment?.status === "Success" &&
        livePayment.verified &&
        livePayment.rawGatewayStatus === "captured") ||
      order?.paymentStatus === "Paid"
    ) {
      return "success";
    }
    if (isCodOrder) {
      return "cod";
    }
    return "pending";
  }, [order, livePayment, loadingPayment, isCodOrder]);

  const canVerifyWithGateway = Boolean(
    user &&
      livePayment &&
      livePayment.status === "Pending" &&
      livePayment.mode !== "cod" &&
      (livePayment.paymentId || livePayment.razorpayOrderId)
  );

  const runGatewayStatusCheck = useCallback(
    async (manual = false) => {
      if (!user || !livePayment || checkingStatus || !canVerifyWithGateway) return;
      setCheckingStatus(true);
      try {
        const idToken = await user.getIdToken();
        const updated = await reconcilePendingPaymentForCustomer(idToken, livePayment);
        setLivePayment(updated);
        setLastCheckedAt(new Date().toISOString());
        if (manual) {
          showToast(
            updated.status === "Success"
              ? "Payment verified successfully!"
              : updated.status === "Failed"
                ? "Payment marked as failed by Razorpay."
                : "Payment is still awaiting confirmation from Razorpay."
          );
        }
      } catch (err) {
        if (manual) {
          showToast(err instanceof Error ? err.message : "Could not check payment status right now.");
        }
      } finally {
        setCheckingStatus(false);
      }
    },
    [user, livePayment, checkingStatus, canVerifyWithGateway, showToast]
  );

  // Automatic bounded verification for Pending online payments so Admin doesn't have to check manually
  useEffect(() => {
    if (autoVerifyTimerRef.current) {
      window.clearTimeout(autoVerifyTimerRef.current);
      autoVerifyTimerRef.current = null;
    }
    if (
      paymentViewState !== "pending" ||
      !canVerifyWithGateway ||
      autoCheckCount >= AUTO_VERIFY_DELAYS_MS.length
    ) {
      return;
    }
    const delay = AUTO_VERIFY_DELAYS_MS[autoCheckCount];
    autoVerifyTimerRef.current = window.setTimeout(() => {
      setAutoCheckCount((n) => n + 1);
      void runGatewayStatusCheck(false);
    }, delay);

    return () => {
      if (autoVerifyTimerRef.current) {
        window.clearTimeout(autoVerifyTimerRef.current);
        autoVerifyTimerRef.current = null;
      }
    };
  }, [paymentViewState, canVerifyWithGateway, autoCheckCount, runGatewayStatusCheck]);

  // Automatically create and link the order idempotently if Razorpay verified the payment
  // as Success but the order document wasn't created yet (e.g., timeout or page refresh).
  useEffect(() => {
    if (!user || !livePayment) return;
    if (
      livePayment.status !== "Success" ||
      !livePayment.verified ||
      livePayment.rawGatewayStatus !== "captured"
    ) {
      return;
    }
    if (livePayment.orderId || order || recoveringOrder) return;
    if (products.length === 0) return;

    const payId = livePayment.paymentId;
    if (!payId || autoRecoverOrderRef.current === payId) return;

    const draft = loadPendingPaymentRecovery(user.uid);
    const draftMatches = Boolean(
      draft &&
        (draft.attemptId === livePayment.id ||
          draft.razorpayPaymentId === payId ||
          (livePayment.razorpayOrderId && draft.razorpayOrderId === livePayment.razorpayOrderId))
    );

    autoRecoverOrderRef.current = payId;
    setRecoveringOrder(true);

    void (async () => {
      try {
        const existing = await findExistingOrderByRazorpayPaymentId(user.uid, payId);
        if (existing) {
          await linkPaymentAttemptToOrder(livePayment.id, existing.id, existing.orderNumber).catch(
            () => undefined
          );
          setLiveOrder(existing);
          clearPendingPaymentRecovery(user.uid);
          saveLastPaymentSession({
            attemptId: livePayment.id,
            orderId: existing.id,
            items: draft?.itemSnapshots,
            email: existing.email || draft?.email || livePayment.customerEmail,
          });
          completeOrder(existing, livePayment.id);
          return;
        }

        if (!draftMatches || !draft) return;

        const created = await submitOrderApi({
          uid: user.uid,
          email: draft.email,
          phone: draft.phone,
          address: draft.address,
          items: draft.items,
          discountCode: draft.discountCode,
          paymentMethod: "prepaid",
          paymentOption: draft.paymentOption,
          selectedCourierId: draft.selectedCourierId,
          products,
          razorpayOrderId: livePayment.razorpayOrderId || draft.razorpayOrderId,
          razorpayPaymentId: payId,
          razorpayMode: livePayment.mode === "live" ? "live" : "test",
          idempotencyOrderId: deriveRazorpayOrderDocId(payId),
        });

        await linkPaymentAttemptToOrder(livePayment.id, created.id, created.orderNumber).catch(
          () => undefined
        );
        setLiveOrder(created);
        clearPendingPaymentRecovery(user.uid);
        saveLastPaymentSession({
          attemptId: livePayment.id,
          orderId: created.id,
          items: draft.itemSnapshots,
          email: draft.email,
        });
        showToast("Your order has been recovered and confirmed!");
        completeOrder(created, livePayment.id);
      } catch {
        // Keep autoRecoverOrderRef set so we don't spam writes; user can refresh to retry
      } finally {
        setRecoveringOrder(false);
      }
    })();
  }, [user, livePayment, order, recoveringOrder, products, completeOrder, showToast]);

  const items = useMemo(() => {
    if (order && Array.isArray(order.items) && order.items.length > 0) {
      return order.items.map((item) => {
        const product = productMap.get(item.id);
        const qty = Math.max(1, Math.floor(Number(item.qty)) || 1);
        return {
          id: item.id,
          name: product?.name || item.name,
          price: item.unitPrice ?? product?.price ?? 0,
          bg: product?.bg || "#F9CB55",
          image: product?.image || "/images/first-light.svg",
          fallbackImage: product?.fallbackImage || "/images/first-light.svg",
          qty,
        };
      });
    }
    if (sessionFallback?.items && sessionFallback.items.length > 0 && livePayment) {
      return sessionFallback.items.map((item) => {
        const product = productMap.get(item.id);
        const qty = Math.max(1, Math.floor(Number(item.qty)) || 1);
        return {
          id: item.id,
          name: product?.name || item.name,
          price: item.unitPrice ?? product?.price ?? 0,
          bg: item.bg || product?.bg || "#F9CB55",
          image: item.image || product?.image || "/images/first-light.svg",
          fallbackImage: item.fallbackImage || product?.fallbackImage || "/images/first-light.svg",
          qty,
        };
      });
    }
    return [];
  }, [order, productMap, sessionFallback, livePayment]);

  const hasContent = paymentViewState !== "empty";
  useRevealObserver(`order-${hasContent}-${paymentViewState}`);

  const subtotal =
    order?.productSubtotal ?? items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const discountAmount = order?.discountAmount ?? 0;
  const shippingCharge = order?.shippingCharge ?? 0;
  const codFee = order?.codFee ?? 0;
  const finalTotal =
    order?.finalTotal ??
    livePayment?.amount ??
    Math.max(0, subtotal - discountAmount + shippingCharge + codFee);
  const count = items.reduce((sum, { qty }) => sum + qty, 0);

  const addr = order?.address;
  const addressLines = addr
    ? [
        [addr.firstName, addr.lastName].filter(Boolean).join(" "),
        addr.address,
        addr.apartment,
        [addr.city, addr.state, addr.postal].filter(Boolean).join(", "),
      ].filter((line): line is string => Boolean(line))
    : [];

  const activeStageIdx = Math.max(
    0,
    TRACKING_STAGES.findIndex((s) => s.status === (order?.deliveryStatus || "Order Placed"))
  );

  // Exact payment method from verified payment record — never guessed
  const resolvedMethodBase: PaymentMethodLabel = livePayment?.method
    ? livePayment.method
    : order?.paymentOption === "upi"
      ? "UPI"
      : order?.paymentOption === "card"
        ? "Card"
        : order?.paymentMethod === "cod"
          ? "COD"
          : "Online";

  const paymentMethodDisplay = formatPaymentMethodDisplay({
    method: resolvedMethodBase,
    paymentMethodDetail: livePayment?.paymentMethodDetail,
    methodProvider: livePayment?.methodProvider,
  });

  const displayPaymentId = livePayment?.paymentId || order?.razorpayPaymentId || "";
  const displayRazorpayOrderId = livePayment?.razorpayOrderId || order?.razorpayOrderId || "";
  const displayTransactionRef = livePayment?.transactionRef || "";
  const displayPaymentDate = formatDateTime(
    livePayment?.updatedAt || livePayment?.createdAt || order?.createdAt
  );
  const displayEmail = order?.email || livePayment?.customerEmail || sessionFallback?.email || "";

  const paymentStatusLabel =
    paymentViewState === "success"
      ? "Success"
      : paymentViewState === "refunded"
        ? "Refunded"
        : paymentViewState === "refund_required"
          ? "Refund Required"
          : paymentViewState === "failed"
            ? "Failed"
            : paymentViewState === "cod"
              ? "COD Due"
              : "Pending";

  const isModeTest = livePayment?.mode === "test" || order?.razorpayMode === "test";

  return (
    <main id="orderPage" className="ck-page-v2">
      <section className={`oc-hero-v2${paymentViewState === "failed" ? " is-failed" : paymentViewState === "pending" ? " is-pending" : ""}`}>
        <div className="ck-container">
          <ol className="ck-stepper oc-stepper-compact" aria-label="Checkout progress">
            {CHECKOUT_STEPS.map((label, idx) => (
              <li
                key={label}
                className={`ck-step${
                  paymentViewState === "failed" && idx === 3
                    ? " is-current"
                    : " is-done"
                }`}
              >
                <div className="ck-step-btn is-static">
                  <span className="ck-step-dot">
                    {paymentViewState === "failed" && idx === 3 ? (
                      <XCircle size={13} strokeWidth={2.5} aria-hidden="true" />
                    ) : paymentViewState === "pending" && idx === 3 ? (
                      <Clock3 size={13} strokeWidth={2.5} aria-hidden="true" />
                    ) : (
                      <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                    )}
                  </span>
                  <span className="ck-step-label">{label}</span>
                </div>
              </li>
            ))}
          </ol>

          <div className="oc-hero-content">
            {paymentViewState === "failed" ? (
              <div className="oc-state-badge is-failed" aria-hidden="true">
                <XCircle size={32} strokeWidth={2.2} />
              </div>
            ) : paymentViewState === "pending" ? (
              <div className="oc-state-badge is-pending" aria-hidden="true">
                <Clock3 size={30} strokeWidth={2.2} />
              </div>
            ) : (
              <div className="oc-check-badge" aria-hidden="true">
                <svg className="oc-check-svg" viewBox="0 0 52 52" fill="none">
                  <circle
                    className="oc-check-circle"
                    cx="26"
                    cy="26"
                    r="23"
                    stroke="currentColor"
                    strokeWidth="2.8"
                    strokeLinecap="round"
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
            )}

            <div className="oc-hero-text">
              <p className="oc-hero-kicker">
                <span>
                  {paymentViewState === "failed"
                    ? "Payment not completed"
                    : paymentViewState === "pending"
                      ? "Verifying payment"
                      : "Order Confirmed"}
                </span>
                {order?.orderNumber && (
                  <>
                    <span className="oc-hero-kicker-sep" aria-hidden="true">
                      ·
                    </span>
                    <span className="tabular-nums">{order.orderNumber}</span>
                  </>
                )}
              </p>

              <h1 className="oc-title-v2">
                {paymentViewState === "failed"
                  ? "Payment Failed"
                  : paymentViewState === "refunded"
                    ? "Payment Refunded"
                    : paymentViewState === "refund_required"
                      ? "Refund Required"
                      : paymentViewState === "pending"
                        ? "Payment Received – Confirming Your Order"
                        : paymentViewState === "cod"
                          ? "Order Confirmed!"
                          : "Payment Successful!"}
              </h1>

              <p className="oc-lead-v2">
                {paymentViewState === "failed"
                  ? livePayment?.failureReason ||
                    "Your payment could not be completed. No order was placed—your bag is still saved so you can try again."
                  : paymentViewState === "refunded"
                    ? `Refund ${order?.refundId ? `(${order.refundId}) ` : ""}has been processed back to your original payment method.`
                    : paymentViewState === "refund_required"
                      ? order?.refundReason ||
                        "We received your payment, but an item sold out before confirmation. Please do not pay again — a refund has been queued."
                      : paymentViewState === "pending"
                        ? "Do not pay again — we're confirming your payment status with Razorpay automatically."
                        : paymentViewState === "cod"
                          ? "Your Cash on Delivery order has been confirmed and queued for roasting."
                          : "Your payment has been received successfully."}
              </p>
            </div>

            {hasContent && (
              <div className="oc-hero-total" aria-label="Payment amount">
                <span className="oc-hero-total-label">
                  {paymentViewState === "success"
                    ? "Total paid"
                    : paymentViewState === "failed"
                      ? "Attempted amount"
                      : "Order total"}
                </span>
                <span className="oc-hero-total-value tabular-nums">{formatPrice(finalTotal)}</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {!hasContent ? (
        <section className="ck-wrap-v2">
          <div className="ck-container">
            <div className="ck-card ck-empty-card">
              <Package size={36} strokeWidth={1.6} aria-hidden="true" style={{ color: "var(--dm-green)" }} />
              <h2 className="bag-empty-title mt-3">No recent order found</h2>
              <p className="bag-empty-text">
                Once you place an order, its verified payment receipt and live tracking appear here.
              </p>
              <div className="flex flex-wrap justify-center gap-3">
                <a
                  href="/account"
                  className="btn-pill btn-pill-dark"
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
                  className="btn-pill btn-pill-outline"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/shop");
                  }}
                >
                  Continue Shopping
                </a>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section className="ck-wrap-v2">
          <div className="ck-container">
            <div className="ck-grid-v2">
              <div className="ck-form-col">
                {/* Pending Auto-Verification Banner */}
                {paymentViewState === "pending" && (
                  <div className="oc-pay-banner is-pending mb-5" role="status">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      {checkingStatus ? (
                        <Loader2 size={20} className="admin-spin shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <Clock3 size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <strong className="block">Automatic status check active</strong>
                        <p className="mb-0 text-sm opacity-90">
                          {checkingStatus
                            ? "Checking directly with Razorpay right now…"
                            : autoCheckCount >= AUTO_VERIFY_DELAYS_MS.length
                              ? "Still awaiting final confirmation from your bank or UPI app. Click below to re-check anytime."
                              : "We automatically verify pending payments with Razorpay so your order updates as soon as it settles."}
                        </p>
                        {lastCheckedAt && (
                          <span className="block mt-1 text-xs tabular-nums opacity-75">
                            Last checked: {formatDateTime(lastCheckedAt)}
                          </span>
                        )}
                      </div>
                    </div>
                    {canVerifyWithGateway && (
                      <button
                        type="button"
                        className="btn-pill btn-pill-outline shrink-0"
                        disabled={checkingStatus}
                        onClick={() => void runGatewayStatusCheck(true)}
                      >
                        <RefreshCw size={14} className={checkingStatus ? "animate-spin" : ""} aria-hidden="true" />
                        <span>Check Status Now</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-pill btn-pill-dark shrink-0"
                      onClick={() =>
                        navigate(
                          `/payment-recovery?${activeOrderId ? `order=${encodeURIComponent(activeOrderId)}&` : ""}${
                            activeAttemptId ? `attempt=${encodeURIComponent(activeAttemptId)}` : ""
                          }`
                        )
                      }
                    >
                      <span>Open Recovery Status</span>
                    </button>
                  </div>
                )}

                {/* Failed Payment Banner */}
                {paymentViewState === "failed" && (
                  <div className="oc-pay-banner is-failed mb-5" role="alert">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <AlertTriangle size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0">
                        <strong className="block">Transaction declined or failed</strong>
                        <p className="mb-0 text-sm">
                          {livePayment?.failureReason ||
                            "No payment was confirmed by Razorpay. If any amount was debited, it is normally auto-refunded within 5–7 business days."}
                        </p>
                        {livePayment?.failureCode && (
                          <span className="block mt-1 text-xs tabular-nums opacity-80">
                            Error code: {livePayment.failureCode}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-pill btn-pill-dark shrink-0"
                      onClick={() => navigate("/checkout")}
                    >
                      <span>Try Payment Again</span>
                      <ArrowRightIcon />
                    </button>
                  </div>
                )}

                {/* Transaction & Payment Method Card */}
                <div className="ck-card">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <div className="oc-info-head mb-0">
                      <ShieldCheck size={18} className="oc-info-icon" aria-hidden="true" />
                      <h2 className="ck-card-heading mb-0">Payment &amp; transaction details</h2>
                    </div>
                    <span
                      className={`admin-pay-status ${
                        paymentViewState === "success"
                          ? "is-success"
                          : paymentViewState === "failed"
                            ? "is-failed"
                            : "is-pending"
                      }`}
                    >
                      {paymentViewState === "success" ? (
                        <CheckCircle2 size={14} aria-hidden="true" />
                      ) : paymentViewState === "failed" ? (
                        <XCircle size={14} aria-hidden="true" />
                      ) : (
                        <Clock3 size={14} aria-hidden="true" />
                      )}
                      <span>{paymentStatusLabel}</span>
                    </span>
                  </div>

                  <dl className="oc-pay-tx-grid">
                    <div className="oc-pay-tx-item">
                      <dt>Payment Method</dt>
                      <dd className="flex items-center gap-2 font-bold">
                        {getMethodIcon(resolvedMethodBase)}
                        <span>{paymentMethodDisplay}</span>
                        {isModeTest && (
                          <span className="text-xs font-semibold opacity-70">(Test Mode)</span>
                        )}
                      </dd>
                    </div>
                    <div className="oc-pay-tx-item">
                      <dt>Payment Status</dt>
                      <dd className="font-bold">{paymentStatusLabel}</dd>
                    </div>
                    <div className="oc-pay-tx-item">
                      <dt>Razorpay Payment ID</dt>
                      <dd className="tabular-nums">{displayPaymentId || "Not assigned yet"}</dd>
                    </div>
                    <div className="oc-pay-tx-item">
                      <dt>Transaction ID / Bank Ref</dt>
                      <dd className="tabular-nums">{displayTransactionRef || "—"}</dd>
                    </div>
                    {displayRazorpayOrderId && (
                      <div className="oc-pay-tx-item">
                        <dt>Razorpay Order ID</dt>
                        <dd className="tabular-nums">{displayRazorpayOrderId}</dd>
                      </div>
                    )}
                    <div className="oc-pay-tx-item">
                      <dt>Payment Date &amp; Time (IST)</dt>
                      <dd className="tabular-nums">{displayPaymentDate}</dd>
                    </div>
                    <div className="oc-pay-tx-item">
                      <dt>Payment Initiated (IST)</dt>
                      <dd className="tabular-nums">
                        {formatDateTime(liveOrder?.paymentInitiatedAt || livePayment?.initiatedAt)}
                      </dd>
                    </div>
                    <div className="oc-pay-tx-item">
                      <dt>Order Confirmed (IST)</dt>
                      <dd className="tabular-nums">{formatDateTime(liveOrder?.confirmedAt)}</dd>
                    </div>
                  </dl>

                  {displayEmail && (
                    <div className="oc-email-status-row mt-4">
                      <MailCheck size={16} aria-hidden="true" />
                      <span>
                        Order receipt saved for <strong>{displayEmail}</strong>
                        {paymentViewState === "success" || paymentViewState === "cod"
                          ? " · Viewable anytime under My Orders."
                          : ""}
                      </span>
                    </div>
                  )}
                </div>

                {/* Live Tracking Timeline (shown when an order exists and payment isn't failed) */}
                {order && paymentViewState !== "failed" && (
                  <div className="ck-card">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
                      <div>
                        <h2 className="ck-card-heading mb-0">Order tracking</h2>
                        <p className="ck-card-sub mb-0">
                          Live fulfillment updates from our roastery.
                        </p>
                      </div>
                      <span className="oc-status-inline">
                        <CheckCircle2 size={15} strokeWidth={2.2} aria-hidden="true" />
                        <span>{order.deliveryStatus || "Order Placed"}</span>
                      </span>
                    </div>

                    <div className="oc-track-wrap">
                      <div className="oc-track-rail" aria-hidden="true">
                        <div
                          className="oc-track-rail-fill"
                          style={{
                            transform: `scaleX(${Math.max(0, Math.min(1, activeStageIdx / (TRACKING_STAGES.length - 1)))})`,
                          }}
                        />
                      </div>
                      <ol className="oc-track-list" aria-label="Order fulfillment progress">
                        {TRACKING_STAGES.map(({ status, subtitle, Icon }, idx) => {
                          const completed = idx < activeStageIdx;
                          const current = idx === activeStageIdx;
                          return (
                            <li
                              key={status}
                              className={`oc-track-step${idx <= activeStageIdx ? " is-done" : ""}${current ? " is-current" : ""}`}
                              aria-current={current ? "step" : undefined}
                              style={{ "--step-idx": idx } as React.CSSProperties}
                            >
                              <span className="oc-track-dot" aria-hidden="true">
                                {completed ? (
                                  <Check size={16} strokeWidth={2.6} />
                                ) : (
                                  <Icon size={16} strokeWidth={2.1} />
                                )}
                              </span>
                              <div className="oc-track-copy">
                                <span className="oc-track-label">{status}</span>
                                <span className="oc-track-sub">
                                  {completed ? "Completed" : current ? "Current step" : subtitle}
                                </span>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    </div>

                    {liveOrder?.trackingNumber && (
                      <div className="ck-alert-v2 is-info mt-4">
                        <Truck size={17} className="shrink-0" aria-hidden="true" />
                        <span>
                          Tracking number:{" "}
                          <strong className="tabular-nums">{liveOrder.trackingNumber}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Purchased Products */}
                {items.length > 0 && (
                  <div className="ck-card">
                    <h2 className="ck-card-heading mb-4">
                      {paymentViewState === "failed"
                        ? `Items in attempted payment (${count})`
                        : `Purchased products (${count})`}
                    </h2>
                    <ul className="ck-items-v2 mb-0">
                      {items.map((item) => {
                        const productUrl = `/product?id=${item.id}`;
                        return (
                          <li className="ck-item-v2" key={item.id}>
                            <a
                              className="ck-thumb-v2"
                              href={productUrl}
                              style={{ background: item.bg }}
                              aria-label={`View ${item.name}`}
                              onClick={(e) => {
                                e.preventDefault();
                                navigate(productUrl);
                              }}
                            >
                              <ResilientImage
                                src={item.image}
                                fallbackSrc={item.fallbackImage}
                                alt={item.name}
                                width={76}
                                height={76}
                                loading="lazy"
                              />
                              <span className="ck-qty-v2 tabular-nums">{item.qty}</span>
                            </a>
                            <div className="ck-item-info-v2">
                              <a
                                className="ck-item-name-v2 hover:underline"
                                href={productUrl}
                                onClick={(e) => {
                                  e.preventDefault();
                                  navigate(productUrl);
                                }}
                              >
                                {item.name}
                              </a>
                              <span className="ck-item-unit-v2 tabular-nums">
                                Qty {item.qty} × {formatPrice(item.price)}
                              </span>
                            </div>
                            <span className="ck-item-total-v2 tabular-nums">
                              {formatPrice(item.price * item.qty)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {/* Delivery Address Card (when order exists) */}
                {order && addressLines.length > 0 && (
                  <div className="ck-card">
                    <div className="oc-info-head">
                      <MapPin size={17} className="oc-info-icon" aria-hidden="true" />
                      <h2 className="ck-card-heading mb-0">Delivery address</h2>
                    </div>
                    <address className="oc-address-v2">
                      {addressLines.map((line, i) => (
                        <span key={i}>{line}</span>
                      ))}
                      {order.phone && <span className="tabular-nums">+91 {order.phone}</span>}
                    </address>
                    <p className="ck-choice-desc mt-3 mb-0">
                      Estimated delivery: <strong>{order.estimatedDeliveryLabel}</strong>
                      <br />
                      Courier: {order.courierName} ({order.zoneLabel})
                      {order.weightBreakdown && (
                        <>
                          <br />
                          <span className="tabular-nums">
                            Chargeable weight: {formatWeightGrams(order.weightBreakdown.chargeableWeightGrams)}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                )}

                {paymentViewState !== "failed" && (
                  <aside className="roast-note roast-note-inline" aria-label="Roasting schedule">
                    <span className="roast-label">Roasted to order</span>
                    <span className="roast-text">{siteContent.roastScheduleNote}</span>
                  </aside>
                )}
              </div>

              {/* Sticky Order Summary Card */}
              <div className="ck-summary-col">
                <aside className="ck-summary-v2" aria-label="Order summary">
                  <div className="ck-summary-head-v2">
                    <h2 className="ck-summary-title">
                      {paymentViewState === "failed" ? "Payment summary" : "Order summary"}
                    </h2>
                    {order?.orderNumber && (
                      <span className="ck-summary-count tabular-nums">{order.orderNumber}</span>
                    )}
                  </div>

                  <div className="ck-totals-v2 mt-0 pt-0 border-t-0">
                    <div className="ck-total-row">
                      <span>Subtotal</span>
                      <span className="tabular-nums">{formatPrice(subtotal)}</span>
                    </div>
                    {order && (
                      <>
                        <div className="ck-total-row">
                          <span>Discount{order.discountCode ? ` (${order.discountCode})` : ""}</span>
                          <span className={`tabular-nums${discountAmount > 0 ? " is-discount" : ""}`}>
                            {discountAmount > 0 ? `−${formatPrice(discountAmount)}` : formatPrice(0)}
                          </span>
                        </div>
                        <div className="ck-total-row">
                          <span>Shipping</span>
                          <span className="tabular-nums">
                            {order.rateSource === "free_shipping" ? "Free" : formatPrice(shippingCharge)}
                          </span>
                        </div>
                        {codFee > 0 && (
                          <div className="ck-total-row">
                            <span>Cash on Delivery fee</span>
                            <span className="tabular-nums">{formatPrice(codFee)}</span>
                          </div>
                        )}
                      </>
                    )}
                    <div className="ck-total-row is-grand">
                      <span>
                        {paymentViewState === "success" ? "Total Paid" : "Total Amount"}
                      </span>
                      <span className="tabular-nums">{formatPrice(finalTotal)}</span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-3 mt-5">
                    {paymentViewState === "failed" ? (
                      <button
                        type="button"
                        className="btn-pill btn-pill-dark w-full"
                        onClick={() => navigate("/checkout")}
                      >
                        <span>Try Payment Again</span>
                        <ArrowRightIcon />
                      </button>
                    ) : null}
                    <a
                      href="/account"
                      className={`btn-pill ${paymentViewState === "failed" ? "btn-pill-outline" : "btn-pill-dark"} w-full`}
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
      )}
    </main>
  );
}
