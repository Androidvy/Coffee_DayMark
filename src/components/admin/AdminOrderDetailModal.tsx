import { useEffect, useState } from "react";
import { Check, Coffee, Mail, MapPin, PackageCheck, Phone, Truck, X } from "lucide-react";
import type { DeliveryStatus, PaymentStatus } from "../../../shared/shippingTypes";
import { formatPrice } from "../../data/products";
import type { AdminOrderRecord, CatalogProduct } from "../../services/firebaseStore";
import { ResilientImage } from "../ResilientImage";

const DELIVERY_STATUSES: DeliveryStatus[] = [
  "Order Placed",
  "Roasted & Packed",
  "Dispatched",
  "Out for Delivery",
  "Delivered",
];

const PAYMENT_STATUSES: PaymentStatus[] = [
  "Pending Payment",
  "Paid",
  "COD Due",
  "Payment Failed",
];

function formatDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso || "—";
  return dt.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AdminOrderDetailModal({
  order,
  products = [],
  onClose,
  onUpdateOrder,
}: {
  order: AdminOrderRecord;
  products?: CatalogProduct[];
  onClose: () => void;
  onUpdateOrder: (
    order: AdminOrderRecord,
    nextStatus: DeliveryStatus,
    trackingNumber: string,
    nextPaymentStatus?: PaymentStatus
  ) => Promise<void>;
}) {
  const [status, setStatus] = useState<DeliveryStatus>(order.deliveryStatus);
  const [tracking, setTracking] = useState<string>(order.trackingNumber || "");
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>(
    order.paymentStatus || (order.paymentMethod === "cod" ? "COD Due" : "Pending Payment")
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setStatus(order.deliveryStatus);
    setTracking(order.trackingNumber || "");
    setPaymentStatus(
      order.paymentStatus || (order.paymentMethod === "cod" ? "COD Due" : "Pending Payment")
    );
  }, [order]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onUpdateOrder(order, status, tracking.trim(), paymentStatus);
    } finally {
      setSaving(false);
    }
  };

  const activeStepIdx = Math.max(0, DELIVERY_STATUSES.indexOf(status));

  return (
    <div
      className="admin-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="adminOrderModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="admin-modal-card">
        <div className="admin-modal-head">
          <div>
            <p className="admin-modal-kicker">Order Summary</p>
            <h2 id="adminOrderModalTitle" className="admin-modal-title">
              {order.orderNumber}
            </h2>
            <p className="admin-panel-sub mb-0">
              Placed {formatDateTime(order.createdAt)} &middot;{" "}
              {order.paymentOption === "upi"
                ? "UPI"
                : order.paymentOption === "card"
                  ? "Card"
                  : order.paymentMethod === "cod"
                    ? "Cash on Delivery"
                    : "Prepaid"}
              {order.paymentStatus ? ` · ${order.paymentStatus}` : ""}
              {order.razorpayMode === "test" ? " (Test)" : ""}
            </p>
            {order.razorpayPaymentId && (
              <p className="admin-panel-sub mb-0 tabular-nums text-xs">
                Razorpay ID: <strong>{order.razorpayPaymentId}</strong>
                {order.razorpayOrderId ? ` · ${order.razorpayOrderId}` : ""}
              </p>
            )}
          </div>
          <button
            type="button"
            className="acct-icon-close"
            aria-label="Close order details"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>

        <div className="admin-modal-body">
          {/* Fulfillment Progress */}
          <div className="admin-modal-section">
            <h3 className="admin-modal-section-title">Fulfillment Progress</h3>
            <div className="admin-order-steps" aria-label="Order fulfillment stages">
              {DELIVERY_STATUSES.map((step, idx) => {
                const done = idx < activeStepIdx;
                const current = idx === activeStepIdx;
                return (
                  <div
                    key={step}
                    className={`admin-order-step${done ? " is-done" : ""}${current ? " is-current" : ""}`}
                  >
                    <span className="admin-order-step-dot" aria-hidden="true">
                      {done ? <Check size={12} strokeWidth={2.8} /> : idx + 1}
                    </span>
                    <span className="admin-order-step-label">{step}</span>
                  </div>
                );
              })}
            </div>

            <div className="admin-modal-update-grid">
              <div>
                <label className="ck-label" htmlFor="modalOrderStatus">
                  Update status
                </label>
                <select
                  id="modalOrderStatus"
                  className="ck-input"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as DeliveryStatus)}
                >
                  {DELIVERY_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="ck-label" htmlFor="modalOrderTracking">
                  AWB / Tracking ID
                </label>
                <input
                  id="modalOrderTracking"
                  type="text"
                  className="ck-input"
                  placeholder="Enter courier tracking number"
                  value={tracking}
                  onChange={(e) => setTracking(e.target.value)}
                />
              </div>
              <div>
                <label className="ck-label" htmlFor="modalOrderPaymentStatus">
                  Payment status
                </label>
                <select
                  id="modalOrderPaymentStatus"
                  className="ck-input"
                  value={paymentStatus}
                  onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus)}
                >
                  {PAYMENT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="acct-btn acct-btn-primary admin-modal-save-btn"
                disabled={saving}
                onClick={() => void handleSave()}
              >
                <PackageCheck size={16} aria-hidden="true" />
                <span>{saving ? "Saving…" : "Save changes"}</span>
              </button>
            </div>
          </div>

          {/* Customer & Shipping Info */}
          <div className="admin-modal-two-col">
            <div className="admin-modal-info-box">
              <h3 className="admin-modal-section-title">Customer</h3>
              <p className="font-semibold text-[#26231B] mb-1">
                {order.address.firstName} {order.address.lastName}
              </p>
              <p className="admin-info-line">
                <Mail size={14} aria-hidden="true" />
                <span>{order.email}</span>
              </p>
              {order.phone && (
                <p className="admin-info-line">
                  <Phone size={14} aria-hidden="true" />
                  <span>{order.phone}</span>
                </p>
              )}
            </div>

            <div className="admin-modal-info-box">
              <h3 className="admin-modal-section-title">Delivery Address</h3>
              <p className="admin-info-line items-start">
                <MapPin size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  {order.address.address}
                  {order.address.apartment ? `, ${order.address.apartment}` : ""}
                  <br />
                  {order.address.city}, {order.address.state} – {order.address.postal}
                </span>
              </p>
              <p className="admin-info-line mt-1.5">
                <Truck size={14} aria-hidden="true" />
                <span>
                  {order.courierName || "Standard dispatch"} &middot; {order.zoneLabel}
                </span>
              </p>
            </div>
          </div>

          {/* Ordered Items */}
          <div className="admin-modal-section">
            <h3 className="admin-modal-section-title">Items ({order.items.length})</h3>
            <div className="admin-modal-items">
              {order.items.map((item, idx) => {
                const matchedProd = products.find((p) => p.id === item.id);
                const imgSrc = matchedProd?.image || "";
                const fallbackSrc = matchedProd?.fallbackImage || "/images/first-light.svg";
                return (
                  <div className="admin-modal-item-row" key={`${item.id}-${idx}`}>
                    <div className="acct-item-thumb">
                      {imgSrc ? (
                        <ResilientImage
                          src={imgSrc}
                          fallbackSrc={fallbackSrc}
                          alt={item.name}
                          loading="lazy"
                        />
                      ) : (
                        <Coffee size={20} aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[#26231B] mb-0 truncate">{item.name}</p>
                      <p className="text-xs text-[#6B6558] mb-0 tabular-nums">
                        Qty {item.qty} &times; {formatPrice(item.unitPrice)}
                      </p>
                    </div>
                    <span className="font-bold text-[#26231B] tabular-nums">
                      {formatPrice(item.qty * item.unitPrice)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Totals */}
          <div className="admin-modal-totals">
            <div>
              <span>Subtotal</span>
              <span className="tabular-nums">{formatPrice(order.productSubtotal)}</span>
            </div>
            {order.discountAmount > 0 && (
              <div>
                <span>Discount{order.discountCode ? ` (${order.discountCode})` : ""}</span>
                <span className="tabular-nums">−{formatPrice(order.discountAmount)}</span>
              </div>
            )}
            <div>
              <span>Shipping</span>
              <span className="tabular-nums">
                {order.rateSource === "free_shipping" ? "FREE" : formatPrice(order.shippingCharge)}
              </span>
            </div>
            {order.codFee > 0 && (
              <div>
                <span>COD Fee</span>
                <span className="tabular-nums">{formatPrice(order.codFee)}</span>
              </div>
            )}
            <div className="is-grand">
              <span>Total</span>
              <span className="tabular-nums">{formatPrice(order.finalTotal)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
