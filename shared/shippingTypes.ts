export type DeliveryZoneKey = "local" | "regional" | "metro" | "national" | "special";

export type CourierMode = "rule_engine" | "shiprocket";

export type PaymentMethod = "prepaid" | "cod";

export type PaymentOption = "upi" | "card" | "cod";

export type PaymentStatus =
  | "Pending Payment"
  | "Paid"
  | "COD Due"
  | "Payment Failed"
  | "Refund Required"
  | "Refunded";

export type OrderLifecycleStatus =
  | "awaiting_payment"
  | "confirmed"
  | "cancelled"
  | "refund_required"
  | "refunded";

export type RefundLifecycleStatus = "none" | "pending" | "processed" | "failed";

export type DeliveryStatus =
  | "Order Placed"
  | "Roasted & Packed"
  | "Dispatched"
  | "Out for Delivery"
  | "Delivered";

export interface PackageBoxPreset {
  id: string;
  name: string;
  maxItems: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  boxWeightGrams: number;
}

export interface ProductWeightSpec {
  productId: string;
  netWeightGrams: number;
  grossWeightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface ZoneRule {
  zone: DeliveryZoneKey;
  label: string;
  description: string;
  baseRate500g: number;
  additional500gRate: number;
  expressMultiplier: number;
  minDays: number;
  maxDays: number;
  codAvailable: boolean;
  codFeeFlat: number;
  codFeePercent: number;
}

export interface PromoCodeRule {
  code: string;
  type: "percent" | "flat";
  value: number;
  minOrderAmount: number;
  active: boolean;
  description: string;
}

export interface ShippingSettings {
  freeShippingThreshold: number;
  freeShippingEvaluatesAfterDiscount: boolean;
  pickupPincode: string;
  pickupCity: string;
  pickupState: string;
  volumetricDivisor: number;
  defaultPackagingWeightGrams: number;
  boxPresets: PackageBoxPreset[];
  productWeights: Record<string, ProductWeightSpec>;
  zoneRules: Record<DeliveryZoneKey, ZoneRule>;
  codEnabled: boolean;
  codMaxOrderAmount: number;
  blockedPincodes: string[];
  promoCodes: PromoCodeRule[];
  courierMode: CourierMode;
  fallbackToRulesOnApiError: boolean;
  shiprocketChannelId: string;
}

export interface PublicShippingConfig {
  freeShippingThreshold: number;
  freeShippingEvaluatesAfterDiscount: boolean;
  pickupPincode: string;
  pickupCity: string;
  pickupState: string;
  volumetricDivisor: number;
  defaultPackagingWeightGrams: number;
  productWeights: Record<string, ProductWeightSpec>;
  codEnabled: boolean;
  codMaxOrderAmount: number;
  promoCodes: Pick<PromoCodeRule, "code" | "type" | "value" | "minOrderAmount" | "description">[];
  courierMode: CourierMode;
  liveApiConfigured: boolean;
  liveApiVerified: boolean;
}

export interface WeightBreakdown {
  itemCount: number;
  netProductWeightGrams: number;
  grossProductWeightGrams: number;
  packagingWeightGrams: number;
  actualWeightGrams: number;
  boxName: string;
  cartonCount: number;
  dimensionsCm: {
    length: number;
    width: number;
    height: number;
  };
  volumetricWeightGrams: number;
  chargeableWeightGrams: number;
  chargeableKg: number;
  slabCount500g: number;
  weightBasis: "actual" | "volumetric" | "equal";
}

export interface CourierOption {
  id: string;
  name: string;
  mode: "Surface" | "Air";
  shippingCharge: number;
  codFee: number;
  codSupported: boolean;
  etdDaysMin: number;
  etdDaysMax: number;
  etdLabel: string;
  rating?: number;
  source: "shiprocket" | "rule_estimate";
}

export interface ShippingCalculationResult {
  serviceable: boolean;
  unavailableReason?: string;
  rateSource: "free_shipping" | "shiprocket_live" | "rule_estimate" | "unavailable";
  liveApiConfigured: boolean;
  liveApiConnected: boolean;
  apiNotice?: string;
  pickupPincode: string;
  pickupCity: string;
  destinationPincode: string;
  zone: DeliveryZoneKey;
  zoneLabel: string;
  destinationRegionHint: string;
  freeShippingThreshold: number;
  qualifiesForFreeShipping: boolean;
  amountForFreeShipping: number;
  productSubtotal: number;
  discountCode?: string;
  discountAmount: number;
  discountNotice?: string;
  discountedSubtotal: number;
  weightBreakdown: WeightBreakdown;
  courierOptions: CourierOption[];
  selectedCourierId: string;
  shippingCharge: number;
  codAvailable: boolean;
  codFee: number;
  codUnavailableReason?: string;
  paymentMethod: PaymentMethod;
  estimatedDeliveryLabel: string;
  finalTotal: number;
}

export interface StoredOrderRecord {
  id?: string;
  orderNumber: string;
  createdAt: string;
  email: string;
  phone?: string;
  address: {
    firstName: string;
    lastName: string;
    address: string;
    apartment?: string;
    city: string;
    state: string;
    postal: string;
  };
  items: { id: string; name: string; qty: number; unitPrice: number; weightGrams: number }[];
  paymentMethod: PaymentMethod;
  paymentOption?: PaymentOption;
  paymentStatus?: PaymentStatus;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  razorpayMode?: "test" | "live";
  courierId: string;
  courierName: string;
  rateSource: ShippingCalculationResult["rateSource"];
  zone: DeliveryZoneKey;
  zoneLabel: string;
  weightBreakdown: WeightBreakdown;
  productSubtotal: number;
  discountCode?: string;
  discountAmount: number;
  shippingCharge: number;
  codFee: number;
  finalTotal: number;
  estimatedDeliveryLabel: string;
  deliveryStatus: DeliveryStatus;
  orderStatus?: OrderLifecycleStatus;
  stockDeducted?: boolean;
  recoveredFromPayment?: boolean;
  recoveredAt?: string;
  recoveryReason?: string;
  refundId?: string;
  refundStatus?: RefundLifecycleStatus;
  refundAmount?: number;
  refundReason?: string;
  refundedAt?: string;
  confirmationEmailSent?: boolean;
  confirmationEmailSentAt?: string;
  duplicatePaymentIds?: string[];
  // Full-precision milestone timestamps (UTC ISO in client models; Firestore Timestamp in DB)
  checkoutStartedAt?: string;
  paymentInitiatedAt?: string;
  paymentAuthorizedAt?: string;
  paymentCapturedAt?: string;
  paymentFailedAt?: string;
  paymentCancelledAt?: string;
  paymentExpiredAt?: string;
  paymentRetriedAt?: string;
  confirmedAt?: string;
  processingAt?: string;
  shippedAt?: string;
  deliveredAt?: string;
  cancelledAt?: string;
  refundRequestedAt?: string;
  refundProcessedAt?: string;
  lastWebhookReceivedAt?: string;
  statusUpdatedAt?: string;
  updatedAt?: string;
}

export type OrderActivityEventType =
  | "checkout_started"
  | "order_created"
  | "payment_initiated"
  | "payment_authorized"
  | "payment_captured"
  | "payment_failed"
  | "payment_cancelled"
  | "payment_expired"
  | "payment_retry"
  | "order_confirmed"
  | "order_processing"
  | "order_shipped"
  | "order_out_for_delivery"
  | "order_delivered"
  | "order_cancelled"
  | "refund_requested"
  | "refund_processed"
  | "refund_failed"
  | "admin_status_updated"
  | "duplicate_payment_detected";

export type OrderActivityActor = "customer" | "system" | "gateway" | "admin";

export type OrderActivitySource =
  | "checkout_client"
  | "server_api"
  | "razorpay_webhook"
  | "razorpay_verify"
  | "razorpay_status_check"
  | "admin_panel"
  | "cod_order";

export interface OrderActivityEvent {
  id: string;
  orderId: string;
  eventType: OrderActivityEventType;
  label: string;
  actor: OrderActivityActor;
  actorEmail?: string;
  source: OrderActivitySource;
  occurredAt: string;
  gatewayEventAt?: string;
  webhookReceivedAt?: string;
  webhookEventId?: string;
  paymentId?: string;
  razorpayOrderId?: string;
  refundId?: string;
  note?: string;
  previousStatus?: string;
  nextStatus?: string;
}

export const DEFAULT_SHIPPING_SETTINGS: ShippingSettings = {
  freeShippingThreshold: 1500,
  freeShippingEvaluatesAfterDiscount: true,
  pickupPincode: "560001",
  pickupCity: "Bengaluru",
  pickupState: "Karnataka",
  volumetricDivisor: 5000,
  defaultPackagingWeightGrams: 90,
  boxPresets: [
    {
      id: "box-single",
      name: "Single Bag Kraft Box",
      maxItems: 1,
      lengthCm: 23,
      widthCm: 15,
      heightCm: 10,
      boxWeightGrams: 85,
    },
    {
      id: "box-duo",
      name: "2–3 Bag Roastery Carton",
      maxItems: 3,
      lengthCm: 26,
      widthCm: 22,
      heightCm: 14,
      boxWeightGrams: 135,
    },
    {
      id: "box-case",
      name: "4–6 Bag Case Box",
      maxItems: 6,
      lengthCm: 34,
      widthCm: 26,
      heightCm: 16,
      boxWeightGrams: 195,
    },
  ],
  productWeights: {
    "first-light": {
      productId: "first-light",
      netWeightGrams: 340,
      grossWeightGrams: 365,
      lengthCm: 22,
      widthCm: 13,
      heightCm: 9,
    },
    afterglow: {
      productId: "afterglow",
      netWeightGrams: 340,
      grossWeightGrams: 365,
      lengthCm: 22,
      widthCm: 13,
      heightCm: 9,
    },
    canopy: {
      productId: "canopy",
      netWeightGrams: 340,
      grossWeightGrams: 365,
      lengthCm: 22,
      widthCm: 13,
      heightCm: 9,
    },
    "night-shift": {
      productId: "night-shift",
      netWeightGrams: 340,
      grossWeightGrams: 365,
      lengthCm: 22,
      widthCm: 13,
      heightCm: 9,
    },
    sunbreak: {
      productId: "sunbreak",
      netWeightGrams: 340,
      grossWeightGrams: 365,
      lengthCm: 22,
      widthCm: 13,
      heightCm: 9,
    },
    highland: {
      productId: "highland",
      netWeightGrams: 340,
      grossWeightGrams: 365,
      lengthCm: 22,
      widthCm: 13,
      heightCm: 9,
    },
    daybreak: {
      productId: "daybreak",
      netWeightGrams: 340,
      grossWeightGrams: 365,
      lengthCm: 22,
      widthCm: 13,
      heightCm: 9,
    },
    stillness: {
      productId: "stillness",
      netWeightGrams: 340,
      grossWeightGrams: 365,
      lengthCm: 22,
      widthCm: 13,
      heightCm: 9,
    },
  },
  zoneRules: {
    local: {
      zone: "local",
      label: "Zone A · Local City Hub",
      description: "Same city sorting center & PIN cluster as roastery pickup",
      baseRate500g: 49,
      additional500gRate: 22,
      expressMultiplier: 1.35,
      minDays: 1,
      maxDays: 2,
      codAvailable: true,
      codFeeFlat: 35,
      codFeePercent: 0,
    },
    regional: {
      zone: "regional",
      label: "Zone B · Regional / Intra-State",
      description: "Same postal circle or neighboring state surface/air lanes",
      baseRate500g: 69,
      additional500gRate: 30,
      expressMultiplier: 1.35,
      minDays: 2,
      maxDays: 4,
      codAvailable: true,
      codFeeFlat: 40,
      codFeePercent: 0,
    },
    metro: {
      zone: "metro",
      label: "Zone C · Metro-to-Metro Air",
      description: "Direct air corridors connecting major Indian metros",
      baseRate500g: 89,
      additional500gRate: 38,
      expressMultiplier: 1.3,
      minDays: 2,
      maxDays: 4,
      codAvailable: true,
      codFeeFlat: 45,
      codFeePercent: 0,
    },
    national: {
      zone: "national",
      label: "Zone D · Rest of India",
      description: "Pan-India standard multi-hub courier network",
      baseRate500g: 109,
      additional500gRate: 45,
      expressMultiplier: 1.35,
      minDays: 4,
      maxDays: 6,
      codAvailable: true,
      codFeeFlat: 50,
      codFeePercent: 0,
    },
    special: {
      zone: "special",
      label: "Zone E · Special / NE, J&K & Islands",
      description: "North-East, Jammu & Kashmir, Ladakh, and island routes",
      baseRate500g: 149,
      additional500gRate: 62,
      expressMultiplier: 1.4,
      minDays: 5,
      maxDays: 8,
      codAvailable: false,
      codFeeFlat: 65,
      codFeePercent: 0,
    },
  },
  codEnabled: true,
  codMaxOrderAmount: 5000,
  blockedPincodes: [],
  promoCodes: [
    {
      code: "MORNING10",
      type: "percent",
      value: 10,
      minOrderAmount: 500,
      active: true,
      description: "10% off orders ₹500+",
    },
    {
      code: "FIRST100",
      type: "flat",
      value: 100,
      minOrderAmount: 600,
      active: true,
      description: "₹100 off orders ₹600+",
    },
  ],
  courierMode: "rule_engine",
  fallbackToRulesOnApiError: true,
  shiprocketChannelId: "",
};

export function isValidIndianPincode(pin: string): boolean {
  return /^[1-9][0-9]{5}$/.test(pin.trim());
}
