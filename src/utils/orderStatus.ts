import type {
  DeliveryStatus,
  OrderLifecycleStatus,
  PaymentMethod,
  PaymentStatus,
} from "../../shared/shippingTypes";

export const PAYMENT_EXPIRY_WINDOW_MS = 15 * 60 * 1000;

export interface OrderStateInput {
  paymentMethod?: PaymentMethod;
  paymentStatus?: PaymentStatus;
  orderStatus?: OrderLifecycleStatus;
  deliveryStatus: DeliveryStatus;
  stockDeducted?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type OrderStateKind =
  | "failed"
  | "cancelled"
  | "expired"
  | "awaiting_payment"
  | "refund_required"
  | "refunded"
  | "confirmed";

export interface OrderDisplayInfo {
  kind: OrderStateKind;
  isConfirmed: boolean;
  isFailedOrCancelled: boolean;
  isUnpaidOrFailed: boolean;
  label: string;
  adminLabel: string;
  adminBadgeClass: "is-sage" | "is-amber" | "is-neutral" | "is-alert";
  customerNote?: string;
  adminNote?: string;
}

function parseTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Returns true strictly as a display & retry-eligibility signal when a prepaid
 * draft has remained unpaid past the payment window (15 minutes).
 * Never mutates Firestore or treats a browser timeout as Paid or Failed.
 */
export function isPrepaidPaymentExpired(order: OrderStateInput, nowMs = Date.now()): boolean {
  if (order.paymentMethod !== "prepaid") return false;
  if (order.orderStatus !== "awaiting_payment" && order.paymentStatus !== "Pending Payment") {
    return false;
  }
  if (order.orderStatus === "confirmed" || order.paymentStatus === "Paid") return false;
  if (order.paymentStatus === "Payment Failed" || order.orderStatus === "cancelled") return false;
  if (order.orderStatus === "refund_required" || order.orderStatus === "refunded") return false;

  const lastActivityMs = Math.max(parseTimestampMs(order.updatedAt), parseTimestampMs(order.createdAt));
  if (!lastActivityMs) return false;
  return nowMs - lastActivityMs >= PAYMENT_EXPIRY_WINDOW_MS;
}

/**
 * Returns true when a customer can safely click "Retry Payment" on an existing
 * prepaid order (without creating a duplicate order or deducting stock early).
 */
export function canRetryOrderPayment(order: OrderStateInput): boolean {
  if (order.paymentMethod !== "prepaid") return false;
  if (order.stockDeducted === true) return false;
  if (order.orderStatus === "confirmed" || order.paymentStatus === "Paid") return false;
  if (
    order.orderStatus === "refund_required" ||
    order.paymentStatus === "Refund Required" ||
    order.orderStatus === "refunded" ||
    order.paymentStatus === "Refunded"
  ) {
    return false;
  }
  return (
    order.orderStatus === "awaiting_payment" ||
    order.paymentStatus === "Pending Payment" ||
    order.paymentStatus === "Payment Failed" ||
    order.orderStatus === "cancelled"
  );
}

/**
 * Single source of truth for interpreting order confirmation, payment, and
 * fulfillment status across Customer Account, Admin Dashboard, KPIs, and Orders Modal.
 * Never treats a draft, unpaid, expired, failed, cancelled, or refunded order as
 * "Order Placed" or counts it toward revenue.
 */
export function getOrderLifecycleInfo(order: OrderStateInput, nowMs = Date.now()): OrderDisplayInfo {
  if (order.paymentStatus === "Payment Failed") {
    return {
      kind: "failed",
      isConfirmed: false,
      isFailedOrCancelled: true,
      isUnpaidOrFailed: true,
      label: "Payment Failed",
      adminLabel: "Payment Failed",
      adminBadgeClass: "is-alert",
      customerNote:
        "Payment was not completed. No stock was reserved and this order was not placed. If any amount was debited, Razorpay refunds it automatically within 5–7 working days. You can safely retry payment below.",
      adminNote:
        "Payment failed at Razorpay. No order was confirmed, no stock was deducted, no confirmation email was sent, and this amount is excluded from revenue.",
    };
  }

  if (order.orderStatus === "cancelled") {
    return {
      kind: "cancelled",
      isConfirmed: false,
      isFailedOrCancelled: true,
      isUnpaidOrFailed: true,
      label: "Cancelled",
      adminLabel: "Cancelled",
      adminBadgeClass: "is-alert",
      customerNote:
        "This order was cancelled and no stock was reserved. You can retry payment if items are still in stock.",
      adminNote:
        "This order is cancelled. No stock was deducted and it is excluded from revenue.",
    };
  }

  if (
    order.paymentMethod === "prepaid" &&
    (order.orderStatus === "awaiting_payment" || order.paymentStatus === "Pending Payment")
  ) {
    if (isPrepaidPaymentExpired(order, nowMs)) {
      return {
        kind: "expired",
        isConfirmed: false,
        isFailedOrCancelled: false,
        isUnpaidOrFailed: true,
        label: "Payment Expired",
        adminLabel: "Payment Expired",
        adminBadgeClass: "is-amber",
        customerNote:
          "The payment window expired before confirmation. No stock has been deducted. Check status if you already paid, or retry payment safely without creating a duplicate order.",
        adminNote:
          "Prepaid draft stayed unpaid past the 15-minute payment window. Stock has not been deducted and this amount is excluded from revenue. Late webhooks or customer retry can still confirm it safely.",
      };
    }

    return {
      kind: "awaiting_payment",
      isConfirmed: false,
      isFailedOrCancelled: false,
      isUnpaidOrFailed: true,
      label: "Awaiting Payment",
      adminLabel: "Awaiting Payment",
      adminBadgeClass: "is-amber",
      customerNote:
        "Payment has not been confirmed yet. If you left the Razorpay window or already paid via UPI, check status below or retry payment safely. No stock has been deducted.",
      adminNote:
        "Prepaid draft awaiting verified payment from Razorpay. Stock has not been deducted and this amount is excluded from revenue.",
    };
  }

  if (order.orderStatus === "refund_required" || order.paymentStatus === "Refund Required") {
    return {
      kind: "refund_required",
      isConfirmed: false,
      isFailedOrCancelled: false,
      isUnpaidOrFailed: false,
      label: "Refund Required",
      adminLabel: "Refund Required",
      adminBadgeClass: "is-amber",
      customerNote:
        "Payment was received, but an item became unavailable. A refund has been queued.",
      adminNote:
        "Flagged for refund review. Excluded from net confirmed order revenue.",
    };
  }

  if (order.orderStatus === "refunded" || order.paymentStatus === "Refunded") {
    return {
      kind: "refunded",
      isConfirmed: false,
      isFailedOrCancelled: false,
      isUnpaidOrFailed: false,
      label: "Refunded",
      adminLabel: "Refunded",
      adminBadgeClass: "is-neutral",
      customerNote: "This order has been refunded.",
      adminNote: "This order has been refunded and is excluded from revenue.",
    };
  }

  const badgeClass =
    order.deliveryStatus === "Delivered"
      ? "is-sage"
      : order.deliveryStatus === "Dispatched" || order.deliveryStatus === "Out for Delivery"
        ? "is-neutral"
        : "is-amber";

  return {
    kind: "confirmed",
    isConfirmed: true,
    isFailedOrCancelled: false,
    isUnpaidOrFailed: false,
    label: order.deliveryStatus,
    adminLabel: order.deliveryStatus,
    adminBadgeClass: badgeClass,
  };
}

export function isConfirmedRevenueOrder(order: OrderStateInput): boolean {
  return getOrderLifecycleInfo(order).isConfirmed;
}

export function deriveOrderLifecycleFromPaymentStatus(
  paymentStatus: PaymentStatus
): OrderLifecycleStatus {
  switch (paymentStatus) {
    case "Payment Failed":
      return "cancelled";
    case "Pending Payment":
      return "awaiting_payment";
    case "Refund Required":
      return "refund_required";
    case "Refunded":
      return "refunded";
    case "Paid":
    case "COD Due":
    default:
      return "confirmed";
  }
}
