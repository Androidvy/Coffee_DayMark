import type {
  DeliveryStatus,
  OrderLifecycleStatus,
  PaymentMethod,
  PaymentStatus,
} from "../../shared/shippingTypes";

export interface OrderStateInput {
  paymentMethod?: PaymentMethod;
  paymentStatus?: PaymentStatus;
  orderStatus?: OrderLifecycleStatus;
  deliveryStatus: DeliveryStatus;
}

export type OrderStateKind =
  | "failed"
  | "cancelled"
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

/**
 * Single source of truth for interpreting order confirmation, payment, and
 * fulfillment status across Customer Account, Admin Dashboard, KPIs, and Orders Modal.
 * Never treats a draft, unpaid, failed, cancelled, or refunded order as "Order Placed"
 * or counts it toward revenue.
 */
export function getOrderLifecycleInfo(order: OrderStateInput): OrderDisplayInfo {
  if (order.paymentStatus === "Payment Failed") {
    return {
      kind: "failed",
      isConfirmed: false,
      isFailedOrCancelled: true,
      isUnpaidOrFailed: true,
      label: "Payment Failed — Not Placed",
      adminLabel: "Payment Failed",
      adminBadgeClass: "is-alert",
      customerNote:
        "Payment was not completed. No stock was reserved and this order was not placed. If any amount was debited, Razorpay refunds it automatically within 5–7 working days.",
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
      label: "Cancelled — Not Placed",
      adminLabel: "Cancelled",
      adminBadgeClass: "is-alert",
      customerNote: "This order was cancelled and no stock was reserved.",
      adminNote:
        "This order is cancelled. No stock was deducted and it is excluded from revenue.",
    };
  }

  if (
    order.paymentMethod === "prepaid" &&
    (order.orderStatus === "awaiting_payment" || order.paymentStatus === "Pending Payment")
  ) {
    return {
      kind: "awaiting_payment",
      isConfirmed: false,
      isFailedOrCancelled: false,
      isUnpaidOrFailed: true,
      label: "Awaiting Payment",
      adminLabel: "Awaiting Payment",
      adminBadgeClass: "is-amber",
      customerNote:
        "Payment has not been confirmed yet. No stock has been deducted and this order is not placed until payment succeeds.",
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
