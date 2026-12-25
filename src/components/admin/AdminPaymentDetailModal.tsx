import { useEffect, useMemo, useState } from "react";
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
import type { AdminOrderRecord } from "../../services/firebaseStore";
import type { GatewayStatusCheckResult } from "../../services/paymentStore";
import {
  formatIstActivityStamp,
  formatIstDateTime,
  NOT_AVAILABLE,
  parseTimestampMs,
} from "../../utils/dateTime";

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

interface PaymentTimelineStep {
  key: string;
  label: string;
  timestamp: string;
  orderRank: number;
}

export function AdminPaymentDetailModal({
  payment,
  linkedOrder,
  onClose,
  onReconcile,
  onReconcileWithDiagnostics,
  onViewOrder,
  onRecoverPayment,
  reconciling = false,
}: {
  payment: PaymentRecord;
  linkedOrder?: AdminOrderRecord;
  onClose: () => void;
  onReconcile: (payment: PaymentRecord) => Promise<void>;
  onReconcileWithDiagnostics?: (payment: PaymentRecord) => Promise<GatewayStatusCheckResult>;
  onViewOrder?: (orderId: string) => void;
  onRecoverPayment?: (payment: PaymentRecord) => void;
  reconciling?: boolean;
}) {
  const [liveDiagnostic, setLiveDiagnostic] = useState<GatewayStatusCheckResult | null>(null);
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null);

  useEffect(() => {
    setLiveDiagnostic(null);
    setDiagnosticError(null);
  }, [payment.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canCheckGateway =
    payment.mode !== "cod" && Boolean(payment.paymentId || payment.razorpayOrderId);

  const hasUncapturedSuccessWarning =
    payment.mode !== "cod" &&
    payment.status === "Success" &&
    payment.rawGatewayStatus !== "captured";

  const handleRunLiveVerification = async () => {
    setDiagnosticError(null);
    try {
      if (onReconcileWithDiagnostics) {
        const result = await onReconcileWithDiagnostics(payment);
        setLiveDiagnostic(result);
      } else {
        await onReconcile(payment);
      }
    } catch (err) {
      setLiveDiagnostic(null);
      setDiagnosticError(
        err instanceof Error ? err.message : "Razorpay Server API verification failed."
      );
    }
  };

  const activitySteps = useMemo(() => {
    const raw: PaymentTimelineStep[] = [];
    const pushStep = (key: string, label: string, timestamp: string | undefined, orderRank: number) => {
      if (!timestamp || parseTimestampMs(timestamp) === null) return;
      raw.push({ key, label, timestamp, orderRank });
    };

    pushStep("initiated", "Payment Initiated", payment.initiatedAt || payment.createdAt, 1);
    pushStep("retried", "Payment Retried", payment.retriedAt, 2);
    pushStep("authorized", "Payment Authorized", payment.authorizedAt, 3);
    pushStep(
      "captured",
      "Payment Captured",
      payment.capturedAt || (payment.status === "Success" && payment.mode !== "cod" ? payment.gatewayCreatedAt : undefined),
      4
    );
    pushStep("failed", "Payment Failed", payment.failedAt, 5);
    pushStep("cancelled", "Payment Cancelled", payment.cancelledAt, 6);
    pushStep("expired", "Payment Expired", payment.expiredAt, 7);
    pushStep("confirmed", "Order Confirmed", linkedOrder?.confirmedAt, 8);
    pushStep(
      "refund_requested",
      "Refund Requested",
      payment.refundRequestedAt || linkedOrder?.refundRequestedAt,
      9
    );
    pushStep(
      "refund_processed",
      "Refund Processed",
      payment.refundProcessedAt ||
        payment.refundedAt ||
        linkedOrder?.refundProcessedAt ||
        linkedOrder?.refundedAt,
      10
    );

    return raw.sort((a, b) => {
      const am = parseTimestampMs(a.timestamp) ?? 0;
      const bm = parseTimestampMs(b.timestamp) ?? 0;
      if (am !== bm) return am - bm;
      return a.orderRank - b.orderRank;
    });
  }, [payment, linkedOrder]);

  const activityBadge = useMemo(() => {
    if (payment.refundStatus === "processed" || payment.rawGatewayStatus === "refunded") {
      return { label: "Refunded", tone: "is-success" };
    }
    if (payment.status === "Success" || payment.capturedAt) {
      return { label: "Payment Captured", tone: "is-success" };
    }
    if (payment.expiredAt) {
      return { label: "Payment Expired", tone: "is-failed" };
    }
    if (payment.cancelledAt || payment.rawGatewayStatus === "cancelled") {
      return { label: "Payment Cancelled", tone: "is-failed" };
    }
    if (payment.status === "Failed") {
      return { label: "Payment Failed", tone: "is-failed" };
    }
    return { label: "Awaiting Confirmation", tone: "is-pending" };
  }, [payment]);

  const gatewayEventTs =
    payment.capturedAt ||
    payment.failedAt ||
    payment.authorizedAt ||
    payment.gatewayCreatedAt;
  const webhookReceivedTs =
    payment.webhookReceivedAt || linkedOrder?.lastWebhookReceivedAt;

  const gatewayEventFormatted = formatIstActivityStamp(gatewayEventTs);
  const webhookReceivedFormatted = formatIstActivityStamp(webhookReceivedTs);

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
            <p className="admin-modal-kicker">Admin – Payment Details</p>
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
          {/* Customer & Order Header Strip */}
          <div className="mb-4 rounded-xl border border-[#E6DFCA] bg-[#FAF8F2] px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 py-1">
              <span className="text-[#6B6558]">Customer</span>
              <strong className="text-[#26231B]">
                {payment.customerName ||
                  (linkedOrder
                    ? `${linkedOrder.address.firstName} ${linkedOrder.address.lastName}`.trim()
                    : "") ||
                  "DAYMARK Customer"}
              </strong>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECE6D6] pt-2 mt-1">
              <span className="text-[#6B6558]">Order ID</span>
              <strong className="tabular-nums text-[#26231B]">
                {payment.orderNumber || linkedOrder?.orderNumber || payment.orderId || "Not linked"}
              </strong>
            </div>
          </div>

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

          {hasUncapturedSuccessWarning && (
            <div className="admin-pay-failure-box mb-4" role="alert">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 flex-1 text-sm">
                <strong className="block mb-1">Uncaptured status mismatch detected</strong>
                <p className="mb-0">
                  Stored payment status is <strong>Success</strong> while gateway status is{" "}
                  <code>{payment.rawGatewayStatus}</code> (not captured). Click{" "}
                  <strong>Verify with Razorpay Server API</strong> below to inspect live settlement status directly.
                </p>
              </div>
            </div>
          )}

          {diagnosticError && (
            <div className="admin-pay-failure-box mb-4" role="alert">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 flex-1 text-sm">
                <strong className="block mb-1">Live Razorpay REST API Verification Error</strong>
                <p className="mb-0">{diagnosticError}</p>
              </div>
            </div>
          )}

          {liveDiagnostic && (() => {
            const isCaptured = liveDiagnostic.verified && liveDiagnostic.rawGatewayStatus === "captured";
            const isAuthorized = liveDiagnostic.rawGatewayStatus === "authorized";
            const isNotFound = !liveDiagnostic.paymentId && liveDiagnostic.rawGatewayStatus === "pending";
            const hasPayMismatch = Boolean(liveDiagnostic.paymentId && payment.paymentId && liveDiagnostic.paymentId !== payment.paymentId);
            const hasOrderMismatch = Boolean(liveDiagnostic.razorpayOrderId && payment.razorpayOrderId && liveDiagnostic.razorpayOrderId !== payment.razorpayOrderId);
            const hasAmountMismatch = liveDiagnostic.amountInRupees !== null && payment.amount !== undefined && Math.round(liveDiagnostic.amountInRupees * 100) !== Math.round(payment.amount);

            let stateLabel = "Verified and Captured";
            let stateTone = "is-success";
            if (isNotFound) {
              stateLabel = "Payment Not Found";
              stateTone = "is-failed";
            } else if (hasPayMismatch) {
              stateLabel = "Payment ID Mismatch";
              stateTone = "is-failed";
            } else if (hasOrderMismatch) {
              stateLabel = "Order ID Mismatch";
              stateTone = "is-failed";
            } else if (hasAmountMismatch) {
              stateLabel = "Amount Mismatch";
              stateTone = "is-failed";
            } else if (isAuthorized) {
              stateLabel = "Authorized but Not Captured";
              stateTone = "is-pending";
            } else if (!isCaptured) {
              stateLabel = "Payment Pending / Uncaptured";
              stateTone = "is-pending";
            }

            return (
              <section
                className="mb-4 rounded-xl border border-[#C9DEC9] bg-[#F5FAF5] p-4"
                aria-label="Live Razorpay REST API Diagnostic"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div>
                    <h3 className="text-sm font-bold text-[#1A4230] mb-0">
                      Razorpay Control Center — Verification State
                    </h3>
                    {liveDiagnostic.keyId && (
                      <p className="text-[11px] font-mono text-[#244E86] mb-0 mt-0.5">
                        Active Server Key ID: <strong>{liveDiagnostic.keyId}</strong> ({liveDiagnostic.mode} mode)
                      </p>
                    )}
                  </div>
                  <span className={`admin-pay-status ${stateTone}`}>
                    <span>{stateLabel}</span>
                  </span>
                </div>
                <dl className="admin-pay-meta-grid">
                  <div className="admin-pay-meta-item">
                    <dt>Verified Checked At (IST)</dt>
                    <dd className="tabular-nums">{formatDateTime(liveDiagnostic.checkedAt)}</dd>
                  </div>
                  <div className="admin-pay-meta-item">
                    <dt>Gateway Status</dt>
                    <dd className="font-semibold capitalize">
                      {liveDiagnostic.rawGatewayStatus}
                    </dd>
                  </div>
                  <div className="admin-pay-meta-item">
                    <dt>API Payment ID</dt>
                    <dd className="tabular-nums">{liveDiagnostic.paymentId || "None returned"}</dd>
                  </div>
                  <div className="admin-pay-meta-item">
                    <dt>API Razorpay Order ID</dt>
                    <dd className="tabular-nums">
                      {liveDiagnostic.razorpayOrderId || "—"}
                      {hasOrderMismatch && (
                        <span className="block text-xs font-semibold text-[#B43C32]">
                          Mismatch with stored {payment.razorpayOrderId}
                        </span>
                      )}
                    </dd>
                  </div>
                  <div className="admin-pay-meta-item">
                    <dt>API Amount</dt>
                    <dd className="tabular-nums">
                      {liveDiagnostic.amountInRupees !== null
                        ? formatPrice(liveDiagnostic.amountInRupees)
                        : "—"}
                      {hasAmountMismatch && (
                        <span className="block text-xs font-semibold text-[#B43C32]">
                          Amount mismatch (stored: {formatPrice(payment.amount)})
                        </span>
                      )}
                    </dd>
                  </div>
                  <div className="admin-pay-meta-item">
                    <dt>Gateway Created (IST)</dt>
                    <dd className="tabular-nums">{formatDateTime(liveDiagnostic.paymentCreatedAt)}</dd>
                  </div>
                </dl>

                {liveDiagnostic.rawGatewayResponse && (
                  <details className="mt-3 rounded-lg border border-[#C9DEC9] bg-white px-3 py-2 text-xs font-mono">
                    <summary className="cursor-pointer font-sans font-semibold text-[#1A4230]">
                      View Sanitized Raw Razorpay JSON Response
                    </summary>
                    <pre className="mt-2 overflow-x-auto text-[11px] text-[#26231B]">
                      {JSON.stringify(liveDiagnostic.rawGatewayResponse, null, 2)}
                    </pre>
                  </details>
                )}
              </section>
            );
          })()}

          {/* Numbered Chronological Payment Activity Timeline */}
          <section
            className="mb-4 rounded-xl border border-[#E6DFCA] bg-white p-4"
            aria-label="Payment Activity"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-[#26231B] mb-0">Payment Activity</h3>
              <span className={`admin-pay-status ${activityBadge.tone}`}>
                {activityBadge.tone === "is-success" ? (
                  <CheckCircle2 size={13} aria-hidden="true" />
                ) : activityBadge.tone === "is-failed" ? (
                  <XCircle size={13} aria-hidden="true" />
                ) : (
                  <Clock3 size={13} aria-hidden="true" />
                )}
                <span>{activityBadge.label}</span>
              </span>
            </div>

            {activitySteps.length === 0 ? (
              <p className="text-xs text-[#6B6558] mb-0">
                No recorded activity timestamps available yet ({NOT_AVAILABLE}).
              </p>
            ) : (
              <ol className="space-y-0 list-none p-0 m-0">
                {activitySteps.map((step, idx) => {
                  const isLast = idx === activitySteps.length - 1;
                  return (
                    <li key={step.key} className="flex items-stretch gap-3">
                      <div className="flex flex-col items-center pt-0.5">
                        <span className="w-5 text-center text-xs font-semibold tabular-nums text-[#6B6558]">
                          {idx + 1}
                        </span>
                        {!isLast && (
                          <span
                            className="my-1 w-px flex-1 bg-[#DED7C2] min-h-[16px]"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <div className={isLast ? "pb-0.5" : "pb-3"}>
                        <p className="text-sm font-semibold text-[#26231B] leading-tight mb-0.5">
                          {step.label}
                        </p>
                        <p className="text-xs text-[#6B6558] tabular-nums mb-0">
                          {formatIstActivityStamp(step.timestamp)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {/* Separate Payment Event Time vs Webhook Received Time */}
          <section
            className="mb-4 rounded-xl border border-[#E6DFCA] bg-[#FAF8F2] p-4"
            aria-label="Gateway Event vs Webhook Received Timing"
          >
            <h3 className="text-sm font-bold text-[#26231B] mb-2">
              Payment Event Time vs. Webhook Received Time
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-[#E5DEC9] bg-white px-3 py-2.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#6B6558]">
                  1. Payment Event Time
                </span>
                <strong className="mt-1 block text-xs text-[#26231B] tabular-nums">
                  {gatewayEventFormatted}
                </strong>
                <span className="mt-1 block text-[11px] text-[#6B6558]">
                  Actual time the payment occurred on Razorpay.
                </span>
              </div>
              <div className="rounded-lg border border-[#E5DEC9] bg-white px-3 py-2.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#6B6558]">
                  2. Webhook Received Time
                </span>
                <strong className="mt-1 block text-xs text-[#26231B] tabular-nums">
                  {webhookReceivedFormatted}
                </strong>
                <span className="mt-1 block text-[11px] text-[#6B6558]">
                  Time the DAYMARK server received the Razorpay webhook.
                </span>
              </div>
            </div>
            <p className="mt-2.5 mb-0 text-[11px] text-[#6B6558]">
              Recorded independently so webhook delays can be diagnosed accurately without altering payment time.
            </p>
          </section>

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
              <dd className="tabular-nums">{formatDateTime(webhookReceivedTs)}</dd>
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
                  onClick={() => void handleRunLiveVerification()}
                >
                  {reconciling ? (
                    <Loader2 size={15} className="admin-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size={15} aria-hidden="true" />
                  )}
                  <span>
                    {reconciling ? "Verifying via API…" : "Verify with Razorpay Server API"}
                  </span>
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
