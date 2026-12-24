export type RecoveryOrderStatus =
  | "awaiting_payment"
  | "confirmed"
  | "cancelled"
  | "refund_required"
  | "refunded";

export type RefundStatus = "none" | "pending" | "processed" | "failed";

export interface StockCheckLine {
  id: string;
  name: string;
  qty: number;
  availableStock: number;
  isAvailable: boolean;
}

export interface RecoveryOrderSnapshot {
  id: string;
  paymentMethod: "prepaid" | "cod";
  paymentStatus: string;
  orderStatus: RecoveryOrderStatus;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  stockDeducted: boolean;
  finalTotal: number;
  duplicatePaymentIds: string[];
  confirmationEmailSent: boolean;
  refundStatus: RefundStatus;
}

export interface VerifiedPaymentSignal {
  paymentId: string;
  razorpayOrderId: string;
  amountInRupees: number;
  rawGatewayStatus: "captured" | "authorized" | "failed" | "created" | "pending" | "refunded";
  verified: boolean;
  source: "razorpay_verified" | "razorpay_webhook" | "razorpay_status_check";
  mode: "test" | "live";
  emailSent?: boolean;
}

export type RecoveryDecisionAction =
  | "confirm_order_and_deduct_stock"
  | "already_confirmed_idempotent"
  | "flag_duplicate_payment_refund"
  | "flag_refund_required_stock"
  | "mark_payment_failed"
  | "keep_awaiting_payment"
  | "reject_unverified"
  | "reject_amount_mismatch"
  | "reject_order_mismatch";

export interface RecoveryDecision {
  action: RecoveryDecisionAction;
  nextOrderStatus: RecoveryOrderStatus;
  nextPaymentStatus: string;
  shouldDeductStock: boolean;
  shouldSendConfirmationEmail: boolean;
  shouldMarkDuplicate: boolean;
  shouldFlagRefund: boolean;
  reason: string;
  shortageItem?: string;
}

export const RZP_PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;
export const RZP_ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;
export const RZP_REFUND_ID_RE = /^rfnd_[A-Za-z0-9]{6,40}$/;

/**
 * Pure, deterministic state-transition evaluator shared by Cloud Functions,
 * client recovery flows, and automated scenario verification tests.
 * Enforces:
 * - Never confirms without server-verified captured/authorized status
 * - Never confirms when order ID or amount mismatches
 * - Never deducts stock twice
 * - Detects duplicate captured payments on an already-confirmed order
 * - Flags refund_required if stock ran out before recovery completed
 * - Never sends duplicate confirmation emails
 */
export function evaluatePaymentRecoveryDecision(
  order: RecoveryOrderSnapshot,
  signal: VerifiedPaymentSignal,
  stockLines: StockCheckLine[]
): RecoveryDecision {
  // 1. Validate gateway status & verification authenticity
  if (signal.rawGatewayStatus === "failed") {
    if (order.orderStatus === "confirmed" || order.paymentStatus === "Paid") {
      return {
        action: "already_confirmed_idempotent",
        nextOrderStatus: order.orderStatus,
        nextPaymentStatus: order.paymentStatus,
        shouldDeductStock: false,
        shouldSendConfirmationEmail: false,
        shouldMarkDuplicate: false,
        shouldFlagRefund: false,
        reason: "Ignoring failed event because order is already confirmed with a captured payment.",
      };
    }
    return {
      action: "mark_payment_failed",
      nextOrderStatus: "awaiting_payment",
      nextPaymentStatus: "Payment Failed",
      shouldDeductStock: false,
      shouldSendConfirmationEmail: false,
      shouldMarkDuplicate: false,
      shouldFlagRefund: false,
      reason: "Gateway reported payment failure; no stock deducted and order not confirmed.",
    };
  }

  if (
    signal.rawGatewayStatus === "created" ||
    signal.rawGatewayStatus === "pending"
  ) {
    return {
      action: "keep_awaiting_payment",
      nextOrderStatus: order.orderStatus,
      nextPaymentStatus: order.paymentStatus,
      shouldDeductStock: false,
      shouldSendConfirmationEmail: false,
      shouldMarkDuplicate: false,
      shouldFlagRefund: false,
      reason: "Payment is still awaiting gateway confirmation.",
    };
  }

  if (signal.rawGatewayStatus === "authorized") {
    return {
      action: "keep_awaiting_payment",
      nextOrderStatus: order.orderStatus,
      nextPaymentStatus: order.paymentStatus,
      shouldDeductStock: false,
      shouldSendConfirmationEmail: false,
      shouldMarkDuplicate: false,
      shouldFlagRefund: false,
      reason: "Payment is authorized by bank/UPI but not yet captured by Razorpay.",
    };
  }

  const isSuccessStatus = signal.verified && signal.rawGatewayStatus === "captured";

  if (!isSuccessStatus || !RZP_PAYMENT_ID_RE.test(signal.paymentId)) {
    return {
      action: "reject_unverified",
      nextOrderStatus: order.orderStatus,
      nextPaymentStatus: order.paymentStatus,
      shouldDeductStock: false,
      shouldSendConfirmationEmail: false,
      shouldMarkDuplicate: false,
      shouldFlagRefund: false,
      reason: "Payment is not server-verified as captured.",
    };
  }

  // 2. Match Razorpay Order ID if bound on the order
  if (
    order.razorpayOrderId &&
    signal.razorpayOrderId &&
    order.razorpayOrderId !== signal.razorpayOrderId &&
    order.orderStatus !== "confirmed"
  ) {
    return {
      action: "reject_order_mismatch",
      nextOrderStatus: order.orderStatus,
      nextPaymentStatus: order.paymentStatus,
      shouldDeductStock: false,
      shouldSendConfirmationEmail: false,
      shouldMarkDuplicate: false,
      shouldFlagRefund: false,
      reason: "Razorpay Order ID does not match the pending order.",
    };
  }

  // 3. Verify amount matches within ₹1 rounding tolerance
  if (
    Number.isFinite(order.finalTotal) &&
    Number.isFinite(signal.amountInRupees) &&
    Math.abs(order.finalTotal - signal.amountInRupees) > 1
  ) {
    return {
      action: "reject_amount_mismatch",
      nextOrderStatus: order.orderStatus,
      nextPaymentStatus: order.paymentStatus,
      shouldDeductStock: false,
      shouldSendConfirmationEmail: false,
      shouldMarkDuplicate: false,
      shouldFlagRefund: true,
      reason: `Captured amount (₹${signal.amountInRupees}) does not match order total (₹${order.finalTotal}).`,
    };
  }

  // 4. Order already confirmed or marked refund_required/refunded
  if (order.orderStatus === "confirmed" || order.paymentStatus === "Paid") {
    if (order.razorpayPaymentId && order.razorpayPaymentId !== signal.paymentId) {
      return {
        action: "flag_duplicate_payment_refund",
        nextOrderStatus: order.orderStatus,
        nextPaymentStatus: order.paymentStatus,
        shouldDeductStock: false,
        shouldSendConfirmationEmail: false,
        shouldMarkDuplicate: true,
        shouldFlagRefund: true,
        reason: `Duplicate captured payment (${signal.paymentId}) detected for order already paid via ${order.razorpayPaymentId}.`,
      };
    }
    return {
      action: "already_confirmed_idempotent",
      nextOrderStatus: "confirmed",
      nextPaymentStatus: "Paid",
      shouldDeductStock: false,
      shouldSendConfirmationEmail: !order.confirmationEmailSent,
      shouldMarkDuplicate: false,
      shouldFlagRefund: false,
      reason: "Order is already confirmed for this payment ID (idempotent no-op).",
    };
  }

  if (order.orderStatus === "refund_required" || order.orderStatus === "refunded") {
    if (order.razorpayPaymentId && order.razorpayPaymentId !== signal.paymentId) {
      return {
        action: "flag_duplicate_payment_refund",
        nextOrderStatus: order.orderStatus,
        nextPaymentStatus: order.paymentStatus,
        shouldDeductStock: false,
        shouldSendConfirmationEmail: false,
        shouldMarkDuplicate: true,
        shouldFlagRefund: true,
        reason: `Additional captured payment (${signal.paymentId}) received on refund-flagged order.`,
      };
    }
    return {
      action: "already_confirmed_idempotent",
      nextOrderStatus: order.orderStatus,
      nextPaymentStatus: order.paymentStatus,
      shouldDeductStock: false,
      shouldSendConfirmationEmail: false,
      shouldMarkDuplicate: false,
      shouldFlagRefund: order.orderStatus === "refund_required",
      reason: "Order is already marked for refund handling.",
    };
  }

  // 5. Verify live inventory before confirming (only if stock hasn't already been deducted)
  if (!order.stockDeducted) {
    for (const line of stockLines) {
      if (!line.isAvailable || line.availableStock < line.qty) {
        return {
          action: "flag_refund_required_stock",
          nextOrderStatus: "refund_required",
          nextPaymentStatus: "Refund Required",
          shouldDeductStock: false,
          shouldSendConfirmationEmail: false,
          shouldMarkDuplicate: false,
          shouldFlagRefund: true,
          shortageItem: line.name,
          reason: `${line.name} became unavailable (needed ${line.qty}, available ${line.availableStock}) before order recovery.`,
        };
      }
    }
  }

  return {
    action: "confirm_order_and_deduct_stock",
    nextOrderStatus: "confirmed",
    nextPaymentStatus: "Paid",
    shouldDeductStock: !order.stockDeducted,
    shouldSendConfirmationEmail: !order.confirmationEmailSent,
    shouldMarkDuplicate: false,
    shouldFlagRefund: false,
    reason: order.stockDeducted
      ? "Verified payment confirmed order (stock was already deducted once)."
      : "Verified payment confirmed pending order and deducted stock atomically.",
  };
}
