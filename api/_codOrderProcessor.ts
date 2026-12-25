import { FieldValue, type Firestore, Timestamp } from "firebase-admin/firestore";
import {
  DEFAULT_SHIPPING_SETTINGS,
  isValidIndianPincode,
  type DeliveryZoneKey,
  type ShippingSettings,
  type WeightBreakdown,
} from "../shared/shippingTypes.js";
import { sanitizeDocId } from "./_firebaseAdmin.js";
import { buildDeterministicActivityId, writeOrderActivityInTx } from "./_activityLog.js";

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{2,128}$/;

const METRO_PREFIXES = new Set([
  "110",
  "122",
  "201",
  "400",
  "411",
  "500",
  "560",
  "600",
  "700",
  "380",
]);

const SPECIAL_PREFIXES = new Set([
  "180",
  "181",
  "182",
  "184",
  "185",
  "190",
  "191",
  "192",
  "193",
  "194",
  "780",
  "781",
  "782",
  "783",
  "784",
  "785",
  "786",
  "787",
  "788",
  "790",
  "791",
  "792",
  "793",
  "794",
  "795",
  "796",
  "797",
  "798",
  "799",
  "737",
  "744",
]);

export interface CodOrderAddressInput {
  firstName: string;
  lastName: string;
  address: string;
  apartment?: string;
  city: string;
  state: string;
  postal: string;
}

export interface PlaceCodOrderInput {
  orderId: string;
  uid: string;
  email: string;
  phone?: string;
  customerName?: string;
  address: CodOrderAddressInput;
  items: { id: string; qty: number }[];
  discountCode?: string;
  selectedCourierId?: string;
  attemptNumber?: number;
}

export interface CodOrderResult {
  duplicate: boolean;
  paymentAttemptId: string;
  order: Record<string, unknown>;
  cartCleared?: boolean;
}

export class CodOrderError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function clampStr(raw: unknown, maxLen: number): string {
  return String(raw ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .trim()
    .slice(0, maxLen);
}

function classifyZone(pickupPincode: string, destPincode: string): DeliveryZoneKey {
  const dest3 = destPincode.slice(0, 3);
  const pickup3 = pickupPincode.slice(0, 3);
  if (dest3 === pickup3) return "local";
  if (SPECIAL_PREFIXES.has(dest3) || destPincode.startsWith("6825")) return "special";
  if (destPincode[0] === pickupPincode[0]) return "regional";
  if (METRO_PREFIXES.has(pickup3) && METRO_PREFIXES.has(dest3)) return "metro";
  return "national";
}

function mergeShippingSettings(raw: Record<string, unknown> | undefined): ShippingSettings {
  if (!raw) return DEFAULT_SHIPPING_SETTINGS;
  return {
    freeShippingThreshold:
      typeof raw.freeShippingThreshold === "number"
        ? raw.freeShippingThreshold
        : DEFAULT_SHIPPING_SETTINGS.freeShippingThreshold,
    freeShippingEvaluatesAfterDiscount:
      typeof raw.freeShippingEvaluatesAfterDiscount === "boolean"
        ? raw.freeShippingEvaluatesAfterDiscount
        : DEFAULT_SHIPPING_SETTINGS.freeShippingEvaluatesAfterDiscount,
    pickupPincode:
      typeof raw.pickupPincode === "string" && isValidIndianPincode(raw.pickupPincode)
        ? raw.pickupPincode
        : DEFAULT_SHIPPING_SETTINGS.pickupPincode,
    pickupCity: clampStr(raw.pickupCity || DEFAULT_SHIPPING_SETTINGS.pickupCity, 60),
    pickupState: clampStr(raw.pickupState || DEFAULT_SHIPPING_SETTINGS.pickupState, 60),
    volumetricDivisor:
      typeof raw.volumetricDivisor === "number" && raw.volumetricDivisor >= 1000
        ? raw.volumetricDivisor
        : DEFAULT_SHIPPING_SETTINGS.volumetricDivisor,
    defaultPackagingWeightGrams:
      typeof raw.defaultPackagingWeightGrams === "number"
        ? raw.defaultPackagingWeightGrams
        : DEFAULT_SHIPPING_SETTINGS.defaultPackagingWeightGrams,
    boxPresets:
      Array.isArray(raw.boxPresets) && raw.boxPresets.length > 0
        ? (raw.boxPresets as ShippingSettings["boxPresets"])
        : DEFAULT_SHIPPING_SETTINGS.boxPresets,
    productWeights:
      raw.productWeights && typeof raw.productWeights === "object"
        ? (raw.productWeights as ShippingSettings["productWeights"])
        : DEFAULT_SHIPPING_SETTINGS.productWeights,
    zoneRules:
      raw.zoneRules && typeof raw.zoneRules === "object"
        ? ({
            ...DEFAULT_SHIPPING_SETTINGS.zoneRules,
            ...(raw.zoneRules as Partial<ShippingSettings["zoneRules"]>),
          } as ShippingSettings["zoneRules"])
        : DEFAULT_SHIPPING_SETTINGS.zoneRules,
    codEnabled:
      typeof raw.codEnabled === "boolean" ? raw.codEnabled : DEFAULT_SHIPPING_SETTINGS.codEnabled,
    codMaxOrderAmount:
      typeof raw.codMaxOrderAmount === "number"
        ? raw.codMaxOrderAmount
        : DEFAULT_SHIPPING_SETTINGS.codMaxOrderAmount,
    blockedPincodes: Array.isArray(raw.blockedPincodes)
      ? raw.blockedPincodes.map((p) => String(p).trim()).filter(Boolean)
      : DEFAULT_SHIPPING_SETTINGS.blockedPincodes,
    promoCodes: Array.isArray(raw.promoCodes)
      ? (raw.promoCodes as ShippingSettings["promoCodes"])
      : DEFAULT_SHIPPING_SETTINGS.promoCodes,
    courierMode: raw.courierMode === "shiprocket" ? "shiprocket" : "rule_engine",
    fallbackToRulesOnApiError:
      typeof raw.fallbackToRulesOnApiError === "boolean"
        ? raw.fallbackToRulesOnApiError
        : DEFAULT_SHIPPING_SETTINGS.fallbackToRulesOnApiError,
    shiprocketChannelId: clampStr(raw.shiprocketChannelId || "", 80),
  };
}

function serializeOrderData(id: string, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data, id };
  for (const key of [
    "createdAt",
    "updatedAt",
    "recoveredAt",
    "refundedAt",
    "confirmationEmailSentAt",
  ]) {
    const val = out[key];
    if (val instanceof Timestamp) {
      out[key] = val.toDate().toISOString();
    } else if (val && typeof val === "object" && "toDate" in val && typeof (val as { toDate?: unknown }).toDate === "function") {
      out[key] = (val as { toDate: () => Date }).toDate().toISOString();
    }
  }
  return out;
}

/**
 * Places a Cash on Delivery (COD) order atomically via Firebase Admin SDK:
 * - Reads authoritative product prices, stock, and shipping settings on the server.
 * - Never trusts client-supplied totals, prices, or payment status.
 * - Deducts stock strictly once inside a Firestore transaction with idempotent orderId.
 * - Writes both `orders/{orderId}` and `payments/{paymentAttemptId}`.
 * - Clears purchased items from `users/{uid}/cart` after commit.
 */
export async function placeCodOrderWithAdmin(
  db: Firestore,
  input: PlaceCodOrderInput
): Promise<CodOrderResult> {
  const orderId = clampStr(input.orderId, 128);
  const uid = clampStr(input.uid, 128);
  const email = clampStr(input.email, 160);
  const phone = clampStr(input.phone || "", 20);
  const postal = clampStr(input.address?.postal, 6);

  if (!SAFE_ID_RE.test(orderId)) {
    throw new CodOrderError(400, "INVALID_ORDER_ID", "Invalid order identifier.");
  }
  if (!SAFE_ID_RE.test(uid)) {
    throw new CodOrderError(401, "INVALID_USER", "Invalid authenticated user.");
  }
  if (!email || !email.includes("@")) {
    throw new CodOrderError(400, "INVALID_EMAIL", "A valid email address is required.");
  }
  if (!isValidIndianPincode(postal)) {
    throw new CodOrderError(
      400,
      "INVALID_PINCODE",
      "Enter a valid 6-digit Indian PIN code (100001–855999)."
    );
  }
  if (postal.startsWith("9")) {
    throw new CodOrderError(
      400,
      "UNSERVICEABLE_PINCODE",
      `Delivery unavailable: PIN ${postal} is an Army Postal Service (9xxxxx) code.`
    );
  }

  const firstName = clampStr(input.address?.firstName, 60);
  const lastName = clampStr(input.address?.lastName, 60);
  const streetAddress = clampStr(input.address?.address, 200);
  const apartment = clampStr(input.address?.apartment || "", 120);
  const city = clampStr(input.address?.city, 80);
  const state = clampStr(input.address?.state, 80);
  if (!firstName || !lastName || !streetAddress || !city || !state) {
    throw new CodOrderError(400, "INCOMPLETE_ADDRESS", "Please complete your delivery address.");
  }

  const aggregated = new Map<string, number>();
  const rawItems = Array.isArray(input.items) ? input.items.slice(0, 30) : [];
  for (const line of rawItems) {
    const id = clampStr(line?.id, 128);
    const qty = Math.floor(Number(line?.qty) || 0);
    if (!SAFE_ID_RE.test(id) || qty <= 0) continue;
    const nextQty = Math.min(99, (aggregated.get(id) || 0) + qty);
    aggregated.set(id, nextQty);
  }
  if (aggregated.size === 0) {
    throw new CodOrderError(400, "EMPTY_CART", "Your bag has no valid items.");
  }

  const paymentAttemptId = sanitizeDocId(`pay-cod-${orderId}`, 64);
  const attemptNumber = Math.max(1, Math.min(50, Math.floor(Number(input.attemptNumber) || 1)));
  const customerName =
    clampStr(input.customerName || `${firstName} ${lastName}`, 120) || "DAYMARK Customer";

  const orderRef = db.collection("orders").doc(orderId);
  const paymentRef = db.collection("payments").doc(paymentAttemptId);
  const userRef = db.collection("users").doc(uid);
  const shippingRef = db.collection("shippingConfig").doc("default");

  const txResult = await db.runTransaction(async (tx) => {
    const existingOrderSnap = await tx.get(orderRef);
    if (existingOrderSnap.exists) {
      const existingData = (existingOrderSnap.data() || {}) as Record<string, unknown>;
      if (String(existingData.userId || "") !== uid) {
        throw new CodOrderError(403, "OWNER_MISMATCH", "This order belongs to another account.");
      }
      return {
        duplicate: true,
        orderData: serializeOrderData(orderRef.id, existingData),
      };
    }

    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) {
      throw new CodOrderError(
        403,
        "PROFILE_MISSING",
        "Your customer profile is no longer active. Please sign in again."
      );
    }

    const shippingSnap = await tx.get(shippingRef);
    const settings = mergeShippingSettings(
      shippingSnap.exists ? (shippingSnap.data() as Record<string, unknown>) : undefined
    );

    if (!settings.codEnabled) {
      throw new CodOrderError(
        400,
        "COD_DISABLED",
        "Cash on Delivery is currently disabled in Shipping Settings."
      );
    }
    for (const blocked of settings.blockedPincodes) {
      if (blocked && postal.startsWith(blocked)) {
        throw new CodOrderError(
          400,
          "UNSERVICEABLE_PINCODE",
          `Delivery is currently unavailable for PIN code ${postal}.`
        );
      }
    }

    const zone = classifyZone(settings.pickupPincode, postal);
    const zoneRule = settings.zoneRules[zone];
    if (!zoneRule || !zoneRule.codAvailable) {
      throw new CodOrderError(
        400,
        "COD_ZONE_UNAVAILABLE",
        `Cash on Delivery is not available for ${zoneRule?.label || zone}.`
      );
    }

    const productRefs = Array.from(aggregated.entries()).map(([id, qty]) => ({
      id,
      qty,
      ref: db.collection("products").doc(id),
    }));
    const productSnaps = await Promise.all(
      productRefs.map(async (entry) => ({ ...entry, snap: await tx.get(entry.ref) }))
    );

    let productSubtotal = 0;
    let itemCount = 0;
    let netProductWeightGrams = 0;
    let grossProductWeightGrams = 0;
    const orderItems: {
      id: string;
      name: string;
      qty: number;
      unitPrice: number;
      weightGrams: number;
    }[] = [];

    for (const { id, qty, snap } of productSnaps) {
      if (!snap.exists) {
        throw new CodOrderError(400, "PRODUCT_MISSING", `Item "${id}" is no longer available.`);
      }
      const pData = (snap.data() || {}) as Record<string, unknown>;
      const name = clampStr(pData.name || id, 80);
      const currentStock = Math.max(0, Math.floor(Number(pData.stock) || 0));
      const isAvail = Boolean(pData.isAvailable);
      const unitPrice = Number(pData.price);
      if (!Number.isFinite(unitPrice) || unitPrice < 1) {
        throw new CodOrderError(400, "INVALID_PRICE", `${name} has an invalid price.`);
      }
      if (!isAvail || currentStock <= 0) {
        throw new CodOrderError(409, "OUT_OF_STOCK", `${name} is out of stock.`);
      }
      if (currentStock < qty) {
        throw new CodOrderError(
          409,
          "INSUFFICIENT_STOCK",
          `${name} only has ${currentStock} bag${currentStock === 1 ? "" : "s"} left in stock.`
        );
      }

      const spec = settings.productWeights[id];
      const netG = spec?.netWeightGrams ?? Number(pData.weightGrams || 340);
      const grossG = spec?.grossWeightGrams ?? Number(pData.grossWeightGrams || 365);

      productSubtotal += unitPrice * qty;
      itemCount += qty;
      netProductWeightGrams += netG * qty;
      grossProductWeightGrams += grossG * qty;

      orderItems.push({
        id,
        name,
        qty,
        unitPrice,
        weightGrams: grossG,
      });
    }

    const cleanCode = clampStr(input.discountCode || "", 40).toUpperCase();
    let discountCode = "";
    let discountAmount = 0;
    if (cleanCode) {
      const promo = settings.promoCodes.find(
        (p) => p.active && p.code.toUpperCase() === cleanCode
      );
      if (promo && productSubtotal >= promo.minOrderAmount) {
        discountCode = promo.code;
        discountAmount =
          promo.type === "percent"
            ? Math.round((productSubtotal * promo.value) / 100)
            : Math.min(productSubtotal, Math.round(promo.value));
      }
    }

    const discountedSubtotal = Math.max(0, productSubtotal - discountAmount);
    if (discountedSubtotal > settings.codMaxOrderAmount) {
      throw new CodOrderError(
        400,
        "COD_LIMIT_EXCEEDED",
        `Cash on Delivery is available up to ₹${settings.codMaxOrderAmount.toLocaleString("en-IN")}.`
      );
    }

    const sortedPresets = [...settings.boxPresets].sort((a, b) => a.maxItems - b.maxItems);
    const matchedPreset =
      sortedPresets.find((p) => p.maxItems >= Math.max(1, itemCount)) ||
      sortedPresets[sortedPresets.length - 1];
    const cartonCount = matchedPreset
      ? Math.max(1, Math.ceil(Math.max(1, itemCount) / matchedPreset.maxItems))
      : 1;
    const packagingWeightGrams =
      cartonCount * (matchedPreset?.boxWeightGrams ?? settings.defaultPackagingWeightGrams);
    const length = matchedPreset?.lengthCm ?? 23;
    const width = matchedPreset?.widthCm ?? 15;
    const height = matchedPreset?.heightCm ?? 10;
    const actualWeightGrams = grossProductWeightGrams + packagingWeightGrams;
    const volumetricWeightGrams = Math.round(
      ((length * width * height * cartonCount) / settings.volumetricDivisor) * 1000
    );
    const chargeableWeightGrams = Math.max(actualWeightGrams, volumetricWeightGrams);
    const chargeableKg = Number((chargeableWeightGrams / 1000).toFixed(2));
    const slabCount500g = Math.max(1, Math.ceil(chargeableWeightGrams / 500));
    const weightBasis =
      actualWeightGrams > volumetricWeightGrams
        ? "actual"
        : volumetricWeightGrams > actualWeightGrams
          ? "volumetric"
          : "equal";

    const weightBreakdown: WeightBreakdown = {
      itemCount,
      netProductWeightGrams,
      grossProductWeightGrams,
      packagingWeightGrams,
      actualWeightGrams,
      boxName: matchedPreset?.name || "Standard Roastery Carton",
      cartonCount,
      dimensionsCm: { length, width, height },
      volumetricWeightGrams,
      chargeableWeightGrams,
      chargeableKg,
      slabCount500g,
      weightBasis,
    };

    const extraSlabs = Math.max(0, slabCount500g - 1);
    const surfaceFreight = Math.round(
      zoneRule.baseRate500g + extraSlabs * zoneRule.additional500gRate
    );
    const expressFreight = Math.round(surfaceFreight * (zoneRule.expressMultiplier || 1.35));
    const shortZone = zoneRule.label.split("·")[1]?.trim() || zone;
    const isAir = input.selectedCourierId === `rule-${zone}-air`;
    const courierId = isAir ? `rule-${zone}-air` : `rule-${zone}-surface`;
    const courierBaseName = isAir
      ? `Priority Air (${shortZone})`
      : `Standard Surface (${shortZone})`;
    const chosenFreight = isAir ? expressFreight : surfaceFreight;
    const airMin = Math.max(1, zoneRule.minDays - 1);
    const airMax = Math.max(airMin, zoneRule.maxDays - 1);
    const estimatedDeliveryLabel = isAir
      ? `${airMin}–${airMax} business days`
      : `${zoneRule.minDays}–${zoneRule.maxDays} business days`;

    const thresholdBasis = settings.freeShippingEvaluatesAfterDiscount
      ? discountedSubtotal
      : productSubtotal;
    const qualifiesForFreeShipping =
      productSubtotal > 0 && thresholdBasis >= settings.freeShippingThreshold;
    const shippingCharge = qualifiesForFreeShipping ? 0 : chosenFreight;
    const codFee = Math.round(
      zoneRule.codFeeFlat + (discountedSubtotal * zoneRule.codFeePercent) / 100
    );
    const finalTotal = Math.max(0, discountedSubtotal + shippingCharge + codFee);
    const orderNumber = `#DM-${Math.floor(1000 + Math.random() * 9000)}`;
    const nowIso = new Date().toISOString();

    for (const { qty, ref, snap } of productSnaps) {
      const currentStock = Math.max(0, Math.floor(Number((snap.data() || {}).stock) || 0));
      const nextStock = Math.max(0, currentStock - qty);
      tx.update(ref, {
        stock: nextStock,
        isAvailable: nextStock > 0,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    const orderDoc: Record<string, unknown> = {
      id: orderId,
      orderNumber,
      userId: uid,
      email,
      phone,
      address: {
        firstName,
        lastName,
        address: streetAddress,
        apartment,
        city,
        state,
        postal,
      },
      items: orderItems,
      paymentMethod: "cod",
      paymentOption: "cod",
      paymentStatus: "COD Due",
      orderStatus: "confirmed",
      stockDeducted: true,
      courierId,
      courierName: qualifiesForFreeShipping
        ? `Free Shipping (${courierBaseName})`
        : courierBaseName,
      rateSource: qualifiesForFreeShipping ? "free_shipping" : "rule_estimate",
      zone,
      zoneLabel: zoneRule.label,
      weightBreakdown,
      productSubtotal,
      discountCode,
      discountAmount,
      shippingCharge,
      codFee,
      finalTotal,
      estimatedDeliveryLabel,
      deliveryStatus: "Order Placed",
      trackingNumber: "",
      checkoutStartedAt: FieldValue.serverTimestamp(),
      confirmedAt: FieldValue.serverTimestamp(),
      statusUpdatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    tx.set(orderRef, orderDoc);
    tx.set(paymentRef, {
      id: paymentAttemptId,
      paymentId: `cod_${orderId}`.slice(0, 64),
      orderId,
      orderNumber,
      razorpayOrderId: "",
      customerId: uid,
      customerEmail: email,
      customerName,
      amount: finalTotal,
      currency: "INR",
      method: "COD",
      paymentMethodDetail: "Cash on Delivery",
      status: "Pending",
      rawGatewayStatus: "cod_due",
      failureReason: "",
      failureCode: "",
      verificationSource: "cod_order",
      verified: false,
      mode: "cod",
      attemptNumber,
      lastWebhookEventId: "",
      initiatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeOrderActivityInTx(tx, db, {
      orderId,
      eventId: buildDeterministicActivityId("order_created", orderId),
      eventType: "order_created",
      label: `COD order ${orderNumber} created`,
      actor: "customer",
      actorEmail: email,
      source: "cod_order",
      nextStatus: "COD Due",
    });
    writeOrderActivityInTx(tx, db, {
      orderId,
      eventId: buildDeterministicActivityId("order_confirmed", orderId),
      eventType: "order_confirmed",
      label: `Order ${orderNumber} confirmed (Cash on Delivery)`,
      actor: "system",
      source: "cod_order",
      nextStatus: "confirmed",
    });

    return {
      duplicate: false,
      orderData: {
        ...orderDoc,
        checkoutStartedAt: nowIso,
        confirmedAt: nowIso,
        statusUpdatedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    };
  });

  // Non-fatal, idempotent, quantity-safe cart cleanup for purchased products after commit
  let cartCleared = false;
  try {
    const markerId = `cart_cleared_${orderId}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
    const markerRef = db.collection("webhookEvents").doc(markerId);
    const entries = Array.from(aggregated.entries());
    if (entries.length > 0) {
      await db.runTransaction(async (tx) => {
        const markerSnap = await tx.get(markerRef);
        if (markerSnap.exists) {
          cartCleared = true;
          return;
        }

        const cartSnaps = await Promise.all(
          entries.map(async ([productId, qty]) => {
            const ref = userRef.collection("cart").doc(productId);
            const snap = await tx.get(ref);
            return { ref, snap, purchasedQty: Math.max(0, Math.floor(qty || 0)) };
          })
        );

        for (const { ref, snap, purchasedQty } of cartSnaps) {
          if (!snap.exists || purchasedQty <= 0) continue;
          const currentQty = Math.max(0, Math.floor(Number(snap.data()?.qty) || 0));
          if (currentQty <= purchasedQty) {
            tx.delete(ref);
          } else {
            tx.update(ref, {
              qty: currentQty - purchasedQty,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }

        tx.set(markerRef, {
          eventId: markerId,
          eventName: "internal.cart_cleared",
          orderId,
          userId: uid,
          clearedProductIds: entries.map(([pid]) => pid),
          outcome: "cart_cleared",
          processedAt: FieldValue.serverTimestamp(),
        });
        cartCleared = true;
      });
    }
  } catch {
    /* non-fatal; browser also clears local cart */
  }

  return {
    duplicate: txResult.duplicate,
    paymentAttemptId,
    order: txResult.orderData,
    cartCleared,
  };
}

export interface CreatePendingPrepaidOrderInput {
  orderId: string;
  uid: string;
  email: string;
  phone?: string;
  address: CodOrderAddressInput;
  items: { id: string; qty: number }[];
  paymentOption?: "upi" | "card";
  discountCode?: string;
  selectedCourierId?: string;
}

export interface PendingPrepaidOrderResult {
  duplicate: boolean;
  order: Record<string, unknown>;
}

/**
 * Creates a pending prepaid order server-side via Firebase Admin SDK BEFORE opening Razorpay.
 * - Verifies live product prices, stock availability, promo discounts, and shipping rules on the server.
 * - Never trusts client-supplied totals, prices, payment status, or stockDeducted flags.
 * - Leaves stock untouched (`stockDeducted: false`, `awaiting_payment`) until payment is verified.
 */
export async function createPendingPrepaidOrderWithAdmin(
  db: Firestore,
  input: CreatePendingPrepaidOrderInput
): Promise<PendingPrepaidOrderResult> {
  const orderId = clampStr(input.orderId, 128);
  const uid = clampStr(input.uid, 128);
  const email = clampStr(input.email, 160);
  const phone = clampStr(input.phone || "", 20);
  const postal = clampStr(input.address?.postal, 6);
  const paymentOption: "upi" | "card" = input.paymentOption === "card" ? "card" : "upi";

  if (!SAFE_ID_RE.test(orderId)) {
    throw new CodOrderError(400, "INVALID_ORDER_ID", "Invalid order identifier.");
  }
  if (!SAFE_ID_RE.test(uid)) {
    throw new CodOrderError(401, "INVALID_USER", "Invalid authenticated user.");
  }
  if (!email || !email.includes("@")) {
    throw new CodOrderError(400, "INVALID_EMAIL", "A valid email address is required.");
  }
  if (!isValidIndianPincode(postal)) {
    throw new CodOrderError(
      400,
      "INVALID_PINCODE",
      "Enter a valid 6-digit Indian PIN code (100001–855999)."
    );
  }
  if (postal.startsWith("9")) {
    throw new CodOrderError(
      400,
      "UNSERVICEABLE_PINCODE",
      `Delivery unavailable: PIN ${postal} is an Army Postal Service (9xxxxx) code.`
    );
  }

  const firstName = clampStr(input.address?.firstName, 60);
  const lastName = clampStr(input.address?.lastName, 60);
  const streetAddress = clampStr(input.address?.address, 200);
  const apartment = clampStr(input.address?.apartment || "", 120);
  const city = clampStr(input.address?.city, 80);
  const state = clampStr(input.address?.state, 80);
  if (!firstName || !lastName || !streetAddress || !city || !state) {
    throw new CodOrderError(400, "INCOMPLETE_ADDRESS", "Please complete your delivery address.");
  }

  const aggregated = new Map<string, number>();
  const rawItems = Array.isArray(input.items) ? input.items.slice(0, 30) : [];
  for (const line of rawItems) {
    const id = clampStr(line?.id, 128);
    const qty = Math.floor(Number(line?.qty) || 0);
    if (!SAFE_ID_RE.test(id) || qty <= 0) continue;
    aggregated.set(id, Math.min(99, (aggregated.get(id) || 0) + qty));
  }
  if (aggregated.size === 0) {
    throw new CodOrderError(400, "EMPTY_CART", "Your bag has no valid items.");
  }

  const orderRef = db.collection("orders").doc(orderId);
  const userRef = db.collection("users").doc(uid);
  const shippingRef = db.collection("shippingConfig").doc("default");

  const txResult = await db.runTransaction(async (tx) => {
    const existingOrderSnap = await tx.get(orderRef);
    if (existingOrderSnap.exists) {
      const existingData = (existingOrderSnap.data() || {}) as Record<string, unknown>;
      if (String(existingData.userId || "") !== uid) {
        throw new CodOrderError(403, "OWNER_MISMATCH", "This order belongs to another account.");
      }
      const existingStatus = String(existingData.orderStatus || "awaiting_payment");
      const existingPaymentStatus = String(existingData.paymentStatus || "Pending Payment");
      if (
        existingStatus === "awaiting_payment" &&
        existingPaymentStatus === "Pending Payment" &&
        existingData.paymentMethod === "prepaid"
      ) {
        return {
          duplicate: true,
          orderData: serializeOrderData(orderRef.id, existingData),
        };
      }
      throw new CodOrderError(
        409,
        "ORDER_ALREADY_FINALIZED",
        "This order has already been processed. Please check My Account for its status."
      );
    }

    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) {
      throw new CodOrderError(
        403,
        "PROFILE_MISSING",
        "Your customer profile is not active yet. Please refresh the page and try again."
      );
    }

    const shippingSnap = await tx.get(shippingRef);
    const settings = mergeShippingSettings(
      shippingSnap.exists ? (shippingSnap.data() as Record<string, unknown>) : undefined
    );

    for (const blocked of settings.blockedPincodes) {
      if (blocked && postal.startsWith(blocked)) {
        throw new CodOrderError(
          400,
          "UNSERVICEABLE_PINCODE",
          `Delivery is currently unavailable for PIN code ${postal}.`
        );
      }
    }

    const zone = classifyZone(settings.pickupPincode, postal);
    const zoneRule = settings.zoneRules[zone];
    if (!zoneRule) {
      throw new CodOrderError(400, "UNSERVICEABLE_PINCODE", "Delivery zone is unavailable.");
    }

    const productRefs = Array.from(aggregated.entries()).map(([id, qty]) => ({
      id,
      qty,
      ref: db.collection("products").doc(id),
    }));
    const productSnaps = await Promise.all(
      productRefs.map(async (entry) => ({ ...entry, snap: await tx.get(entry.ref) }))
    );

    let productSubtotal = 0;
    let itemCount = 0;
    let netProductWeightGrams = 0;
    let grossProductWeightGrams = 0;
    const orderItems: {
      id: string;
      name: string;
      qty: number;
      unitPrice: number;
      weightGrams: number;
    }[] = [];

    for (const { id, qty, snap } of productSnaps) {
      if (!snap.exists) {
        throw new CodOrderError(400, "PRODUCT_MISSING", `Item "${id}" is no longer available.`);
      }
      const pData = (snap.data() || {}) as Record<string, unknown>;
      const name = clampStr(pData.name || id, 80);
      const currentStock = Math.max(0, Math.floor(Number(pData.stock) || 0));
      const isAvail = Boolean(pData.isAvailable);
      const unitPrice = Number(pData.price);
      if (!Number.isFinite(unitPrice) || unitPrice < 1) {
        throw new CodOrderError(400, "INVALID_PRICE", `${name} has an invalid price.`);
      }
      if (!isAvail || currentStock <= 0) {
        throw new CodOrderError(409, "OUT_OF_STOCK", `${name} is out of stock.`);
      }
      if (currentStock < qty) {
        throw new CodOrderError(
          409,
          "INSUFFICIENT_STOCK",
          `${name} only has ${currentStock} bag${currentStock === 1 ? "" : "s"} left in stock.`
        );
      }

      const spec = settings.productWeights[id];
      const netG = spec?.netWeightGrams ?? Number(pData.weightGrams || 340);
      const grossG = spec?.grossWeightGrams ?? Number(pData.grossWeightGrams || 365);

      productSubtotal += unitPrice * qty;
      itemCount += qty;
      netProductWeightGrams += netG * qty;
      grossProductWeightGrams += grossG * qty;

      orderItems.push({
        id,
        name,
        qty,
        unitPrice,
        weightGrams: grossG,
      });
    }

    const cleanCode = clampStr(input.discountCode || "", 40).toUpperCase();
    let discountCode = "";
    let discountAmount = 0;
    if (cleanCode) {
      const promo = settings.promoCodes.find(
        (p) => p.active && p.code.toUpperCase() === cleanCode
      );
      if (promo && productSubtotal >= promo.minOrderAmount) {
        discountCode = promo.code;
        discountAmount =
          promo.type === "percent"
            ? Math.round((productSubtotal * promo.value) / 100)
            : Math.min(productSubtotal, Math.round(promo.value));
      }
    }

    const discountedSubtotal = Math.max(0, productSubtotal - discountAmount);
    const sortedPresets = [...settings.boxPresets].sort((a, b) => a.maxItems - b.maxItems);
    const matchedPreset =
      sortedPresets.find((p) => p.maxItems >= Math.max(1, itemCount)) ||
      sortedPresets[sortedPresets.length - 1];
    const cartonCount = matchedPreset
      ? Math.max(1, Math.ceil(Math.max(1, itemCount) / matchedPreset.maxItems))
      : 1;
    const packagingWeightGrams =
      cartonCount * (matchedPreset?.boxWeightGrams ?? settings.defaultPackagingWeightGrams);
    const length = matchedPreset?.lengthCm ?? 23;
    const width = matchedPreset?.widthCm ?? 15;
    const height = matchedPreset?.heightCm ?? 10;
    const actualWeightGrams = grossProductWeightGrams + packagingWeightGrams;
    const volumetricWeightGrams = Math.round(
      ((length * width * height * cartonCount) / settings.volumetricDivisor) * 1000
    );
    const chargeableWeightGrams = Math.max(actualWeightGrams, volumetricWeightGrams);
    const chargeableKg = Number((chargeableWeightGrams / 1000).toFixed(2));
    const slabCount500g = Math.max(1, Math.ceil(chargeableWeightGrams / 500));
    const weightBasis =
      actualWeightGrams > volumetricWeightGrams
        ? "actual"
        : volumetricWeightGrams > actualWeightGrams
          ? "volumetric"
          : "equal";

    const weightBreakdown: WeightBreakdown = {
      itemCount,
      netProductWeightGrams,
      grossProductWeightGrams,
      packagingWeightGrams,
      actualWeightGrams,
      boxName: matchedPreset?.name || "Standard Roastery Carton",
      cartonCount,
      dimensionsCm: { length, width, height },
      volumetricWeightGrams,
      chargeableWeightGrams,
      chargeableKg,
      slabCount500g,
      weightBasis,
    };

    const extraSlabs = Math.max(0, slabCount500g - 1);
    const surfaceFreight = Math.round(
      zoneRule.baseRate500g + extraSlabs * zoneRule.additional500gRate
    );
    const expressFreight = Math.round(surfaceFreight * (zoneRule.expressMultiplier || 1.35));
    const shortZone = zoneRule.label.split("·")[1]?.trim() || zone;
    const isAir = input.selectedCourierId === `rule-${zone}-air`;
    const courierId = isAir ? `rule-${zone}-air` : `rule-${zone}-surface`;
    const courierBaseName = isAir
      ? `Priority Air (${shortZone})`
      : `Standard Surface (${shortZone})`;
    const chosenFreight = isAir ? expressFreight : surfaceFreight;
    const airMin = Math.max(1, zoneRule.minDays - 1);
    const airMax = Math.max(airMin, zoneRule.maxDays - 1);
    const estimatedDeliveryLabel = isAir
      ? `${airMin}–${airMax} business days`
      : `${zoneRule.minDays}–${zoneRule.maxDays} business days`;

    const thresholdBasis = settings.freeShippingEvaluatesAfterDiscount
      ? discountedSubtotal
      : productSubtotal;
    const qualifiesForFreeShipping =
      productSubtotal > 0 && thresholdBasis >= settings.freeShippingThreshold;
    const shippingCharge = qualifiesForFreeShipping ? 0 : chosenFreight;
    const finalTotal = Math.max(0, discountedSubtotal + shippingCharge);
    const orderNumber = `#DM-${Math.floor(1000 + Math.random() * 9000)}`;
    const nowIso = new Date().toISOString();

    const orderDoc: Record<string, unknown> = {
      id: orderId,
      orderNumber,
      userId: uid,
      email,
      phone,
      address: {
        firstName,
        lastName,
        address: streetAddress,
        apartment,
        city,
        state,
        postal,
      },
      items: orderItems,
      paymentMethod: "prepaid",
      paymentOption,
      paymentStatus: "Pending Payment",
      orderStatus: "awaiting_payment",
      stockDeducted: false,
      courierId,
      courierName: qualifiesForFreeShipping
        ? `Free Shipping (${courierBaseName})`
        : courierBaseName,
      rateSource: qualifiesForFreeShipping ? "free_shipping" : "rule_estimate",
      zone,
      zoneLabel: zoneRule.label,
      weightBreakdown,
      productSubtotal,
      discountCode,
      discountAmount,
      shippingCharge,
      codFee: 0,
      finalTotal,
      estimatedDeliveryLabel,
      deliveryStatus: "Order Placed",
      trackingNumber: "",
      checkoutStartedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    tx.set(orderRef, orderDoc);
    writeOrderActivityInTx(tx, db, {
      orderId,
      eventId: buildDeterministicActivityId("checkout_started", orderId),
      eventType: "checkout_started",
      label: `Checkout started for ${orderNumber}`,
      actor: "customer",
      actorEmail: email,
      source: "server_api",
    });
    writeOrderActivityInTx(tx, db, {
      orderId,
      eventId: buildDeterministicActivityId("order_created", orderId),
      eventType: "order_created",
      label: `Order ${orderNumber} created (awaiting payment)`,
      actor: "system",
      source: "server_api",
      nextStatus: "awaiting_payment",
    });
    return {
      duplicate: false,
      orderData: {
        ...orderDoc,
        checkoutStartedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    };
  });

  return {
    duplicate: txResult.duplicate,
    order: txResult.orderData,
  };
}

