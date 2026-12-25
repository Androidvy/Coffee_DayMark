import { DEFAULT_SHIPPING_SETTINGS, type DeliveryStatus, type PaymentMethod, type PaymentOption, type PublicShippingConfig, type ShippingCalculationResult, type ShippingSettings, type StoredOrderRecord } from "../../shared/shippingTypes";
import { PRODUCT_MAP, type Product } from "../data/products";
import {
  createPendingOrderBeforePayment,
  fetchAllOrdersAdmin,
  fetchShippingConfigFromFirestore,
  placeFirestoreOrder,
  saveShippingConfigAdmin,
  toPublicShippingConfig,
  updateOrderStatusAdmin,
  type AdminOrderRecord,
} from "./firebaseStore";
import {
  calculateFrontendShippingQuote,
  getFrontendPublicConfig,
  loadFrontendShippingSettings,
  saveFrontendShippingSettings,
} from "./shippingEngine";

export interface CalculateShippingPayload {
  items: { id: string; qty: number }[];
  destinationPincode?: string;
  discountCode?: string;
  paymentMethod?: PaymentMethod;
  selectedCourierId?: string;
  products?: Product[];
}

export interface PlaceOrderPayload {
  uid: string;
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
  items: { id: string; qty: number }[];
  discountCode?: string;
  paymentMethod: PaymentMethod;
  paymentOption?: PaymentOption;
  selectedCourierId?: string;
  products?: Product[];
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  razorpayMode?: "test" | "live";
  idempotencyOrderId?: string;
}

const SETTINGS_TTL_MS = 60_000;
let cachedSettings: ShippingSettings | null = null;
let cachedSettingsAt = 0;
let inFlightSettingsPromise: Promise<ShippingSettings> | null = null;

async function resolveShippingSettings(force = false): Promise<ShippingSettings> {
  const now = Date.now();
  if (!force && cachedSettings && now - cachedSettingsAt < SETTINGS_TTL_MS) {
    return cachedSettings;
  }
  if (!force && inFlightSettingsPromise) {
    return inFlightSettingsPromise;
  }

  inFlightSettingsPromise = (async () => {
    try {
      const remote = await fetchShippingConfigFromFirestore();
      if (remote) {
        cachedSettings = remote;
        cachedSettingsAt = Date.now();
        return remote;
      }
    } catch {
      /* fallback to cached or defaults */
    }
    return cachedSettings || loadFrontendShippingSettings();
  })().finally(() => {
    inFlightSettingsPromise = null;
  });

  return inFlightSettingsPromise;
}

function buildLookup(products?: Product[]): Map<string, Product> {
  if (!products || products.length === 0) return PRODUCT_MAP;
  return new Map(products.map((p) => [p.id, p]));
}

export async function fetchPublicShippingConfig(): Promise<PublicShippingConfig> {
  try {
    const settings = await resolveShippingSettings();
    return toPublicShippingConfig(settings);
  } catch {
    return getFrontendPublicConfig();
  }
}

export async function calculateShippingApi(
  payload: CalculateShippingPayload
): Promise<ShippingCalculationResult> {
  const settings = await resolveShippingSettings();
  return calculateFrontendShippingQuote({
    ...payload,
    settings,
    productLookup: buildLookup(payload.products),
  });
}

export async function checkPincodeApi(payload: {
  pincode: string;
  items?: { id: string; qty: number }[];
  paymentMethod?: PaymentMethod;
  products?: Product[];
}): Promise<ShippingCalculationResult> {
  const settings = await resolveShippingSettings();
  const lookup = buildLookup(payload.products);
  const firstFallbackId = payload.products?.[0]?.id || "first-light";
  const items =
    Array.isArray(payload.items) && payload.items.length > 0
      ? payload.items
      : [{ id: firstFallbackId, qty: 1 }];
  return calculateFrontendShippingQuote({
    items,
    destinationPincode: payload.pincode,
    paymentMethod: payload.paymentMethod ?? "prepaid",
    settings,
    productLookup: lookup,
  });
}

export async function submitOrderApi(payload: PlaceOrderPayload): Promise<AdminOrderRecord> {
  const settings = await resolveShippingSettings();
  const lookup = buildLookup(payload.products);
  const quote = calculateFrontendShippingQuote({
    items: payload.items,
    destinationPincode: payload.address.postal,
    discountCode: payload.discountCode,
    paymentMethod: payload.paymentMethod,
    selectedCourierId: payload.selectedCourierId,
    settings,
    productLookup: lookup,
  });

  if (!quote.serviceable) {
    throw new Error(quote.unavailableReason || "Delivery is unavailable for this PIN code.");
  }

  const validItems = payload.items
    .map((entry) => {
      const product = lookup.get(entry.id);
      const qty = Math.max(0, Math.min(99, Math.floor(Number(entry.qty) || 0)));
      if (!product || qty <= 0) return null;
      return {
        id: product.id,
        name: product.name,
        qty,
        unitPrice: product.price,
        weightGrams: product.grossWeightGrams,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (validItems.length === 0) {
    throw new Error("Your bag has no valid items.");
  }

  const selectedCourier =
    quote.courierOptions.find((c) => c.id === quote.selectedCourierId) || quote.courierOptions[0];

  const record: StoredOrderRecord = {
    orderNumber: `#DM-${Math.floor(1000 + Math.random() * 9000)}`,
    createdAt: new Date().toISOString(),
    email: payload.email.trim(),
    phone: payload.phone?.trim() || undefined,
    address: {
      firstName: payload.address.firstName.trim(),
      lastName: payload.address.lastName.trim(),
      address: payload.address.address.trim(),
      apartment: payload.address.apartment?.trim() || undefined,
      city: payload.address.city.trim(),
      state: payload.address.state.trim(),
      postal: payload.address.postal.trim(),
    },
    items: validItems,
    paymentMethod: quote.paymentMethod,
    paymentOption:
      quote.paymentMethod === "cod"
        ? "cod"
        : payload.paymentOption === "card"
          ? "card"
          : "upi",
    paymentStatus:
      quote.paymentMethod === "cod"
        ? "COD Due"
        : payload.razorpayPaymentId && payload.razorpayOrderId
          ? "Paid"
          : "Pending Payment",
    razorpayOrderId: payload.razorpayOrderId,
    razorpayPaymentId: payload.razorpayPaymentId,
    razorpayMode: payload.razorpayMode,
    courierId: quote.selectedCourierId || "standard",
    courierName: quote.qualifiesForFreeShipping
      ? `Free Shipping (${selectedCourier?.name || "Standard"})`
      : selectedCourier?.name || "Standard Courier",
    rateSource: quote.rateSource,
    zone: quote.zone,
    zoneLabel: quote.zoneLabel,
    weightBreakdown: quote.weightBreakdown,
    productSubtotal: quote.productSubtotal,
    discountCode: quote.discountCode,
    discountAmount: quote.discountAmount,
    shippingCharge: quote.shippingCharge,
    codFee: quote.codFee,
    finalTotal: quote.finalTotal,
    estimatedDeliveryLabel: quote.estimatedDeliveryLabel,
    deliveryStatus: "Order Placed",
  };

  return placeFirestoreOrder({
    uid: payload.uid,
    order: record,
    idempotencyOrderId: payload.idempotencyOrderId,
  });
}

export async function placeCodOrderServerApi(
  idToken: string,
  payload: {
    orderId: string;
    email: string;
    phone?: string;
    customerName?: string;
    address: PlaceOrderPayload["address"];
    items: { id: string; qty: number }[];
    discountCode?: string;
    selectedCourierId?: string;
    attemptNumber?: number;
  }
): Promise<{
  order: AdminOrderRecord;
  paymentAttemptId: string;
  duplicate: boolean;
  cartClearedServerSide?: boolean;
}> {
  const resp = await fetch("/api/orders/place-cod", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    duplicate?: boolean;
    paymentAttemptId?: string;
    order?: AdminOrderRecord;
    cartClearedServerSide?: boolean;
    error?: string;
  };

  if (!resp.ok || !data.order) {
    throw new Error(data.error || "Unable to place your Cash on Delivery order.");
  }

  return {
    order: data.order,
    paymentAttemptId: data.paymentAttemptId || "",
    duplicate: Boolean(data.duplicate),
    cartClearedServerSide: Boolean(data.cartClearedServerSide),
  };
}

export async function createPendingPrepaidOrderServerApi(
  idToken: string,
  payload: {
    orderId: string;
    email: string;
    phone?: string;
    address: PlaceOrderPayload["address"];
    items: { id: string; qty: number }[];
    paymentOption: "upi" | "card";
    discountCode?: string;
    selectedCourierId?: string;
  }
): Promise<AdminOrderRecord> {
  const resp = await fetch("/api/orders/create-pending", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    duplicate?: boolean;
    order?: AdminOrderRecord;
    error?: string;
  };

  if (!resp.ok || !data.order) {
    throw new Error(data.error || "Unable to prepare your order for payment.");
  }

  return data.order;
}

export async function createPendingOrderApi(
  payload: Omit<PlaceOrderPayload, "razorpayOrderId" | "razorpayPaymentId" | "razorpayMode"> & {
    orderId: string;
  }
): Promise<AdminOrderRecord> {
  const settings = await resolveShippingSettings();
  const lookup = buildLookup(payload.products);
  const quote = calculateFrontendShippingQuote({
    items: payload.items,
    destinationPincode: payload.address.postal,
    discountCode: payload.discountCode,
    paymentMethod: "prepaid",
    selectedCourierId: payload.selectedCourierId,
    settings,
    productLookup: lookup,
  });

  if (!quote.serviceable) {
    throw new Error(quote.unavailableReason || "Delivery is unavailable for this PIN code.");
  }

  const validItems = payload.items
    .map((entry) => {
      const product = lookup.get(entry.id);
      const qty = Math.max(0, Math.min(99, Math.floor(Number(entry.qty) || 0)));
      if (!product || qty <= 0) return null;
      return {
        id: product.id,
        name: product.name,
        qty,
        unitPrice: product.price,
        weightGrams: product.grossWeightGrams,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (validItems.length === 0) {
    throw new Error("Your bag has no valid items.");
  }

  const selectedCourier =
    quote.courierOptions.find((c) => c.id === quote.selectedCourierId) || quote.courierOptions[0];

  const record: StoredOrderRecord = {
    orderNumber: `#DM-${Math.floor(1000 + Math.random() * 9000)}`,
    createdAt: new Date().toISOString(),
    email: payload.email.trim(),
    phone: payload.phone?.trim() || undefined,
    address: {
      firstName: payload.address.firstName.trim(),
      lastName: payload.address.lastName.trim(),
      address: payload.address.address.trim(),
      apartment: payload.address.apartment?.trim() || undefined,
      city: payload.address.city.trim(),
      state: payload.address.state.trim(),
      postal: payload.address.postal.trim(),
    },
    items: validItems,
    paymentMethod: "prepaid",
    paymentOption: payload.paymentOption === "card" ? "card" : "upi",
    paymentStatus: "Pending Payment",
    orderStatus: "awaiting_payment",
    stockDeducted: false,
    courierId: quote.selectedCourierId || "standard",
    courierName: quote.qualifiesForFreeShipping
      ? `Free Shipping (${selectedCourier?.name || "Standard"})`
      : selectedCourier?.name || "Standard Courier",
    rateSource: quote.rateSource,
    zone: quote.zone,
    zoneLabel: quote.zoneLabel,
    weightBreakdown: quote.weightBreakdown,
    productSubtotal: quote.productSubtotal,
    discountCode: quote.discountCode,
    discountAmount: quote.discountAmount,
    shippingCharge: quote.shippingCharge,
    codFee: 0,
    finalTotal: quote.finalTotal,
    estimatedDeliveryLabel: quote.estimatedDeliveryLabel,
    deliveryStatus: "Order Placed",
  };

  return createPendingOrderBeforePayment({
    uid: payload.uid,
    order: record,
    orderId: payload.orderId,
  });
}

// ---------- Admin Shipping Settings Service (Firestore-backed) ----------

export async function fetchFrontendShippingSettings(force = false): Promise<ShippingSettings> {
  return resolveShippingSettings(force);
}

export async function saveFrontendSettings(settings: ShippingSettings): Promise<ShippingSettings> {
  const saved = await saveShippingConfigAdmin(settings);
  cachedSettings = saved;
  cachedSettingsAt = Date.now();
  saveFrontendShippingSettings(saved);
  return saved;
}

export async function resetFrontendSettings(): Promise<ShippingSettings> {
  const defaults = JSON.parse(JSON.stringify(DEFAULT_SHIPPING_SETTINGS)) as ShippingSettings;
  const saved = await saveShippingConfigAdmin(defaults);
  cachedSettings = saved;
  cachedSettingsAt = Date.now();
  saveFrontendShippingSettings(saved);
  return saved;
}

export async function fetchDemoOrders(): Promise<AdminOrderRecord[]> {
  return fetchAllOrdersAdmin();
}

export async function updateDemoOrderStatus(
  orderId: string,
  deliveryStatus: DeliveryStatus,
  trackingNumber?: string
): Promise<void> {
  await updateOrderStatusAdmin(orderId, deliveryStatus, trackingNumber);
}
