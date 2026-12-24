export type PaymentAttemptStatus = "Success" | "Failed" | "Pending";

export type PaymentMethodLabel =
  | "UPI"
  | "Card"
  | "Netbanking"
  | "Wallet"
  | "EMI"
  | "COD"
  | "Online";

export type PaymentGatewayStatus =
  | "captured"
  | "authorized"
  | "failed"
  | "created"
  | "pending"
  | "refunded"
  | "cod_due"
  | "cancelled";

export type PaymentVerificationSource =
  | "razorpay_verified"
  | "razorpay_webhook"
  | "razorpay_status_check"
  | "checkout_client"
  | "cod_order"
  | "admin_manual";

export type PaymentMode = "test" | "live" | "cod";

export interface PaymentRecord {
  id: string;
  paymentId: string;
  orderId: string;
  orderNumber: string;
  razorpayOrderId: string;
  customerId: string;
  customerEmail: string;
  customerName: string;
  amount: number;
  currency: "INR";
  method: PaymentMethodLabel;
  status: PaymentAttemptStatus;
  rawGatewayStatus: PaymentGatewayStatus;
  failureReason: string;
  failureCode: string;
  verificationSource: PaymentVerificationSource;
  verified: boolean;
  mode: PaymentMode;
  attemptNumber: number;
  lastWebhookEventId: string;
  paymentMethodDetail?: string;
  methodProvider?: string;
  transactionRef?: string;
  refundId?: string;
  refundStatus?: "none" | "pending" | "processed" | "failed";
  refundAmount?: number;
  refundReason?: string;
  refundedAt?: string;
  isDuplicate?: boolean;
  recoveredOrder?: boolean;
  initiatedAt?: string;
  gatewayCreatedAt?: string;
  authorizedAt?: string;
  capturedAt?: string;
  failedAt?: string;
  cancelledAt?: string;
  expiredAt?: string;
  retriedAt?: string;
  webhookReceivedAt?: string;
  refundRequestedAt?: string;
  refundProcessedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export function formatPaymentMethodDisplay(input: {
  method: PaymentMethodLabel;
  paymentMethodDetail?: string;
  methodProvider?: string;
}): string {
  const detail = String(input.paymentMethodDetail || "").trim();
  const provider = String(input.methodProvider || "").trim();
  if (detail) {
    if (provider && !detail.toLowerCase().includes(provider.toLowerCase())) {
      return `${detail} · ${provider}`;
    }
    return detail;
  }
  switch (input.method) {
    case "Netbanking":
      return provider ? `Net Banking · ${provider}` : "Net Banking";
    case "Wallet":
      return provider ? `Wallet · ${provider}` : "Wallet";
    case "COD":
      return "Cash on Delivery";
    default:
      return provider ? `${input.method} · ${provider}` : input.method;
  }
}

export function sanitizeTransactionRef(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[^A-Za-z0-9_.:/-]/g, "")
    .trim()
    .slice(0, 64);
}

export function normalizePaymentMethodLabel(raw: unknown): PaymentMethodLabel {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "upi") return "UPI";
  if (val === "card" || val === "credit_card" || val === "debit_card") return "Card";
  if (val === "netbanking" || val === "net_banking") return "Netbanking";
  if (val === "wallet") return "Wallet";
  if (val === "emi" || val === "cardless_emi" || val === "paylater") return "EMI";
  if (val === "cod" || val === "cash_on_delivery") return "COD";
  return "Online";
}

export function normalizeGatewayStatus(raw: unknown): PaymentGatewayStatus {
  const val = String(raw || "").trim().toLowerCase();
  switch (val) {
    case "captured":
      return "captured";
    case "authorized":
      return "authorized";
    case "failed":
      return "failed";
    case "refunded":
      return "refunded";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "cod_due":
      return "cod_due";
    case "pending":
      return "pending";
    default:
      return "created";
  }
}

export function mapGatewayToPaymentStatus(raw: PaymentGatewayStatus): PaymentAttemptStatus {
  if (raw === "captured" || raw === "authorized") return "Success";
  if (raw === "failed" || raw === "cancelled") return "Failed";
  return "Pending";
}

/**
 * Strips any accidental sensitive digit sequences (card numbers, CVV-like tokens, PINs)
 * and clamps length before persisting payment failure descriptions.
 */
export function sanitizePaymentFailureReason(raw: unknown): string {
  const text = String(raw ?? "")
    .replace(/\b(?:\d[ -]*?){12,19}\b/g, "[redacted]")
    .replace(/\b(?:cvv|cvc|pin|otp)\s*[:=-]?\s*\d{3,8}\b/gi, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, 300);
}
