import { useEffect } from "react";
import { ArrowRight, Mail, MapPin, Phone, ShoppingBag, X } from "lucide-react";
import { formatPrice } from "../../data/products";
import type { AdminOrderRecord, CustomerProfile } from "../../services/firebaseStore";

import { formatIstCompact, formatIstDateTime } from "../../utils/dateTime";

function formatShortDate(iso?: string): string {
  return formatIstCompact(iso);
}

export function AdminCustomerDetailModal({
  customer,
  orders,
  onClose,
  onSelectOrder,
}: {
  customer: CustomerProfile;
  orders: AdminOrderRecord[];
  onClose: () => void;
  onSelectOrder: (order: AdminOrderRecord) => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const totalSpend = orders.reduce((sum, o) => sum + (o.finalTotal || 0), 0);
  const initials = (customer.displayName || customer.email || "C")
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      className="admin-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="adminCustomerModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="admin-modal-card">
        <div className="admin-modal-head">
          <div className="flex items-center gap-3 min-w-0">
            <div className="admin-customer-avatar" aria-hidden="true">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="admin-modal-kicker">Customer Profile</p>
              <h2 id="adminCustomerModalTitle" className="admin-modal-title truncate">
                {customer.displayName || "DAYMARK Customer"}
              </h2>
              <p className="admin-panel-sub mb-0">
                Created: {formatIstDateTime(customer.createdAt)}
              </p>
              <p className="admin-panel-sub mb-0">
                Last Login: {formatIstDateTime(customer.lastLoginAt)}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="acct-icon-close"
            aria-label="Close customer profile"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>

        <div className="admin-modal-body">
          <div className="admin-modal-two-col">
            <div className="admin-modal-info-box">
              <h3 className="admin-modal-section-title">Contact Details</h3>
              <p className="admin-info-line">
                <Mail size={14} aria-hidden="true" />
                <span>{customer.email}</span>
              </p>
              <p className="admin-info-line">
                <Phone size={14} aria-hidden="true" />
                <span>{customer.phone || "Not provided"}</span>
              </p>
              <p className="admin-info-line">
                <MapPin size={14} aria-hidden="true" />
                <span>
                  {customer.defaultPincode ? `PIN ${customer.defaultPincode}` : "No default PIN"}
                </span>
              </p>
            </div>

            <div className="admin-modal-info-box">
              <h3 className="admin-modal-section-title">Order Summary</h3>
              <div className="admin-cust-summary-stats">
                <div>
                  <span className="admin-kpi-label">Orders</span>
                  <strong className="admin-cust-stat-val tabular-nums">{orders.length}</strong>
                </div>
                <div>
                  <span className="admin-kpi-label">Total Spend</span>
                  <strong className="admin-cust-stat-val tabular-nums">
                    {formatPrice(totalSpend)}
                  </strong>
                </div>
              </div>
              <p className="text-xs text-[#6B6558] mt-2 mb-0">
                Grind preference:{" "}
                <strong className="text-[#26231B]">
                  {customer.coffeePreference === "ground" ? "Ground" : "Whole bean"}
                </strong>
              </p>
            </div>
          </div>

          <div className="admin-modal-section">
            <h3 className="admin-modal-section-title">Order History ({orders.length})</h3>
            {orders.length === 0 ? (
              <div className="admin-empty-compact">
                <ShoppingBag size={24} strokeWidth={1.6} aria-hidden="true" />
                <p className="mb-0">This customer hasn&apos;t placed any orders yet.</p>
              </div>
            ) : (
              <div className="admin-cust-orders-list">
                {orders.map((order) => (
                  <button
                    key={order.id}
                    type="button"
                    className="admin-cust-order-row"
                    onClick={() => onSelectOrder(order)}
                  >
                    <div className="min-w-0 text-left">
                      <strong className="text-sm text-[#26231B] block">{order.orderNumber}</strong>
                      <span className="text-xs text-[#6B6558]">
                        {formatShortDate(order.createdAt)} &middot; {order.items.length}{" "}
                        {order.items.length === 1 ? "item" : "items"} &middot; {order.deliveryStatus}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <strong className="text-sm text-[#26231B] tabular-nums">
                        {formatPrice(order.finalTotal)}
                      </strong>
                      <ArrowRight size={14} className="text-[#6B6558]" aria-hidden="true" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
