import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Coffee,
  Mail,
  MapPin,
  PackageCheck,
  Phone,
  RotateCcw,
  ShieldCheck,
  Truck,
  X,
} from "lucide-react";
import type { DeliveryStatus, PaymentStatus } from "../../../shared/shippingTypes";
import { formatPrice } from "../../data/products";
import type { AdminOrderRecord, CatalogProduct } from "../../services/firebaseStore";
import { ResilientImage } from "../ResilientImage";
import {
  getOrderLifecycleInfo,
} from "../../utils/orderStatus";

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
  "Refund Required",
  "Refunded",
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
  onOpenRefund,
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
  onOpenRefund?: (order: AdminOrderRecord) => void;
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
  const lifecycle = getOrderLifecycleInfo(order);
  const canIssueRefund =
    Boolean(onOpenRefund) &&
    order.paymentMethod === "prepaid" &&
    Boolean(order.razorpayPaymentId) &&
    order.orderStatus !== "refunded" &&
    (order.paymentStatus === "Paid" || order.paymentStatus === "Refund Required");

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
              {lifecycle.isConfirmed ? "Placed " : "Attempted "}
              {formatDateTime(order.createdAt)} &middot;{" "}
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
          {/* Payment / Recovery / Duplicate / Refund Notices */}
          {(lifecycle.kind === "failed" ||
            lifecycle.kind === "cancelled" ||
            lifecycle.kind === "expired" ||
            lifecycle.kind === "awaiting_payment" ||
            order.recoveredFromPayment ||
            (order.duplicatePaymentIds && order.duplicatePaymentIds.length > 0) ||
            order.orderStatus === "refund_required" ||
            order.orderStatus === "refunded" ||
            order.refundId) && (
            <div className="space-y-2">
              {(lifecycle.kind === "failed" || lifecycle.kind === "cancelled") && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-900 flex items-start gap-2">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <strong>{lifecycle.adminLabel} — Not Placed.</strong>{" "}
                    {lifecycle.adminNote}
                  </div>
                </div>
              )}

              {(lifecycle.kind === "awaiting_payment" || lifecycle.kind === "expired") && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 flex items-start gap-2">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <strong>
                      {lifecycle.kind === "expired"
                        ? "Payment Window Expired."
                        : "Awaiting Payment Confirmation."}
                    </strong>{" "}
                    Stock has{" "}
                    {order.stockDeducted ? "already been deducted" : "not been deducted yet"}.
                    Excluded from revenue until verified by Razorpay.
                  </div>
                </div>
              )}

              {order.recoveredFromPayment && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900 flex items-start gap-2">
                  <ShieldCheck size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <strong>Recovered Order.</strong>{" "}
                    {order.recoveryReason || "Confirmed from verified Razorpay payment."}
                    {order.recoveredAt ? ` (${formatDateTime(order.recoveredAt)})` : ""}
                  </div>
                </div>
              )}

              {order.duplicatePaymentIds && order.duplicatePaymentIds.length > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950 flex items-start gap-2">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="tabular-nums">
                    <strong>Duplicate payment(s) detected:</strong>{" "}
                    {order.duplicatePaymentIds.join(", ")}. Review under Payments → Recovery &amp; Refunds to refund extra captures.
                  </div>
                </div>
              )}

              {(order.orderStatus === "refund_required" ||
                order.orderStatus === "refunded" ||
                order.refundId) && (
                <div className="rounded-lg border border-[#E5DEC9] bg-[#FAF8F2] px-3.5 py-2.5 text-sm text-[#26231B] flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <strong>
                      {order.orderStatus === "refunded" ? "Refund Processed" : "Refund Required"}
                    </strong>
                    {order.refundId && (
                      <span className="ml-2 text-xs tabular-nums text-[#6B6558]">
                        ({order.refundId})
                      </span>
                    )}
                    {typeof order.refundAmount === "number" && order.refundAmount > 0 && (
                      <span className="ml-2 text-xs tabular-nums font-semibold">
                        {formatPrice(order.refundAmount)}
                      </span>
                    )}
                    {order.refundReason && (
                      <p className="mb-0 mt-0.5 text-xs text-[#6B6558]">{order.refundReason}</p>
                    )}
                  </div>
                  {canIssueRefund && onOpenRefund && (
                    <button
                      type="button"
                      className="acct-btn acct-btn-dark admin-pay-inline-btn"
                      onClick={() => onOpenRefund(order)}
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>Issue Refund</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Fulfillment Progress — hidden for failed, cancelled, unpaid, or refunded orders */}
          <div className="admin-modal-section">
            <h3 className="admin-modal-section-title">
              {lifecycle.isConfirmed ? "Fulfillment Progress" : "Order & Payment Status"}
            </h3>
            {lifecycle.isConfirmed ? (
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
            ) : (
              <div className="mb-3 rounded-lg border border-black/10 bg-[#FAF8F2] px-3.5 py-2.5 text-sm">
                <span className={`admin-status-text ${lifecycle.adminBadgeClass}`}>
                  {lifecycle.adminLabel}
                </span>
                <p className="mb-0 mt-1 text-xs text-[#6B6558]">
                  Fulfillment steps are disabled until payment is verified and confirmed.
                </p>
              </div>
            )}

            <div className="admin-modal-update-grid">
              <div>
                <label className="ck-label" htmlFor="modalOrderStatus">
                  {lifecycle.isConfirmed ? "Update status" : "Order status"}
                </label>
                {lifecycle.isConfirmed ? (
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
                ) : (
                  <input
                    id="modalOrderStatus"
                    type="text"
                    className="ck-input opacity-75"
                    value={lifecycle.adminLabel}
                    readOnly
                    disabled
                  />
                )}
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
            {canIssueRefund &&
              onOpenRefund &&
              order.orderStatus !== "refund_required" && (
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    className="acct-btn acct-btn-outline admin-pay-inline-btn"
                    onClick={() => onOpenRefund(order)}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    <span>Issue Razorpay Refund</span>
                  </button>
                </div>
              )}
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
