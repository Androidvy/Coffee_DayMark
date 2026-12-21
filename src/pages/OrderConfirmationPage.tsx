import { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  CreditCard,
  Flame,
  MapPin,
  Navigation,
  Package,
  Receipt,
  Truck,
} from "lucide-react";
import type { DeliveryStatus } from "../../shared/shippingTypes";
import { formatPrice, formatWeightGrams } from "../data/products";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { subscribeCustomerOrderById, type AdminOrderRecord } from "../services/firebaseStore";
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

export function OrderConfirmationPage() {
  const { lastOrder, navigate, productMap, siteContent } = useCart();
  const [liveOrder, setLiveOrder] = useState<AdminOrderRecord | null>(null);

  // Subscribe to live Firestore updates for this order so status & AWB update automatically
  useEffect(() => {
    const orderId = lastOrder?.id;
    if (!orderId) {
      setLiveOrder(null);
      return;
    }
    const unsub = subscribeCustomerOrderById(
      orderId,
      (remote) => {
        if (remote) setLiveOrder(remote);
      },
      () => undefined
    );
    return () => unsub();
  }, [lastOrder?.id]);

  const order = liveOrder || lastOrder;

  const items =
    order && Array.isArray(order.items)
      ? order.items.map((item) => {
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
        })
      : [];

  const hasOrder = Boolean(order && items.length > 0);
  useRevealObserver(`order-${hasOrder}`);

  const subtotal =
    order?.productSubtotal ?? items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const discountAmount = order?.discountAmount ?? 0;
  const shippingCharge = order?.shippingCharge ?? 0;
  const codFee = order?.codFee ?? 0;
  const finalTotal =
    order?.finalTotal ?? Math.max(0, subtotal - discountAmount + shippingCharge + codFee);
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
  const paymentMethodLabel =
    order?.paymentOption === "upi"
      ? "UPI"
      : order?.paymentOption === "card"
        ? "Credit / Debit Card"
        : order?.paymentMethod === "cod"
          ? "Cash on Delivery (COD)"
          : "Prepaid";

  return (
    <main id="orderPage" className="ck-page-v2">
      <section className="oc-hero-v2">
        <div className="ck-container">
          <ol className="ck-stepper oc-stepper-compact" aria-label="Checkout progress">
            {CHECKOUT_STEPS.map((label) => (
              <li key={label} className="ck-step is-done">
                <div className="ck-step-btn is-static">
                  <span className="ck-step-dot">
                    <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                  </span>
                  <span className="ck-step-label">{label}</span>
                </div>
              </li>
            ))}
          </ol>

          <div className="oc-hero-content">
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
            <div className="oc-hero-text">
              <p className="oc-hero-kicker">
                <span>Order confirmed</span>
                {hasOrder && (
                  <>
                    <span className="oc-hero-kicker-sep" aria-hidden="true">
                      ·
                    </span>
                    <span>{order?.deliveryStatus || "Order Placed"}</span>
                  </>
                )}
              </p>
              <h1 className="oc-title-v2">
                Thank you for your order{addr?.firstName ? `, ${addr.firstName}` : ""}.
              </h1>
              <p className="oc-lead-v2">
                {order?.orderNumber ? (
                  <>
                    Order <strong className="tabular-nums">{order.orderNumber}</strong>
                    {order.email ? ` · Confirmation saved for ${order.email}` : ""}
                  </>
                ) : (
                  "Your recent order details appear below."
                )}
              </p>
            </div>
            {hasOrder && (
              <div className="oc-hero-total" aria-label="Order total">
                <span className="oc-hero-total-label">
                  {order?.paymentStatus === "Paid" ? "Total paid" : "Order total"}
                </span>
                <span className="oc-hero-total-value tabular-nums">{formatPrice(finalTotal)}</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {!hasOrder ? (
        <section className="ck-wrap-v2">
          <div className="ck-container">
            <div className="ck-card ck-empty-card">
              <Package size={36} strokeWidth={1.6} aria-hidden="true" style={{ color: "var(--dm-green)" }} />
              <h2 className="bag-empty-title mt-3">No recent order found</h2>
              <p className="bag-empty-text">
                Once you place an order, its receipt and live tracking appear here.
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
                  <span>View my orders</span>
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
                  Shop all coffee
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
                {/* Live Tracking Timeline */}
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
                      <span>{order?.deliveryStatus || "Order Placed"}</span>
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
                        Tracking number: <strong className="tabular-nums">{liveOrder.trackingNumber}</strong>
                      </span>
                    </div>
                  )}
                </div>

                {/* Items Ordered */}
                <div className="ck-card">
                  <h2 className="ck-card-heading mb-4">Items ordered ({count})</h2>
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
                              {item.qty} × {formatPrice(item.price)}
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

                {/* Delivery & Payment Info */}
                <div className="oc-info-grid">
                  <div className="ck-card">
                    <div className="oc-info-head">
                      <MapPin size={17} className="oc-info-icon" aria-hidden="true" />
                      <h2 className="ck-card-heading mb-0">Delivery address</h2>
                    </div>
                    <address className="oc-address-v2">
                      {addressLines.map((line, i) => (
                        <span key={i}>{line}</span>
                      ))}
                      {order?.phone && <span className="tabular-nums">+91 {order.phone}</span>}
                    </address>
                    {order && (
                      <p className="ck-choice-desc mt-3 mb-0">
                        Estimated delivery: <strong>{order.estimatedDeliveryLabel}</strong>
                        <br />
                        Courier: {order.courierName} ({order.zoneLabel})
                      </p>
                    )}
                  </div>

                  <div className="ck-card">
                    <div className="oc-info-head">
                      <CreditCard size={17} className="oc-info-icon" aria-hidden="true" />
                      <h2 className="ck-card-heading mb-0">Payment details</h2>
                    </div>
                    <p className="font-bold mb-1" style={{ color: "var(--dm-ink)" }}>
                      {paymentMethodLabel}
                    </p>
                    <p className="ck-choice-desc mb-2">
                      Status:{" "}
                      <strong>
                        {order?.paymentStatus ||
                          (order?.paymentMethod === "cod" ? "COD Due" : "Pending Payment")}
                      </strong>
                      {order?.razorpayMode === "test" ? " · Test Mode" : ""}
                    </p>
                    {order?.razorpayPaymentId && (
                      <div className="ck-alert-v2 is-success mt-2 mb-2">
                        <CheckCircle2 size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span className="tabular-nums text-xs">
                          <strong>Verified by Razorpay</strong>
                          <br />
                          Payment ID: {order.razorpayPaymentId}
                          {order.razorpayOrderId ? (
                            <>
                              <br />
                              Order ID: {order.razorpayOrderId}
                            </>
                          ) : null}
                        </span>
                      </div>
                    )}
                    {order?.weightBreakdown && (
                      <p className="ck-choice-desc mb-0 tabular-nums">
                        Chargeable weight: {formatWeightGrams(order.weightBreakdown.chargeableWeightGrams)}
                      </p>
                    )}
                  </div>
                </div>

                <aside className="roast-note roast-note-inline" aria-label="Roasting schedule">
                  <span className="roast-label">Roasted to order</span>
                  <span className="roast-text">{siteContent.roastScheduleNote}</span>
                </aside>
              </div>

              {/* Sticky Order Total Card */}
              <div className="ck-summary-col">
                <aside className="ck-summary-v2" aria-label="Order total">
                  <div className="ck-summary-head-v2">
                    <h2 className="ck-summary-title">Order summary</h2>
                    <span className="ck-summary-count tabular-nums">{order?.orderNumber}</span>
                  </div>

                  <div className="ck-totals-v2 mt-0 pt-0 border-t-0">
                    <div className="ck-total-row">
                      <span>Subtotal</span>
                      <span className="tabular-nums">{formatPrice(subtotal)}</span>
                    </div>
                    <div className="ck-total-row">
                      <span>Discount{order?.discountCode ? ` (${order.discountCode})` : ""}</span>
                      <span className={`tabular-nums${discountAmount > 0 ? " is-discount" : ""}`}>
                        {discountAmount > 0 ? `−${formatPrice(discountAmount)}` : formatPrice(0)}
                      </span>
                    </div>
                    <div className="ck-total-row">
                      <span>Shipping</span>
                      <span className="tabular-nums">
                        {order?.rateSource === "free_shipping" ? "Free" : formatPrice(shippingCharge)}
                      </span>
                    </div>
                    {codFee > 0 && (
                      <div className="ck-total-row">
                        <span>Cash on Delivery fee</span>
                        <span className="tabular-nums">{formatPrice(codFee)}</span>
                      </div>
                    )}
                    <div className="ck-total-row is-grand">
                      <span>Total</span>
                      <span className="tabular-nums">{formatPrice(finalTotal)}</span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-3 mt-5">
                    <a
                      href="/account"
                      className="btn-pill btn-pill-dark w-full"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate("/account");
                      }}
                    >
                      <span>Track in My Account</span>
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
                      Continue shopping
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
