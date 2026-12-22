import { useMemo, useState } from "react";
import {
  Banknote,
  CheckCircle2,
  Clock3,
  CreditCard,
  Loader2,
  ReceiptText,
  RefreshCw,
  Search,
  Smartphone,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  formatPaymentMethodDisplay,
  type PaymentAttemptStatus,
  type PaymentMethodLabel,
  type PaymentRecord,
} from "../../../shared/paymentTypes";
import { formatPrice } from "../../data/products";
import type { AdminOrderRecord } from "../../services/firebaseStore";
import { AdminPaymentRecoverySection } from "./AdminPaymentRecoverySection";

const METHOD_OPTIONS: PaymentMethodLabel[] = [
  "UPI",
  "Card",
  "Netbanking",
  "Wallet",
  "EMI",
  "COD",
  "Online",
];

function formatCompactDate(iso: string): string {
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

function MethodIcon({ method }: { method: PaymentMethodLabel }) {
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

function PaymentStatusCell({ status }: { status: PaymentAttemptStatus }) {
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

export function AdminPaymentsSection({
  payments,
  orders = [],
  loading,
  reconcilingId,
  verifyingPending = false,
  getIdToken,
  onSelectPayment,
  onSelectOrder,
  onReconcilePayment,
  onVerifyPending,
  onOpenRecovery,
  onOpenRefund,
  onOrderMutated,
  onPaymentMutated,
  onRefresh,
  showToast,
}: {
  payments: PaymentRecord[];
  orders?: AdminOrderRecord[];
  loading: boolean;
  reconcilingId: string | null;
  verifyingPending?: boolean;
  getIdToken?: () => Promise<string>;
  onSelectPayment: (payment: PaymentRecord) => void;
  onSelectOrder?: (order: AdminOrderRecord) => void;
  onReconcilePayment: (payment: PaymentRecord) => Promise<void>;
  onVerifyPending?: () => Promise<void>;
  onOpenRecovery?: (paymentId?: string, attemptId?: string) => void;
  onOpenRefund?: (target: { order?: AdminOrderRecord; payment?: PaymentRecord }) => void;
  onOrderMutated?: (order: AdminOrderRecord) => void;
  onPaymentMutated?: (payment: PaymentRecord) => void;
  onRefresh: () => void;
  showToast?: (msg: string) => void;
}) {
  const [viewMode, setViewMode] = useState<"transactions" | "recovery">("transactions");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | PaymentAttemptStatus>("all");
  const [methodFilter, setMethodFilter] = useState<"all" | PaymentMethodLabel>("all");

  const recoveryAttentionCount = useMemo(() => {
    const orderById = new Map<string, AdminOrderRecord>();
    const orderByRzpPayId = new Map<string, AdminOrderRecord>();
    for (const o of orders) {
      orderById.set(o.id, o);
      if (o.razorpayPaymentId) orderByRzpPayId.set(o.razorpayPaymentId, o);
    }

    let count = 0;
    const countedOrders = new Set<string>();
    for (const p of payments) {
      const linkedOrder =
        (p.orderId ? orderById.get(p.orderId) : undefined) ||
        (p.paymentId ? orderByRzpPayId.get(p.paymentId) : undefined);
      const isConfirmed =
        linkedOrder &&
        (linkedOrder.orderStatus === "confirmed" ||
          linkedOrder.paymentStatus === "Paid" ||
          linkedOrder.orderStatus === "refund_required" ||
          linkedOrder.orderStatus === "refunded");
      if (p.status === "Success" && p.mode !== "cod" && !isConfirmed) count += 1;
      if (p.isDuplicate && p.refundStatus !== "processed") count += 1;
      if (p.refundStatus === "pending") {
        count += 1;
        if (linkedOrder) countedOrders.add(linkedOrder.id);
      }
    }
    for (const o of orders) {
      if (
        !countedOrders.has(o.id) &&
        (o.orderStatus === "refund_required" || o.paymentStatus === "Refund Required")
      ) {
        count += 1;
      }
      if (Array.isArray(o.duplicatePaymentIds) && o.duplicatePaymentIds.length > 0) {
        count += 1;
      }
    }
    return count;
  }, [payments, orders]);

  const summary = useMemo(() => {
    let totalAmount = 0;
    let successCount = 0;
    let successAmount = 0;
    let failedCount = 0;
    let failedAmount = 0;
    let pendingCount = 0;
    let pendingAmount = 0;

    payments.forEach((p) => {
      totalAmount += p.amount || 0;
      if (p.status === "Success") {
        successCount += 1;
        successAmount += p.amount || 0;
      } else if (p.status === "Failed") {
        failedCount += 1;
        failedAmount += p.amount || 0;
      } else {
        pendingCount += 1;
        pendingAmount += p.amount || 0;
      }
    });

    return {
      totalCount: payments.length,
      totalAmount,
      successCount,
      successAmount,
      failedCount,
      failedAmount,
      pendingCount,
      pendingAmount,
    };
  }, [payments]);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (methodFilter !== "all" && p.method !== methodFilter) return false;
      if (!q) return true;
      const hay = [
        p.paymentId,
        p.id,
        p.orderNumber,
        p.orderId,
        p.razorpayOrderId,
        p.customerName,
        p.customerEmail,
        p.customerId,
        p.method,
        p.failureReason,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [payments, search, statusFilter, methodFilter]);

  return (
    <div className="admin-dash-stack">
      <div className="admin-dash-hero">
        <div>
          <h1 className="admin-hero-title">Payments</h1>
          <p className="admin-hero-sub">
            Every payment attempt recorded separately with verified Razorpay status tracking and failure diagnostics.
          </p>
        </div>
        <div className="admin-toolbar-controls">
          {onOpenRecovery && (
            <button
              type="button"
              className="acct-btn acct-btn-outline"
              onClick={() => onOpenRecovery()}
            >
              <span>Recover Payment</span>
            </button>
          )}
          {onVerifyPending && summary.pendingCount > 0 && (
            <button
              type="button"
              className="acct-btn acct-btn-dark"
              disabled={verifyingPending || loading}
              onClick={() => void onVerifyPending()}
            >
              {verifyingPending ? (
                <Loader2 size={14} className="admin-spin" aria-hidden="true" />
              ) : (
                <RefreshCw size={14} aria-hidden="true" />
              )}
              <span>{verifyingPending ? "Verifying pending…" : "Verify Pending"}</span>
            </button>
          )}
          <button
            type="button"
            className="acct-btn acct-btn-outline"
            disabled={loading}
            onClick={onRefresh}
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} aria-hidden="true" />
            <span>Sync payments</span>
          </button>
        </div>
      </div>

      {/* View Switcher */}
      {getIdToken && onOpenRefund && (
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Payment views">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "transactions"}
            className={`acct-btn ${viewMode === "transactions" ? "acct-btn-dark" : "acct-btn-outline"}`}
            onClick={() => setViewMode("transactions")}
          >
            <span>All Transactions ({payments.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "recovery"}
            className={`acct-btn ${viewMode === "recovery" ? "acct-btn-dark" : "acct-btn-outline"}`}
            onClick={() => setViewMode("recovery")}
          >
            <span>
              Recovery &amp; Refunds
              {recoveryAttentionCount > 0 ? ` (${recoveryAttentionCount})` : ""}
            </span>
          </button>
        </div>
      )}

      {viewMode === "recovery" && getIdToken && onOpenRefund ? (
        <AdminPaymentRecoverySection
          payments={payments}
          orders={orders}
          getIdToken={getIdToken}
          onSelectPayment={onSelectPayment}
          onSelectOrder={onSelectOrder}
          onOpenRecoverModal={(paymentId, attemptId) => onOpenRecovery?.(paymentId, attemptId)}
          onOpenRefund={onOpenRefund}
          onOrderMutated={onOrderMutated}
          onPaymentMutated={onPaymentMutated}
          showToast={showToast || (() => undefined)}
        />
      ) : (
        <>
      {/* 4 KPI Summary Cards */}
      <div className="admin-pay-kpi-grid" aria-label="Payment totals">
        <button
          type="button"
          className={`admin-kpi-card admin-pay-kpi-btn${statusFilter === "all" ? " is-active" : ""}`}
          onClick={() => setStatusFilter("all")}
        >
          <div className="admin-kpi-top">
            <span className="admin-kpi-label">Total Payments</span>
            <span className="admin-kpi-icon">
              <CreditCard size={16} aria-hidden="true" />
            </span>
          </div>
          <div className="admin-kpi-bottom">
            <strong className="admin-kpi-value tabular-nums">{summary.totalCount}</strong>
            <span className="admin-kpi-note tabular-nums">{formatPrice(summary.totalAmount)}</span>
          </div>
        </button>

        <button
          type="button"
          className={`admin-kpi-card admin-pay-kpi-btn${statusFilter === "Success" ? " is-active" : ""}`}
          onClick={() => setStatusFilter("Success")}
        >
          <div className="admin-kpi-top">
            <span className="admin-kpi-label">Successful Payments</span>
            <span className="admin-kpi-icon admin-pay-icon-success">
              <CheckCircle2 size={16} aria-hidden="true" />
            </span>
          </div>
          <div className="admin-kpi-bottom">
            <strong className="admin-kpi-value tabular-nums">{summary.successCount}</strong>
            <span className="admin-kpi-note is-sage tabular-nums">{formatPrice(summary.successAmount)}</span>
          </div>
        </button>

        <button
          type="button"
          className={`admin-kpi-card admin-pay-kpi-btn${statusFilter === "Failed" ? " is-active" : ""}`}
          onClick={() => setStatusFilter("Failed")}
        >
          <div className="admin-kpi-top">
            <span className="admin-kpi-label">Failed Payments</span>
            <span className="admin-kpi-icon is-alert">
              <XCircle size={16} aria-hidden="true" />
            </span>
          </div>
          <div className="admin-kpi-bottom">
            <strong className="admin-kpi-value tabular-nums">{summary.failedCount}</strong>
            <span className="admin-kpi-note is-alert tabular-nums">{formatPrice(summary.failedAmount)}</span>
          </div>
        </button>

        <button
          type="button"
          className={`admin-kpi-card admin-pay-kpi-btn${statusFilter === "Pending" ? " is-active" : ""}`}
          onClick={() => setStatusFilter("Pending")}
        >
          <div className="admin-kpi-top">
            <span className="admin-kpi-label">Pending Payments</span>
            <span className="admin-kpi-icon admin-pay-icon-pending">
              <Clock3 size={16} aria-hidden="true" />
            </span>
          </div>
          <div className="admin-kpi-bottom">
            <strong className="admin-kpi-value tabular-nums">{summary.pendingCount}</strong>
            <span className="admin-kpi-note admin-pay-note-pending tabular-nums">{formatPrice(summary.pendingAmount)}</span>
          </div>
        </button>
      </div>

      {/* Filter Toolbar + Table Panel */}
      <div className="admin-panel">
        <div className="admin-pay-toolbar">
          <div className="admin-search-box flex-1">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search payments"
              placeholder="Search payment ID, order #, customer, email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="admin-pay-filters">
            <select
              aria-label="Filter payments by status"
              className="sort-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | PaymentAttemptStatus)}
            >
              <option value="all">All statuses ({payments.length})</option>
              <option value="Success">Success ({summary.successCount})</option>
              <option value="Failed">Failed ({summary.failedCount})</option>
              <option value="Pending">Pending ({summary.pendingCount})</option>
            </select>
            <select
              aria-label="Filter payments by method"
              className="sort-select"
              value={methodFilter}
              onChange={(e) => setMethodFilter(e.target.value as "all" | PaymentMethodLabel)}
            >
              <option value="all">All methods</option>
              {METHOD_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading && payments.length === 0 ? (
          <div className="admin-skel-stack" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <div className="admin-skel-line is-row" key={i} />
            ))}
          </div>
        ) : filteredPayments.length === 0 ? (
          <div className="admin-empty-compact">
            <CreditCard size={28} strokeWidth={1.6} aria-hidden="true" />
            <p className="mb-0">
              {search || statusFilter !== "all" || methodFilter !== "all"
                ? "No payment attempts match your current filters."
                : "No payment attempts recorded yet."}
            </p>
          </div>
        ) : (
          <div className="admin-pay-table-wrap">
            <table className="admin-pay-table">
              <thead>
                <tr>
                  <th scope="col">Payment / Attempt</th>
                  <th scope="col">Order</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Method</th>
                  <th scope="col" className="text-right">Amount</th>
                  <th scope="col">Status</th>
                  <th scope="col">Date &amp; Time</th>
                  <th scope="col" className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredPayments.map((p) => {
                  const canRecheck =
                    p.status === "Pending" &&
                    p.mode !== "cod" &&
                    Boolean(p.paymentId || p.razorpayOrderId);
                  const isRechecking = reconcilingId === p.id;
                  return (
                    <tr
                      key={p.id}
                      className="admin-pay-row"
                      tabIndex={0}
                      onClick={() => onSelectPayment(p)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectPayment(p);
                        }
                      }}
                    >
                      <td>
                        <div className="admin-pay-primary tabular-nums">
                          {p.paymentId || "Pending ID"}
                        </div>
                        <div className="admin-pay-secondary tabular-nums">
                          {p.id} · #{p.attemptNumber}
                        </div>
                      </td>
                      <td className="tabular-nums">
                        <div className="admin-pay-primary">
                          {p.orderNumber || "Unlinked"}
                        </div>
                        {p.razorpayOrderId && (
                          <div className="admin-pay-secondary">{p.razorpayOrderId}</div>
                        )}
                      </td>
                      <td>
                        <div className="admin-pay-primary">{p.customerName || "Customer"}</div>
                        <div className="admin-pay-secondary">{p.customerEmail || "—"}</div>
                      </td>
                      <td>
                        <span className="admin-pay-method">
                          <MethodIcon method={p.method} />
                          <span>
                            {formatPaymentMethodDisplay({
                              method: p.method,
                              paymentMethodDetail: p.paymentMethodDetail,
                              methodProvider: p.methodProvider,
                            })}
                          </span>
                        </span>
                      </td>
                      <td className="text-right tabular-nums">
                        <strong className="admin-pay-amount">{formatPrice(p.amount)}</strong>
                      </td>
                      <td>
                        <PaymentStatusCell status={p.status} />
                        {p.status === "Failed" && p.failureReason && (
                          <div className="admin-pay-reason-preview" title={p.failureReason}>
                            {p.failureReason}
                          </div>
                        )}
                      </td>
                      <td className="tabular-nums">
                        <div className="admin-pay-secondary">{formatCompactDate(p.createdAt)}</div>
                      </td>
                      <td className="text-right">
                        <div
                          className="admin-pay-row-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {canRecheck && (
                            <button
                              type="button"
                              className="acct-btn acct-btn-outline admin-pay-inline-btn"
                              disabled={isRechecking}
                              onClick={() => void onReconcilePayment(p)}
                            >
                              {isRechecking ? (
                                <Loader2 size={13} className="admin-spin" aria-hidden="true" />
                              ) : (
                                <RefreshCw size={13} aria-hidden="true" />
                              )}
                              <span>Check status</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="acct-btn acct-btn-outline admin-pay-inline-btn"
                            onClick={() => onSelectPayment(p)}
                          >
                            Details
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
