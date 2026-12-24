import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Copy,
  Loader2,
  Mail,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  formatPaymentMethodDisplay,
  type PaymentRecord,
} from "../../../shared/paymentTypes";
import { formatPrice } from "../../data/products";
import {
  confirmOrderFromAdminRecovery,
  type AdminOrderRecord,
} from "../../services/firebaseStore";
import {
  runBatchReconcileApi,
  updatePaymentAttemptOutcome,
} from "../../services/paymentStore";
import {
  fetchEmailOutboxAdmin,
  queueAndSendTransactionalEmail,
  type EmailOutboxRecord,
} from "../../services/emailOutbox";
import { formatIstCompact, NOT_AVAILABLE } from "../../utils/dateTime";

export type RecoveryCategoryKey =
  | "unlinked_success"
  | "pending"
  | "failed"
  | "recovered"
  | "duplicates"
  | "refunds";

interface RecoveryRowItem {
  key: string;
  category: RecoveryCategoryKey;
  title: string;
  subtitle: string;
  referenceId: string;
  amount: number;
  statusLabel: string;
  statusTone: "success" | "pending" | "failed" | "warning";
  detailText: string;
  dateIso: string;
  order?: AdminOrderRecord;
  payment?: PaymentRecord;
  canConfirmOrder?: boolean;
  canOpenRecoverModal?: boolean;
  canIssueRefund?: boolean;
}

function formatCompactDate(iso?: string): string {
  const formatted = formatIstCompact(iso);
  return formatted === NOT_AVAILABLE ? "—" : formatted;
}

const CATEGORY_META: Array<{
  key: RecoveryCategoryKey;
  label: string;
  shortNote: string;
  icon: typeof AlertTriangle;
  tone: "alert" | "pending" | "success" | "neutral";
}> = [
  {
    key: "unlinked_success",
    label: "Captured Without Order",
    shortNote: "Needs recovery",
    icon: ShieldAlert,
    tone: "alert",
  },
  {
    key: "pending",
    label: "Pending Payments",
    shortNote: "Awaiting gateway",
    icon: Clock3,
    tone: "pending",
  },
  {
    key: "failed",
    label: "Failed Payments",
    shortNote: "No order confirmed",
    icon: XCircle,
    tone: "alert",
  },
  {
    key: "recovered",
    label: "Recovered Orders",
    shortNote: "Verified & restored",
    icon: ShieldCheck,
    tone: "success",
  },
  {
    key: "duplicates",
    label: "Duplicate Payments",
    shortNote: "Review for refund",
    icon: Copy,
    tone: "alert",
  },
  {
    key: "refunds",
    label: "Refund Cases",
    shortNote: "Required / processed",
    icon: RotateCcw,
    tone: "pending",
  },
];

export function AdminPaymentRecoverySection({
  payments,
  orders,
  getIdToken,
  onSelectPayment,
  onSelectOrder,
  onOpenRecoverModal,
  onOpenRefund,
  onOrderMutated,
  onPaymentMutated,
  showToast,
}: {
  payments: PaymentRecord[];
  orders: AdminOrderRecord[];
  getIdToken: () => Promise<string>;
  onSelectPayment: (payment: PaymentRecord) => void;
  onSelectOrder?: (order: AdminOrderRecord) => void;
  onOpenRecoverModal: (paymentId?: string, attemptId?: string) => void;
  onOpenRefund: (target: { order?: AdminOrderRecord; payment?: PaymentRecord }) => void;
  onOrderMutated?: (order: AdminOrderRecord) => void;
  onPaymentMutated?: (payment: PaymentRecord) => void;
  showToast: (msg: string) => void;
}) {
  const [activeCategory, setActiveCategory] = useState<RecoveryCategoryKey>("unlinked_success");
  const [reconcilingBatch, setReconcilingBatch] = useState(false);
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [lastBatchSummary, setLastBatchSummary] = useState<string | null>(null);
  const [outbox, setOutbox] = useState<EmailOutboxRecord[]>([]);
  const [loadingOutbox, setLoadingOutbox] = useState(false);
  const [retryingMailKey, setRetryingMailKey] = useState<string | null>(null);

  const loadOutbox = async () => {
    setLoadingOutbox(true);
    try {
      const items = await fetchEmailOutboxAdmin();
      setOutbox(items);
    } catch {
      /* outbox may be empty or rules not yet deployed */
    } finally {
      setLoadingOutbox(false);
    }
  };

  useEffect(() => {
    void loadOutbox();
  }, []);

  const handleRetryOutboxItem = async (item: EmailOutboxRecord) => {
    setRetryingMailKey(item.dedupeKey);
    try {
      const idToken = await getIdToken();
      const matchedOrder = item.orderId ? orders.find((o) => o.id === item.orderId) : undefined;
      const res = await queueAndSendTransactionalEmail({
        idToken,
        dedupeKey: item.dedupeKey,
        type: item.type,
        to: item.to,
        userId: item.userId,
        orderId: item.orderId,
        orderNumber: matchedOrder?.orderNumber,
        paymentId: item.paymentId,
        amount: matchedOrder?.finalTotal,
        forceRetry: true,
      });
      await loadOutbox();
      showToast(
        res.status === "sent"
          ? `Email sent to ${item.to}.`
          : res.status === "queued_no_provider"
            ? "Still queued — add BREVO_API_KEY or RESEND_API_KEY + EMAIL_FROM in Vercel to send."
            : "Email delivery failed. Check provider settings."
      );
    } finally {
      setRetryingMailKey(null);
    }
  };

  const grouped = useMemo(() => {
    const orderById = new Map<string, AdminOrderRecord>();
    const orderByRzpPayId = new Map<string, AdminOrderRecord>();
    const orderByRzpOrderId = new Map<string, AdminOrderRecord>();

    for (const o of orders) {
      orderById.set(o.id, o);
      if (o.razorpayPaymentId) orderByRzpPayId.set(o.razorpayPaymentId, o);
      if (o.razorpayOrderId) orderByRzpOrderId.set(o.razorpayOrderId, o);
    }

    // Track duplicate successful payment IDs grouped by orderId or razorpayOrderId
    const successPaysByGroup = new Map<string, Set<string>>();
    for (const p of payments) {
      if (p.status !== "Success" || !p.paymentId) continue;
      const groupKey = p.orderId || p.razorpayOrderId;
      if (!groupKey) continue;
      if (!successPaysByGroup.has(groupKey)) successPaysByGroup.set(groupKey, new Set());
      successPaysByGroup.get(groupKey)!.add(p.paymentId);
    }

    const unlinkedSuccess: RecoveryRowItem[] = [];
    const pending: RecoveryRowItem[] = [];
    const failed: RecoveryRowItem[] = [];
    const recovered: RecoveryRowItem[] = [];
    const duplicates: RecoveryRowItem[] = [];
    const refunds: RecoveryRowItem[] = [];

    const seenPendingOrders = new Set<string>();
    const seenFailedOrders = new Set<string>();
    const seenRefundOrders = new Set<string>();
    const seenDuplicatePayIds = new Set<string>();

    // 1. Scan payments
    for (const p of payments) {
      const linkedOrder =
        (p.orderId ? orderById.get(p.orderId) : undefined) ||
        (p.paymentId ? orderByRzpPayId.get(p.paymentId) : undefined) ||
        (p.razorpayOrderId ? orderByRzpOrderId.get(p.razorpayOrderId) : undefined);

      const isConfirmedOrder =
        linkedOrder &&
        (linkedOrder.orderStatus === "confirmed" ||
          linkedOrder.paymentStatus === "Paid" ||
          linkedOrder.orderStatus === "refund_required" ||
          linkedOrder.orderStatus === "refunded");

      // Category 1: Successful payment without confirmed order
      if (p.status === "Success" && p.mode !== "cod" && !isConfirmedOrder) {
        unlinkedSuccess.push({
          key: `unlinked-${p.id}`,
          category: "unlinked_success",
          title: p.paymentId || p.id,
          subtitle: `${p.customerName || "Customer"}${p.customerEmail ? ` · ${p.customerEmail}` : ""}`,
          referenceId: p.razorpayOrderId || p.orderNumber || p.id,
          amount: p.amount || 0,
          statusLabel: linkedOrder ? "Pending order linked" : "No order linked",
          statusTone: "warning",
          detailText: linkedOrder
            ? `Order ${linkedOrder.orderNumber} is still ${linkedOrder.orderStatus || "awaiting_payment"}. Confirm atomically to deduct stock once.`
            : "Payment captured by Razorpay without a linked confirmed order.",
          dateIso: p.createdAt,
          order: linkedOrder,
          payment: p,
          canConfirmOrder: Boolean(
            linkedOrder &&
              linkedOrder.orderStatus === "awaiting_payment" &&
              p.rawGatewayStatus === "captured" &&
              p.paymentId &&
              p.razorpayOrderId
          ),
          canOpenRecoverModal: !linkedOrder,
          canIssueRefund: Boolean(p.paymentId && p.refundStatus !== "processed"),
        });
      }

      // Category 2: Pending online payments
      if (p.status === "Pending" && p.mode !== "cod") {
        if (linkedOrder) seenPendingOrders.add(linkedOrder.id);
        pending.push({
          key: `pending-pay-${p.id}`,
          category: "pending",
          title: p.paymentId || p.id,
          subtitle: `${p.customerName || "Customer"}${linkedOrder ? ` · ${linkedOrder.orderNumber}` : ""}`,
          referenceId: p.razorpayOrderId || p.id,
          amount: p.amount || 0,
          statusLabel: "Pending",
          statusTone: "pending",
          detailText: `${formatPaymentMethodDisplay({
            method: p.method,
            paymentMethodDetail: p.paymentMethodDetail,
            methodProvider: p.methodProvider,
          })} · Last gateway status: ${(p.rawGatewayStatus || "created").replace(/_/g, " ")}`,
          dateIso: p.updatedAt || p.createdAt,
          order: linkedOrder,
          payment: p,
          canOpenRecoverModal: Boolean(p.paymentId && !linkedOrder),
        });
      }

      // Category 3: Failed payments
      if (p.status === "Failed") {
        if (linkedOrder) seenFailedOrders.add(linkedOrder.id);
        failed.push({
          key: `failed-pay-${p.id}`,
          category: "failed",
          title: p.paymentId || p.id,
          subtitle: `${p.customerName || "Customer"}${linkedOrder ? ` · ${linkedOrder.orderNumber}` : ""}`,
          referenceId: p.razorpayOrderId || p.id,
          amount: p.amount || 0,
          statusLabel: "Failed",
          statusTone: "failed",
          detailText: p.failureReason || "Gateway declined or payment was cancelled.",
          dateIso: p.updatedAt || p.createdAt,
          order: linkedOrder,
          payment: p,
        });
      }

      // Category 5: Duplicate payments
      const groupKey = p.orderId || p.razorpayOrderId;
      const isGroupDup = Boolean(
        groupKey && p.status === "Success" && (successPaysByGroup.get(groupKey)?.size || 0) > 1
      );
      if (p.isDuplicate === true || isGroupDup) {
        if (p.paymentId) seenDuplicatePayIds.add(p.paymentId);
        duplicates.push({
          key: `dup-pay-${p.id}`,
          category: "duplicates",
          title: p.paymentId || p.id,
          subtitle: `${p.customerName || "Customer"}${linkedOrder ? ` · ${linkedOrder.orderNumber}` : ""}`,
          referenceId: p.razorpayOrderId || p.orderId || p.id,
          amount: p.amount || 0,
          statusLabel: p.refundStatus === "processed" ? "Refunded" : "Duplicate",
          statusTone: p.refundStatus === "processed" ? "success" : "warning",
          detailText:
            linkedOrder && linkedOrder.razorpayPaymentId && linkedOrder.razorpayPaymentId !== p.paymentId
              ? `Order ${linkedOrder.orderNumber} is already paid via ${linkedOrder.razorpayPaymentId}. Refund this extra payment.`
              : "Multiple successful payments detected for the same order reference.",
          dateIso: p.createdAt,
          order: linkedOrder,
          payment: p,
          canIssueRefund: Boolean(
            p.paymentId &&
              p.refundStatus !== "processed" &&
              (!linkedOrder || linkedOrder.razorpayPaymentId !== p.paymentId)
          ),
        });
      }

      // Category 6: Refund-flagged payments
      if (p.refundStatus === "pending" || p.refundStatus === "processed") {
        if (linkedOrder) seenRefundOrders.add(linkedOrder.id);
        refunds.push({
          key: `refund-pay-${p.id}`,
          category: "refunds",
          title: p.refundId || p.paymentId || p.id,
          subtitle: `${p.customerName || "Customer"}${linkedOrder ? ` · ${linkedOrder.orderNumber}` : ""}`,
          referenceId: p.paymentId || p.id,
          amount: p.refundAmount || p.amount || 0,
          statusLabel: p.refundStatus === "processed" ? "Refunded" : "Refund pending",
          statusTone: p.refundStatus === "processed" ? "success" : "warning",
          detailText: p.refundReason || "Flagged for refund processing.",
          dateIso: p.refundedAt || p.updatedAt || p.createdAt,
          order: linkedOrder,
          payment: p,
          canIssueRefund: Boolean(p.paymentId && p.refundStatus !== "processed"),
        });
      }
    }

    // 2. Scan orders for items not already represented by payments
    for (const o of orders) {
      if (o.orderStatus === "awaiting_payment" && !seenPendingOrders.has(o.id)) {
        pending.push({
          key: `pending-ord-${o.id}`,
          category: "pending",
          title: o.orderNumber,
          subtitle: `${o.address.firstName} ${o.address.lastName} · ${o.email}`,
          referenceId: o.razorpayOrderId || o.id,
          amount: o.finalTotal || 0,
          statusLabel: "Awaiting payment",
          statusTone: "pending",
          detailText: `${o.items.length} item(s) · Stock not deducted yet.`,
          dateIso: o.updatedAt || o.createdAt,
          order: o,
        });
      }

      if (o.paymentStatus === "Payment Failed" && !seenFailedOrders.has(o.id)) {
        failed.push({
          key: `failed-ord-${o.id}`,
          category: "failed",
          title: o.orderNumber,
          subtitle: `${o.address.firstName} ${o.address.lastName} · ${o.email}`,
          referenceId: o.razorpayPaymentId || o.razorpayOrderId || o.id,
          amount: o.finalTotal || 0,
          statusLabel: "Payment Failed",
          statusTone: "failed",
          detailText: "Payment failed before confirmation. Order remains unconfirmed.",
          dateIso: o.updatedAt || o.createdAt,
          order: o,
        });
      }

      if (o.recoveredFromPayment) {
        recovered.push({
          key: `recovered-ord-${o.id}`,
          category: "recovered",
          title: o.orderNumber,
          subtitle: `${o.address.firstName} ${o.address.lastName} · ${o.email}`,
          referenceId: o.razorpayPaymentId || o.razorpayOrderId || o.id,
          amount: o.finalTotal || 0,
          statusLabel: "Recovered",
          statusTone: "success",
          detailText:
            o.recoveryReason || "Order recovered automatically from verified Razorpay payment.",
          dateIso: o.recoveredAt || o.updatedAt || o.createdAt,
          order: o,
        });
      }

      if (Array.isArray(o.duplicatePaymentIds) && o.duplicatePaymentIds.length > 0) {
        for (const dupId of o.duplicatePaymentIds) {
          if (seenDuplicatePayIds.has(dupId)) continue;
          duplicates.push({
            key: `dup-ord-${o.id}-${dupId}`,
            category: "duplicates",
            title: dupId,
            subtitle: `${o.orderNumber} · ${o.email}`,
            referenceId: o.razorpayPaymentId || o.orderNumber,
            amount: o.finalTotal || 0,
            statusLabel: "Duplicate detected",
            statusTone: "warning",
            detailText: `Extra payment received for order ${o.orderNumber} (primary payment: ${o.razorpayPaymentId || "n/a"}).`,
            dateIso: o.updatedAt || o.createdAt,
            order: o,
            canIssueRefund: true,
          });
        }
      }

      const isRefundOrder =
        o.orderStatus === "refund_required" ||
        o.orderStatus === "refunded" ||
        o.paymentStatus === "Refund Required" ||
        o.paymentStatus === "Refunded";
      if (isRefundOrder && !seenRefundOrders.has(o.id)) {
        const isDone = o.orderStatus === "refunded" || o.paymentStatus === "Refunded";
        refunds.push({
          key: `refund-ord-${o.id}`,
          category: "refunds",
          title: o.orderNumber,
          subtitle: `${o.address.firstName} ${o.address.lastName} · ${o.email}`,
          referenceId: o.refundId || o.razorpayPaymentId || o.id,
          amount: o.refundAmount || o.finalTotal || 0,
          statusLabel: isDone ? "Refunded" : "Refund Required",
          statusTone: isDone ? "success" : "warning",
          detailText:
            o.refundReason ||
            (isDone
              ? `Refund processed${o.refundId ? ` (${o.refundId})` : ""}.`
              : "Captured payment cannot be fulfilled. Issue a refund via Razorpay."),
          dateIso: o.refundedAt || o.updatedAt || o.createdAt,
          order: o,
          canIssueRefund: Boolean(o.razorpayPaymentId && !isDone),
        });
      }
    }

    return {
      unlinked_success: unlinkedSuccess,
      pending,
      failed,
      recovered,
      duplicates,
      refunds,
    } satisfies Record<RecoveryCategoryKey, RecoveryRowItem[]>;
  }, [payments, orders]);

  const activeItems = grouped[activeCategory] || [];

  const handleRunReconciliation = async () => {
    if (reconcilingBatch) return;

    const batchTargets: Array<{
      orderId?: string;
      paymentId?: string;
      razorpayOrderId?: string;
      attemptId?: string;
    }> = [];
    const seen = new Set<string>();

    // Prioritize awaiting_payment orders with Razorpay IDs
    for (const o of orders) {
      if (o.orderStatus !== "awaiting_payment" || o.paymentMethod === "cod") continue;
      if (!o.razorpayPaymentId && !o.razorpayOrderId) continue;
      const key = o.razorpayPaymentId || o.razorpayOrderId || o.id;
      if (seen.has(key)) continue;
      seen.add(key);
      batchTargets.push({
        orderId: o.id,
        paymentId: o.razorpayPaymentId || undefined,
        razorpayOrderId: o.razorpayOrderId || undefined,
      });
      if (batchTargets.length >= 20) break;
    }

    // Add remaining pending online payment attempts
    if (batchTargets.length < 20) {
      for (const p of payments) {
        if (p.status !== "Pending" || p.mode === "cod") continue;
        if (!p.paymentId && !p.razorpayOrderId) continue;
        const key = p.paymentId || p.razorpayOrderId || p.id;
        if (seen.has(key)) continue;
        seen.add(key);
        batchTargets.push({
          orderId: p.orderId || undefined,
          paymentId: p.paymentId || undefined,
          razorpayOrderId: p.razorpayOrderId || undefined,
          attemptId: p.id,
        });
        if (batchTargets.length >= 20) break;
      }
    }

    if (batchTargets.length === 0) {
      showToast("No pending online orders or payments need reconciliation.");
      return;
    }

    setReconcilingBatch(true);
    setLastBatchSummary(null);
    try {
      const idToken = await getIdToken();
      const resp = await runBatchReconcileApi(
        idToken,
        batchTargets.map(({ orderId, paymentId, razorpayOrderId }) => ({
          orderId,
          paymentId,
          razorpayOrderId,
        }))
      );

      let confirmedCount = 0;
      let refundFlagCount = 0;
      let failedCount = 0;
      let duplicateCount = 0;

      for (const result of resp.results) {
        const matchedOrder =
          (result.orderId ? orders.find((o) => o.id === result.orderId) : undefined) ||
          (result.razorpayOrderId
            ? orders.find((o) => o.razorpayOrderId === result.razorpayOrderId)
            : undefined);
        const matchedPayment =
          (result.paymentId ? payments.find((p) => p.paymentId === result.paymentId) : undefined) ||
          (result.razorpayOrderId
            ? payments.find(
                (p) => p.razorpayOrderId === result.razorpayOrderId && p.status === "Pending"
              )
            : undefined);

        if (
          result.verified &&
          result.status === "Success" &&
          result.rawGatewayStatus === "captured" &&
          result.paymentId
        ) {
          const handledServerSide = Boolean(result.serverOrderOutcome);
          if (matchedPayment) {
            if (!handledServerSide) {
              await updatePaymentAttemptOutcome(matchedPayment.id, {
                paymentId: result.paymentId,
                method: result.method || matchedPayment.method,
                paymentMethodDetail:
                  result.paymentMethodDetail || matchedPayment.paymentMethodDetail || "",
                methodProvider: result.methodProvider || matchedPayment.methodProvider || "",
                transactionRef: result.transactionRef || matchedPayment.transactionRef || "",
                status: "Success",
                rawGatewayStatus: result.rawGatewayStatus,
                verificationSource: "razorpay_status_check",
                verified: true,
                mode: result.mode || matchedPayment.mode,
              }).catch(() => undefined);
            }
            onPaymentMutated?.({
              ...matchedPayment,
              paymentId: result.paymentId,
              status: "Success",
              rawGatewayStatus: result.rawGatewayStatus,
              verified: true,
              mode: result.mode || matchedPayment.mode,
              updatedAt: new Date().toISOString(),
            });
          }

          if (result.serverOrderOutcome === "duplicate_payment_recorded") {
            duplicateCount += 1;
            continue;
          }

          if (matchedOrder) {
            if (result.serverOrderOutcome === "order_confirmed_by_webhook") {
              confirmedCount += 1;
              onOrderMutated?.({
                ...matchedOrder,
                orderStatus: "confirmed",
                paymentStatus: "Paid",
                razorpayPaymentId: result.paymentId,
                razorpayOrderId: result.razorpayOrderId || matchedOrder.razorpayOrderId,
                updatedAt: new Date().toISOString(),
              });
              continue;
            }
            if (
              result.serverOrderOutcome === "flagged_refund_stock_unavailable" ||
              result.serverOrderOutcome === "flagged_refund_amount_mismatch"
            ) {
              refundFlagCount += 1;
              onOrderMutated?.({
                ...matchedOrder,
                orderStatus: "refund_required",
                paymentStatus: "Refund Required",
                razorpayPaymentId: result.paymentId,
                updatedAt: new Date().toISOString(),
              });
              continue;
            }
            if (
              (matchedOrder.orderStatus === "confirmed" || matchedOrder.paymentStatus === "Paid") &&
              matchedOrder.razorpayPaymentId &&
              matchedOrder.razorpayPaymentId !== result.paymentId
            ) {
              duplicateCount += 1;
              continue;
            }
            if (matchedOrder.orderStatus === "awaiting_payment") {
              const confirmRes = await confirmOrderFromAdminRecovery({
                orderId: matchedOrder.id,
                razorpayOrderId: result.razorpayOrderId || matchedOrder.razorpayOrderId || "",
                razorpayPaymentId: result.paymentId,
                razorpayMode: result.mode || "test",
                recoveryReason: "Recovered via Admin batch reconciliation.",
              });
              onOrderMutated?.(confirmRes.order);
              if (confirmRes.outcome === "confirmed") confirmedCount += 1;
              else if (confirmRes.outcome === "refund_required") refundFlagCount += 1;
            }
          }
        } else if (result.status === "Failed") {
          failedCount += 1;
          if (matchedPayment && matchedPayment.status === "Pending") {
            if (!result.serverOrderOutcome) {
              await updatePaymentAttemptOutcome(matchedPayment.id, {
                paymentId: result.paymentId || matchedPayment.paymentId,
                status: "Failed",
                rawGatewayStatus: "failed",
                failureReason: result.failureReason || "Gateway reported payment failure.",
                failureCode: result.failureCode || "",
                verificationSource: "razorpay_status_check",
                verified: false,
              }).catch(() => undefined);
            }
            onPaymentMutated?.({
              ...matchedPayment,
              paymentId: result.paymentId || matchedPayment.paymentId,
              status: "Failed",
              rawGatewayStatus: "failed",
              failureReason: result.failureReason || "Gateway reported payment failure.",
              verified: false,
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }

      const summary = `Checked ${resp.checked} pending item${resp.checked === 1 ? "" : "s"}: ${confirmedCount} recovered, ${refundFlagCount} refund-required, ${failedCount} failed${duplicateCount > 0 ? `, ${duplicateCount} duplicate` : ""}.`;
      setLastBatchSummary(summary);
      showToast(summary);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not run reconciliation right now.";
      setLastBatchSummary(msg);
      showToast(msg);
    } finally {
      setReconcilingBatch(false);
    }
  };

  const handleDirectConfirm = async (item: RecoveryRowItem) => {
    if (!item.order || !item.payment?.paymentId || !item.payment?.razorpayOrderId) return;
    setConfirmingKey(item.key);
    try {
      const res = await confirmOrderFromAdminRecovery({
        orderId: item.order.id,
        razorpayOrderId: item.payment.razorpayOrderId,
        razorpayPaymentId: item.payment.paymentId,
        razorpayMode: item.payment.mode === "live" ? "live" : "test",
        recoveryReason: "Confirmed via Admin Recovery & Refunds queue.",
      });
      onOrderMutated?.(res.order);
      if (res.outcome === "confirmed") {
        const idToken = await getIdToken().catch(() => "");
        if (idToken && res.order.email) {
          void queueAndSendTransactionalEmail({
            idToken,
            dedupeKey: `order-confirm-${res.order.id}`,
            type: "order_confirmation",
            to: res.order.email,
            userId: res.order.userId,
            orderId: res.order.id,
            orderNumber: res.order.orderNumber,
            paymentId: item.payment.paymentId,
            amount: res.order.finalTotal,
          }).then(() => loadOutbox()).catch(() => undefined);
        }
        showToast(`Order ${res.order.orderNumber} recovered and confirmed!`);
      } else if (res.outcome === "refund_required") {
        showToast(`Stock unavailable — ${res.order.orderNumber} flagged for refund.`);
      } else {
        showToast(`Order ${res.order.orderNumber} was already confirmed.`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not confirm pending order.");
    } finally {
      setConfirmingKey(null);
    }
  };

  return (
    <div className="admin-dash-stack">
      <div className="admin-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-bold text-[#26231B] mb-0.5">
              Recovery, Duplicates &amp; Refunds
            </h2>
            <p className="text-sm text-[#6B6558] mb-0">
              Monitor captured payments without orders, run live Razorpay reconciliation, and issue verified refunds safely.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="acct-btn acct-btn-outline"
              onClick={() => onOpenRecoverModal()}
            >
              <span>Recover by Payment ID</span>
            </button>
            <button
              type="button"
              className="acct-btn acct-btn-dark"
              disabled={reconcilingBatch}
              onClick={() => void handleRunReconciliation()}
            >
              {reconcilingBatch ? (
                <Loader2 size={14} className="admin-spin" aria-hidden="true" />
              ) : (
                <RefreshCw size={14} aria-hidden="true" />
              )}
              <span>{reconcilingBatch ? "Reconciling…" : "Run Reconciliation Now"}</span>
            </button>
          </div>
        </div>

        {lastBatchSummary && (
          <div className="mb-4 rounded-lg border border-[#E5DEC9] bg-[#FAF8F2] px-3.5 py-2.5 text-sm text-[#26231B]">
            {lastBatchSummary}
          </div>
        )}

        {/* 6 Category Filter Cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CATEGORY_META.map((meta) => {
            const Icon = meta.icon;
            const list = grouped[meta.key];
            const totalAmt = list.reduce((sum, item) => sum + (item.amount || 0), 0);
            const isActive = activeCategory === meta.key;
            const iconCls =
              meta.tone === "success"
                ? "admin-pay-icon-success"
                : meta.tone === "pending"
                  ? "admin-pay-icon-pending"
                  : meta.tone === "alert"
                    ? "is-alert"
                    : "";
            return (
              <button
                key={meta.key}
                type="button"
                className={`admin-kpi-card admin-pay-kpi-btn${isActive ? " is-active" : ""}`}
                onClick={() => setActiveCategory(meta.key)}
              >
                <div className="admin-kpi-top">
                  <span className="admin-kpi-label">{meta.label}</span>
                  <span className={`admin-kpi-icon ${iconCls}`}>
                    <Icon size={16} aria-hidden="true" />
                  </span>
                </div>
                <div className="admin-kpi-bottom">
                  <strong className="admin-kpi-value tabular-nums">{list.length}</strong>
                  <span className="admin-kpi-note tabular-nums">
                    {list.length > 0 ? formatPrice(totalAmt) : meta.shortNote}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Category Table */}
      <div className="admin-panel">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-base font-bold text-[#26231B] mb-0">
            {CATEGORY_META.find((m) => m.key === activeCategory)?.label} ({activeItems.length})
          </h3>
        </div>

        {activeItems.length === 0 ? (
          <div className="admin-empty-compact">
            <CheckCircle2 size={26} strokeWidth={1.6} aria-hidden="true" />
            <p className="mb-0">No items in this category right now.</p>
          </div>
        ) : (
          <div className="admin-pay-table-wrap">
            <table className="admin-pay-table">
              <thead>
                <tr>
                  <th scope="col">Reference</th>
                  <th scope="col">Customer / Order</th>
                  <th scope="col">Details</th>
                  <th scope="col" className="text-right">Amount</th>
                  <th scope="col">Status</th>
                  <th scope="col">Updated</th>
                  <th scope="col" className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {activeItems.map((item) => {
                  const toneCls =
                    item.statusTone === "success"
                      ? "is-success"
                      : item.statusTone === "failed"
                        ? "is-failed"
                        : "is-pending";
                  return (
                    <tr key={item.key} className="admin-pay-row">
                      <td className="tabular-nums">
                        <div className="admin-pay-primary">{item.title}</div>
                        <div className="admin-pay-secondary">{item.referenceId}</div>
                      </td>
                      <td>
                        <div className="admin-pay-primary">{item.subtitle}</div>
                        {item.order && (
                          <div className="admin-pay-secondary tabular-nums">
                            {item.order.orderNumber}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="text-xs text-[#4F4A3E] max-w-[300px] leading-snug">
                          {item.detailText}
                        </div>
                      </td>
                      <td className="text-right tabular-nums">
                        <strong className="admin-pay-amount">{formatPrice(item.amount)}</strong>
                      </td>
                      <td>
                        <span className={`admin-pay-status ${toneCls}`}>
                          {item.statusTone === "success" ? (
                            <CheckCircle2 size={13} aria-hidden="true" />
                          ) : item.statusTone === "failed" ? (
                            <XCircle size={13} aria-hidden="true" />
                          ) : (
                            <AlertTriangle size={13} aria-hidden="true" />
                          )}
                          <span>{item.statusLabel}</span>
                        </span>
                      </td>
                      <td className="tabular-nums">
                        <div className="admin-pay-secondary">
                          {formatCompactDate(item.dateIso)}
                        </div>
                      </td>
                      <td className="text-right">
                        <div className="admin-pay-row-actions">
                          {item.canConfirmOrder && (
                            <button
                              type="button"
                              className="acct-btn acct-btn-dark admin-pay-inline-btn"
                              disabled={confirmingKey === item.key}
                              onClick={() => void handleDirectConfirm(item)}
                            >
                              {confirmingKey === item.key ? (
                                <Loader2 size={13} className="admin-spin" aria-hidden="true" />
                              ) : (
                                <ShieldCheck size={13} aria-hidden="true" />
                              )}
                              <span>Recover &amp; Confirm</span>
                            </button>
                          )}
                          {item.canOpenRecoverModal && item.payment && (
                            <button
                              type="button"
                              className="acct-btn acct-btn-dark admin-pay-inline-btn"
                              onClick={() =>
                                onOpenRecoverModal(item.payment!.paymentId, item.payment!.id)
                              }
                            >
                              <span>Recover Order</span>
                            </button>
                          )}
                          {item.canIssueRefund && (
                            <button
                              type="button"
                              className="acct-btn acct-btn-outline admin-pay-inline-btn"
                              onClick={() =>
                                onOpenRefund({ order: item.order, payment: item.payment })
                              }
                            >
                              <RotateCcw size={13} aria-hidden="true" />
                              <span>Issue Refund</span>
                            </button>
                          )}
                          {item.order && onSelectOrder && (
                            <button
                              type="button"
                              className="acct-btn acct-btn-outline admin-pay-inline-btn"
                              onClick={() => onSelectOrder(item.order!)}
                            >
                              Order
                            </button>
                          )}
                          {item.payment && (
                            <button
                              type="button"
                              className="acct-btn acct-btn-outline admin-pay-inline-btn"
                              onClick={() => onSelectPayment(item.payment!)}
                            >
                              Payment
                            </button>
                          )}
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

      {/* Spark-Compatible Email Notification Queue */}
      <div className="admin-panel">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#26231B] mb-0 flex items-center gap-2">
              <Mail size={16} aria-hidden="true" />
              <span>Email Notification Queue ({outbox.length})</span>
            </h3>
            <p className="text-xs text-[#6B6558] mb-0">
              Deduplicated Firestore queue (₹0). Configure free-tier BREVO_API_KEY (300/day) or RESEND_API_KEY (100/day) + EMAIL_FROM in Vercel to dispatch automatically.
            </p>
          </div>
          <button
            type="button"
            className="acct-btn acct-btn-outline admin-pay-inline-btn"
            disabled={loadingOutbox}
            onClick={() => void loadOutbox()}
          >
            <RefreshCw size={13} className={loadingOutbox ? "admin-spin" : ""} aria-hidden="true" />
            <span>Refresh queue</span>
          </button>
        </div>

        {outbox.length === 0 ? (
          <p className="text-xs text-[#6B6558] mb-0">No notification records in queue yet.</p>
        ) : (
          <div className="admin-pay-table-wrap">
            <table className="admin-pay-table">
              <thead>
                <tr>
                  <th scope="col">Recipient</th>
                  <th scope="col">Subject</th>
                  <th scope="col">Status</th>
                  <th scope="col">Date</th>
                  <th scope="col" className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {outbox.slice(0, 15).map((mail) => (
                  <tr key={mail.dedupeKey} className="admin-pay-row">
                    <td>
                      <div className="admin-pay-primary">{mail.to}</div>
                      <div className="admin-pay-secondary tabular-nums">{mail.dedupeKey}</div>
                    </td>
                    <td>
                      <div className="text-xs text-[#26231B]">{mail.subject}</div>
                      {mail.error && (
                        <div className="text-xs text-red-700 mt-0.5">{mail.error}</div>
                      )}
                    </td>
                    <td>
                      <span
                        className={`admin-pay-status ${
                          mail.status === "sent"
                            ? "is-success"
                            : mail.status === "failed"
                              ? "is-failed"
                              : "is-pending"
                        }`}
                      >
                        <span>
                          {mail.status === "sent"
                            ? "Sent"
                            : mail.status === "failed"
                              ? "Failed"
                              : "Queued"}
                        </span>
                      </span>
                    </td>
                    <td className="tabular-nums">
                      <div className="admin-pay-secondary">{formatCompactDate(mail.createdAt)}</div>
                    </td>
                    <td className="text-right">
                      {mail.status !== "sent" && (
                        <button
                          type="button"
                          className="acct-btn acct-btn-outline admin-pay-inline-btn"
                          disabled={retryingMailKey === mail.dedupeKey}
                          onClick={() => void handleRetryOutboxItem(mail)}
                        >
                          {retryingMailKey === mail.dedupeKey ? (
                            <Loader2 size={13} className="admin-spin" aria-hidden="true" />
                          ) : (
                            <RefreshCw size={13} aria-hidden="true" />
                          )}
                          <span>Retry</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
