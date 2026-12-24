import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, RotateCcw, X } from "lucide-react";
import type { PaymentRecord } from "../../../shared/paymentTypes";
import { formatPrice } from "../../data/products";
import {
  applyOrderRefundAdmin,
  type AdminOrderRecord,
} from "../../services/firebaseStore";
import { issueRazorpayRefundApi } from "../../services/paymentStore";
import { queueAndSendTransactionalEmail } from "../../services/emailOutbox";
import { formatIstCompact } from "../../utils/dateTime";

export interface RefundResultPayload {
  orderId?: string;
  paymentAttemptId?: string;
  refundId: string;
  refundStatus: "pending" | "processed";
  refundAmount: number;
  refundReason: string;
}

export function AdminRefundModal({
  order,
  payment,
  getIdToken,
  onClose,
  onRefunded,
}: {
  order?: AdminOrderRecord;
  payment?: PaymentRecord;
  getIdToken: () => Promise<string>;
  onClose: () => void;
  onRefunded: (result: RefundResultPayload) => void;
}) {
  const paymentId = (order?.razorpayPaymentId || payment?.paymentId || "").trim();
  const orderId = order?.id || payment?.orderId || undefined;
  const orderNumber = order?.orderNumber || payment?.orderNumber || "";
  const maxAmount = Math.max(
    0,
    Math.round((Number(order?.finalTotal || payment?.amount || 0)) * 100) / 100
  );
  const stockWasDeducted = order?.stockDeducted === true;

  const [amountInput, setAmountInput] = useState<string>(maxAmount > 0 ? String(maxAmount) : "");
  const [reason, setReason] = useState<string>(
    order?.refundReason ||
      (payment?.isDuplicate
        ? "Duplicate payment received for an already-confirmed order."
        : "Order could not be fulfilled; refunding verified payment.")
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, submitting]);

  const parsedAmount = Number(amountInput);
  const isValidAmount =
    Number.isFinite(parsedAmount) && parsedAmount > 0 && (maxAmount <= 0 || parsedAmount <= maxAmount);
  const isValidReason = reason.trim().length >= 4;
  const canSubmit = Boolean(paymentId) && isValidAmount && isValidReason && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setSubmitting(true);
    try {
      const idToken = await getIdToken();
      const refund = await issueRazorpayRefundApi(idToken, {
        paymentId,
        orderId,
        amountInRupees: parsedAmount,
        reason: reason.trim(),
      });

      await applyOrderRefundAdmin({
        orderId,
        paymentAttemptId: payment?.id,
        refundId: refund.refundId,
        refundStatus: refund.status,
        refundAmount: refund.amountInRupees || parsedAmount,
        refundReason: reason.trim(),
      });

      const recipientEmail = (order?.email || payment?.customerEmail || "").trim();
      if (recipientEmail) {
        void queueAndSendTransactionalEmail({
          idToken,
          dedupeKey: `refund-${refund.refundId}`,
          type: "refund_update",
          to: recipientEmail,
          userId: order?.userId || payment?.customerId,
          orderId,
          orderNumber,
          paymentId,
          refundId: refund.refundId,
          amount: refund.amountInRupees || parsedAmount,
          reason: reason.trim(),
        }).catch(() => undefined);
      }

      onRefunded({
        orderId,
        paymentAttemptId: payment?.id,
        refundId: refund.refundId,
        refundStatus: refund.status,
        refundAmount: refund.amountInRupees || parsedAmount,
        refundReason: reason.trim(),
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not issue refund via Razorpay. Verify server keys and payment status."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="admin-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="adminRefundModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="admin-modal-card admin-pay-modal-card">
        <div className="admin-modal-head">
          <div>
            <p className="admin-modal-kicker">Razorpay Refund</p>
            <h2 id="adminRefundModalTitle" className="admin-modal-title">
              Issue Refund{orderNumber ? ` · ${orderNumber}` : ""}
            </h2>
            <p className="admin-panel-sub mb-0 tabular-nums">
              Payment ID: <strong>{paymentId || "Unavailable"}</strong>
              {maxAmount > 0 ? ` · Max ${formatPrice(maxAmount)}` : ""}
            </p>
          </div>
          <button
            type="button"
            className="acct-icon-close"
            aria-label="Close refund modal"
            disabled={submitting}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="admin-modal-body">
          <div className="admin-pay-failure-box">
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
              <div className="text-sm leading-relaxed">
                <strong>Refunds are irreversible.</strong> Once submitted to Razorpay, the amount is
                sent back to the customer&apos;s original payment method. Existing payment and order
                records are always preserved for audit history.
                <br />
                <span className="text-xs opacity-90">
                  {stockWasDeducted
                    ? "Stock was deducted for this order, so issuing this refund will restore those units back to inventory."
                    : "Stock was NOT deducted for this order, so inventory quantities will remain unchanged."}
                </span>
              </div>
            </div>
          </div>

          {!paymentId && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
              No Razorpay Payment ID (`pay_...`) is attached to this record, so an automated refund
              cannot be issued here.
            </div>
          )}

          {(order?.refundRequestedAt || order?.refundProcessedAt || payment?.refundRequestedAt || payment?.refundProcessedAt) && (
            <dl className="grid grid-cols-1 gap-3 rounded-lg border border-[#17332a]/12 bg-[#fbf8f2] p-3 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-[#6B6558]">Refund Requested (IST)</dt>
                <dd className="font-mono font-semibold text-[#26231B]">
                  {formatIstCompact(order?.refundRequestedAt || payment?.refundRequestedAt)}
                </dd>
              </div>
              <div>
                <dt className="text-[#6B6558]">Refund Processed (IST)</dt>
                <dd className="font-mono font-semibold text-[#26231B]">
                  {formatIstCompact(order?.refundProcessedAt || payment?.refundProcessedAt || order?.refundedAt)}
                </dd>
              </div>
            </dl>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="ck-label" htmlFor="refundAmountInput">
                Refund amount (₹)
              </label>
              <input
                id="refundAmountInput"
                type="number"
                step="0.01"
                min="1"
                max={maxAmount > 0 ? maxAmount : undefined}
                className="ck-input tabular-nums"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                disabled={submitting || !paymentId}
                required
              />
              {maxAmount > 0 && (
                <div className="mt-1.5 flex gap-2 text-xs">
                  <button
                    type="button"
                    className="underline text-[#6B6558] hover:text-[#26231B]"
                    onClick={() => setAmountInput(String(maxAmount))}
                  >
                    Full refund ({formatPrice(maxAmount)})
                  </button>
                </div>
              )}
            </div>
            <div>
              <label className="ck-label" htmlFor="refundOrderRef">
                Linked order
              </label>
              <input
                id="refundOrderRef"
                type="text"
                className="ck-input tabular-nums"
                value={orderNumber || orderId || "Unlinked payment"}
                readOnly
                disabled
              />
            </div>
          </div>

          <div>
            <label className="ck-label" htmlFor="refundReasonInput">
              Refund reason (required)
            </label>
            <textarea
              id="refundReasonInput"
              rows={3}
              className="ck-input"
              placeholder="Explain why this payment is being refunded…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={submitting}
              maxLength={300}
              required
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
            >
              {error}
            </div>
          )}

          <div className="admin-pay-modal-actions">
            <button
              type="button"
              className="acct-btn acct-btn-outline"
              disabled={submitting}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="acct-btn acct-btn-dark"
              disabled={!canSubmit}
            >
              {submitting ? (
                <Loader2 size={15} className="admin-spin" aria-hidden="true" />
              ) : (
                <RotateCcw size={15} aria-hidden="true" />
              )}
              <span>
                {submitting
                  ? "Submitting refund…"
                  : isValidAmount
                    ? `Issue Refund (${formatPrice(parsedAmount)})`
                    : "Issue Refund"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
