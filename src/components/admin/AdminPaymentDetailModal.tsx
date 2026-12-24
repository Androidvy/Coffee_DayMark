import { useEffect } from "react";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock3,
  CreditCard,
  Loader2,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import {
  formatPaymentMethodDisplay,
  type PaymentAttemptStatus,
  type PaymentMethodLabel,
  type PaymentRecord,
  type PaymentVerificationSource,
} from "../../../shared/paymentTypes";
import { formatPrice } from "../../data/products";

import { formatIstDateTime } from "../../utils/dateTime";

function formatDateTime(iso?: string): string {
  return formatIstDateTime(iso);
}

function getSourceLabel(src: PaymentVerificationSource): string {
  switch (src) {
    case "razorpay_verified":
      return "Razorpay HMAC verified";
    case "razorpay_webhook":
      return "Razorpay webhook";
    case "razorpay_status_check":
      return "Razorpay status check";
    case "cod_order":
      return "Cash on Delivery order";
    case "admin_manual":
      return "Admin manual update";
    default:
      return "Checkout client event";
  }
}

function getMethodIcon(method: PaymentMethodLabel) {
  switch (method) {
    case "UPI":
      return <Smartphone size={14} aria-hidden="true" />;
    case "Card":
    case "EMI":
      return <CreditCard size={14} aria-hidden="true" />;
    case "Wallet":
      return <Wallet size={14} aria-hidden="true" />;
    case "COD":
      return <Banknote size={14} aria-hidden="true" />;
    default:
      return <ReceiptText size={14} aria-hidden="true" />;
  }
}

function StatusBadge({ status }: { status: PaymentAttemptStatus }) {
  if (status === "Success") {
    return (
      <span className="admin-pay-status is-success">
        <CheckCircle2 size={14} aria-hidden="true" />
        <span>Success</span>
      </span>
    );
  }
  if (status === "Failed") {
    return (
      <span className="admin-pay-status is-failed">
        <XCircle size={14} aria-hidden="true" />
        <span>Failed</span>
      </span>
    );
  }
  return (
    <span className="admin-pay-status is-pending">
      <Clock3 size={14} aria-hidden="true" />
      <span>Pending</span>
    </span>
  );
}

export function AdminPaymentDetailModal({
  payment,
  onClose,
  onReconcile,
  onViewOrder,
  onRecoverPayment,
  reconciling = false,
}: {
  payment: PaymentRecord;
  onClose: () => void;
  onReconcile: (payment: PaymentRecord) => Promise<void>;
  onViewOrder?: (orderId: string) => void;
  onRecoverPayment?: (payment: PaymentRecord) => void;
  reconciling?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canCheckGateway =
    payment.mode !== "cod" && Boolean(payment.paymentId || payment.razorpayOrderId);

  return (
    <div
      className="admin-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="adminPaymentModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="admin-modal-card admin-pay-modal-card">
        <div className="admin-modal-head">
          <div className="min-w-0">
            <p className="admin-modal-kicker">Payment Attempt Details</p>
            <h2 id="adminPaymentModalTitle" className="admin-modal-title tabular-nums">
              {payment.paymentId || payment.id}
            </h2>
            <div className="admin-pay-modal-sub">
              <StatusBadge status={payment.status} />
              <span className="admin-order-meta">
                Attempt #{payment.attemptNumber} · {payment.mode === "cod" ? "COD" : payment.mode === "live" ? "Live mode" : "Test mode"}
              </span>
              {payment.verified && (
                <span className="admin-pay-verified-note">
                  <ShieldCheck size={13} aria-hidden="true" />
                  <span>Verified</span>
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            className="admin-icon-btn shrink-0"
            aria-label="Close payment details"
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="admin-modal-body">
          {/* Amount Summary Strip */}
          <div className="admin-pay-amount-strip">
            <div>
              <span className="admin-pay-strip-label">Amount ({payment.currency})</span>
              <strong className="admin-pay-strip-value tabular-nums">
                {formatPrice(payment.amount)}
              </strong>
            </div>
            <div className="admin-pay-strip-method">
              <span className="admin-pay-strip-label">Method</span>
              <strong className="flex items-center gap-1.5 text-sm">
                {getMethodIcon(payment.method)}
                <span>
                  {formatPaymentMethodDisplay({
                    method: payment.method,
                    paymentMethodDetail: payment.paymentMethodDetail,
                    methodProvider: payment.methodProvider,
                  })}
                </span>
              </strong>
            </div>
            <div>
              <span className="admin-pay-strip-label">Gateway status</span>
              <strong className="text-sm capitalize">{payment.rawGatewayStatus.replace(/_/g, " ")}</strong>
            </div>
          </div>

          {/* Failure Diagnostics */}
          {(payment.status === "Failed" || payment.failureReason) && (
            <div className="admin-pay-failure-box" role="status">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <strong className="block mb-1">Failure reason</strong>
                <p className="mb-0 text-sm">
                  {payment.failureReason || "No specific reason was returned by the payment provider."}
                </p>
                {payment.failureCode && (
                  <p className="mb-0 mt-1 text-xs tabular-nums opacity-80">
                    Code: {payment.failureCode}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Metadata Grid */}
          <dl className="admin-pay-meta-grid">
            <div className="admin-pay-meta-item">
              <dt>Payment ID</dt>
              <dd className="tabular-nums">{payment.paymentId || "Not assigned yet"}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Transaction ID / Bank Ref</dt>
              <dd className="tabular-nums">{payment.transactionRef || "—"}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Attempt Record ID</dt>
              <dd className="tabular-nums">{payment.id}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Order</dt>
              <dd className="tabular-nums">
                {payment.orderNumber || payment.orderId || "Not linked (payment incomplete)"}
                {payment.orderNumber && payment.orderId && payment.orderNumber !== payment.orderId && (
                  <span className="block text-xs opacity-70">{payment.orderId}</span>
                )}
              </dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Razorpay Order ID</dt>
              <dd className="tabular-nums">{payment.razorpayOrderId || "—"}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Customer</dt>
              <dd>
                <strong>{payment.customerName || "DAYMARK Customer"}</strong>
                <span className="block text-xs opacity-80">{payment.customerEmail || "—"}</span>
              </dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Customer ID</dt>
              <dd className="tabular-nums text-xs">{payment.customerId || "—"}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Verification Source</dt>
              <dd>{getSourceLabel(payment.verificationSource)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Attempt #</dt>
              <dd className="tabular-nums">Attempt {payment.attemptNumber}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Payment Initiated (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.initiatedAt || payment.createdAt)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Gateway Created Time (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.gatewayCreatedAt)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Payment Authorized (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.authorizedAt)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Payment Captured (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.capturedAt)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Payment Failed (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.failedAt)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Payment Cancelled (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.cancelledAt)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Payment Expired (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.expiredAt)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Payment Retried (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.retriedAt)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Webhook Received (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.webhookReceivedAt)}</dd>
            </div>
            <div className="admin-pay-meta-item">
              <dt>Last Updated (IST)</dt>
              <dd className="tabular-nums">{formatDateTime(payment.updatedAt)}</dd>
            </div>
            {(payment.refundRequestedAt || payment.refundProcessedAt || payment.refundedAt) && (
              <>
                <div className="admin-pay-meta-item">
                  <dt>Refund Requested (IST)</dt>
                  <dd className="tabular-nums">{formatDateTime(payment.refundRequestedAt)}</dd>
                </div>
                <div className="admin-pay-meta-item">
                  <dt>Refund Processed (IST)</dt>
                  <dd className="tabular-nums">{formatDateTime(payment.refundProcessedAt || payment.refundedAt)}</dd>
                </div>
              </>
            )}
            {payment.lastWebhookEventId && (
              <div className="admin-pay-meta-item is-full">
                <dt>Last Webhook Event ID</dt>
                <dd className="tabular-nums text-xs">{payment.lastWebhookEventId}</dd>
              </div>
            )}
          </dl>

          <p className="admin-pay-security-note">
            <ShieldCheck size={14} aria-hidden="true" />
            <span>Sensitive credentials such as UPI PIN, card CVV, and full card numbers are never collected or stored.</span>
          </p>

          {/* Footer Actions */}
          <div className="admin-pay-modal-actions">
            {payment.orderId && onViewOrder && (
              <button
                type="button"
                className="btn-pill btn-pill-outline"
                onClick={() => onViewOrder(payment.orderId)}
              >
                <ReceiptText size={15} aria-hidden="true" />
                <span>View linked order</span>
              </button>
            )}
            {!payment.orderId && payment.mode !== "cod" && payment.paymentId && onRecoverPayment && (
              <button
                type="button"
                className="btn-pill btn-pill-outline"
                onClick={() => onRecoverPayment(payment)}
              >
                <ShieldCheck size={15} aria-hidden="true" />
                <span>Recover &amp; Link Order</span>
              </button>
            )}
            <div className="flex flex-wrap gap-2 ml-auto">
              {canCheckGateway && (
                <button
                  type="button"
                  className="btn-pill btn-pill-dark"
                  disabled={reconciling}
                  onClick={() => void onReconcile(payment)}
                >
                  {reconciling ? (
                    <Loader2 size={15} className="admin-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size={15} aria-hidden="true" />
                  )}
                  <span>{reconciling ? "Checking Razorpay…" : "Check Razorpay Status"}</span>
                </button>
              )}
              <button type="button" className="btn-pill btn-pill-outline" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
