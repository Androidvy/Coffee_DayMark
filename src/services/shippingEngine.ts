import { PRODUCT_MAP, type Product } from "../data/products";
import {
  DEFAULT_SHIPPING_SETTINGS,
  isValidIndianPincode,
  type CourierOption,
  type DeliveryStatus,
  type DeliveryZoneKey,
  type PaymentMethod,
  type PublicShippingConfig,
  type ShippingCalculationResult,
  type ShippingSettings,
  type StoredOrderRecord,
  type WeightBreakdown,
} from "../../shared/shippingTypes";

const SETTINGS_KEY = "daymark-shipping-settings";
const DEMO_ORDERS_KEY = "daymark-demo-orders";

export interface CartItemInput {
  id: string;
  qty: number;
}

type ProductLookup = Map<string, Product>;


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

const PIN_CIRCLE_NAMES: Record<string, string> = {
  "1": "Delhi / Haryana / Punjab / HP / J&K",
  "2": "Uttar Pradesh / Uttarakhand",
  "3": "Rajasthan / Gujarat / Daman & Diu",
  "4": "Maharashtra / Goa / MP / Chhattisgarh",
  "5": "Karnataka / Telangana / Andhra Pradesh",
  "6": "Tamil Nadu / Kerala / Puducherry / Lakshadweep",
  "7": "West Bengal / Odisha / North-East / Andaman",
  "8": "Bihar / Jharkhand",
  "9": "Army Postal Service (Non-commercial)",
};

const SEED_DEMO_ORDERS: StoredOrderRecord[] = [
  {
    orderNumber: "#DM-4821",
    createdAt: "2026-12-14T08:15:00.000Z",
    email: "ananya.demo@example.com",
    phone: "9845012345",
    address: {
      firstName: "Ananya",
      lastName: "Deshmukh",
      address: "14 Marine Drive, Churchgate",
      city: "Mumbai",
      state: "Maharashtra",
      postal: "400001",
    },
    items: [
      { id: "afterglow", name: "Afterglow", qty: 2, unitPrice: 657, weightGrams: 365 },
    ],
    paymentMethod: "prepaid",
    courierId: "rule-metro-surface",
    courierName: "Standard Surface (Metro-to-Metro Air)",
    rateSource: "rule_estimate",
    zone: "metro",
    zoneLabel: "Zone C · Metro-to-Metro Air",
    weightBreakdown: {
      itemCount: 2,
      netProductWeightGrams: 680,
      grossProductWeightGrams: 730,
      packagingWeightGrams: 135,
      actualWeightGrams: 865,
      boxName: "2–3 Bag Roastery Carton",
      cartonCount: 1,
      dimensionsCm: { length: 26, width: 22, height: 14 },
      volumetricWeightGrams: 1602,
      chargeableWeightGrams: 1602,
      chargeableKg: 1.6,
      slabCount500g: 4,
      weightBasis: "volumetric",
    },
    productSubtotal: 1314,
    discountAmount: 0,
    shippingCharge: 203,
    codFee: 0,
    finalTotal: 1517,
    estimatedDeliveryLabel: "2–4 business days",
    deliveryStatus: "Roasted & Packed",
  },
  {
    orderNumber: "#DM-4819",
    createdAt: "2026-12-13T11:40:00.000Z",
    email: "rohan.demo@example.com",
    address: {
      firstName: "Rohan",
      lastName: "Kulkarni",
      address: "22 Indiranagar 100ft Rd",
      city: "Bengaluru",
      state: "Karnataka",
      postal: "560038",
    },
    items: [
      { id: "canopy", name: "Canopy", qty: 2, unitPrice: 852, weightGrams: 365 },
    ],
    paymentMethod: "prepaid",
    courierId: "rule-local-surface",
    courierName: "Free Shipping (Local City Hub)",
    rateSource: "free_shipping",
    zone: "local",
    zoneLabel: "Zone A · Local City Hub",
    weightBreakdown: {
      itemCount: 2,
      netProductWeightGrams: 680,
      grossProductWeightGrams: 730,
      packagingWeightGrams: 135,
      actualWeightGrams: 865,
      boxName: "2–3 Bag Roastery Carton",
      cartonCount: 1,
      dimensionsCm: { length: 26, width: 22, height: 14 },
      volumetricWeightGrams: 1602,
      chargeableWeightGrams: 1602,
      chargeableKg: 1.6,
      slabCount500g: 4,
      weightBasis: "volumetric",
    },
    productSubtotal: 1704,
    discountAmount: 0,
    shippingCharge: 0,
    codFee: 0,
    finalTotal: 1704,
    estimatedDeliveryLabel: "1–2 business days",
    deliveryStatus: "Dispatched",
  },
];

function cloneDefaults(): ShippingSettings {
  return JSON.parse(JSON.stringify(DEFAULT_SHIPPING_SETTINGS)) as ShippingSettings;
}

export function loadFrontendShippingSettings(): ShippingSettings {
  const defaults = cloneDefaults();
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ShippingSettings>;
    return {
      ...defaults,
      ...parsed,
      zoneRules: {
        ...defaults.zoneRules,
        ...(parsed.zoneRules || {}),
      },
      productWeights: {
        ...defaults.productWeights,
        ...(parsed.productWeights || {}),
      },
      boxPresets: Array.isArray(parsed.boxPresets) ? parsed.boxPresets : defaults.boxPresets,
      promoCodes: Array.isArray(parsed.promoCodes) ? parsed.promoCodes : defaults.promoCodes,
      blockedPincodes: Array.isArray(parsed.blockedPincodes)
        ? parsed.blockedPincodes
        : defaults.blockedPincodes,
    };
  } catch {
    return defaults;
  }
}

export function saveFrontendShippingSettings(patch: ShippingSettings): ShippingSettings {
  const cleanBlocked = Array.isArray(patch.blockedPincodes)
    ? Array.from(
        new Set(
          patch.blockedPincodes
            .map((p) => String(p).replace(/\D/g, "").slice(0, 6))
            .filter((p) => p.length >= 2)
        )
      )
    : [];

  const next: ShippingSettings = {
    ...patch,
    freeShippingThreshold: Math.max(0, Math.round(Number(patch.freeShippingThreshold) || 0)),
    pickupPincode: isValidIndianPincode(patch.pickupPincode) ? patch.pickupPincode : "560001",
    volumetricDivisor: Math.max(1000, Math.min(10000, Math.round(Number(patch.volumetricDivisor) || 5000))),
    defaultPackagingWeightGrams: Math.max(
      0,
      Math.round(Number(patch.defaultPackagingWeightGrams) || 0)
    ),
    codMaxOrderAmount: Math.max(0, Math.round(Number(patch.codMaxOrderAmount) || 0)),
    blockedPincodes: cleanBlocked,
    courierMode: "rule_engine",
  };

  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
  return next;
}

export function resetFrontendShippingSettings(): ShippingSettings {
  const defaults = cloneDefaults();
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(defaults));
  } catch {
    /* storage unavailable */
  }
  return defaults;
}

export function getFrontendPublicConfig(): PublicShippingConfig {
  const s = loadFrontendShippingSettings();
  return {
    freeShippingThreshold: s.freeShippingThreshold,
    freeShippingEvaluatesAfterDiscount: s.freeShippingEvaluatesAfterDiscount,
    pickupPincode: s.pickupPincode,
    pickupCity: s.pickupCity,
    pickupState: s.pickupState,
    volumetricDivisor: s.volumetricDivisor,
    defaultPackagingWeightGrams: s.defaultPackagingWeightGrams,
    productWeights: s.productWeights,
    codEnabled: s.codEnabled,
    codMaxOrderAmount: s.codMaxOrderAmount,
    promoCodes: s.promoCodes
      .filter((p) => p.active)
      .map((p) => ({
        code: p.code,
        type: p.type,
        value: p.value,
        minOrderAmount: p.minOrderAmount,
        description: p.description,
      })),
    courierMode: "rule_engine",
    liveApiConfigured: false,
    liveApiVerified: false,
  };
}

export function loadDemoOrders(): StoredOrderRecord[] {
  try {
    const raw = window.localStorage.getItem(DEMO_ORDERS_KEY);
    if (!raw) {
      window.localStorage.setItem(DEMO_ORDERS_KEY, JSON.stringify(SEED_DEMO_ORDERS));
      return SEED_DEMO_ORDERS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredOrderRecord[]) : SEED_DEMO_ORDERS;
  } catch {
    return SEED_DEMO_ORDERS;
  }
}

export function saveDemoOrderRecord(record: StoredOrderRecord): StoredOrderRecord {
  const current = loadDemoOrders();
  const next = [record, ...current].slice(0, 50);
  try {
    window.localStorage.setItem(DEMO_ORDERS_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
  return record;
}

export function updateDemoOrderStatusRecord(
  orderNumber: string,
  deliveryStatus: DeliveryStatus
): StoredOrderRecord | null {
  const current = loadDemoOrders();
  const idx = current.findIndex((o) => o.orderNumber === orderNumber);
  if (idx === -1) return null;
  const updated = { ...current[idx], deliveryStatus };
  const next = [...current];
  next[idx] = updated;
  try {
    window.localStorage.setItem(DEMO_ORDERS_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
  return updated;
}

export function classifyIndianZone(
  pickupPincode: string,
  destPincode: string
): { zone: DeliveryZoneKey; regionHint: string } {
  const dest3 = destPincode.slice(0, 3);
  const pickup3 = pickupPincode.slice(0, 3);
  const dest1 = destPincode[0];
  const pickup1 = pickupPincode[0];
  const regionHint = PIN_CIRCLE_NAMES[dest1] || "India Postal Network";

  if (dest3 === pickup3) {
    return { zone: "local", regionHint };
  }
  if (SPECIAL_PREFIXES.has(dest3) || destPincode.startsWith("6825")) {
    return { zone: "special", regionHint };
  }
  if (dest1 === pickup1) {
    return { zone: "regional", regionHint };
  }
  if (METRO_PREFIXES.has(pickup3) && METRO_PREFIXES.has(dest3)) {
    return { zone: "metro", regionHint };
  }
  return { zone: "national", regionHint };
}

export function checkPincodeServiceability(
  destPincode: string,
  settings: ShippingSettings
): { serviceable: boolean; reason?: string } {
  const pin = destPincode.trim();
  if (!isValidIndianPincode(pin)) {
    return { serviceable: false, reason: "Enter a valid 6-digit Indian PIN code (100001–855999)." };
  }
  if (pin.startsWith("9")) {
    return {
      serviceable: false,
      reason: `Delivery unavailable: PIN ${pin} is an Army Postal Service (9xxxxx) code outside standard courier networks.`,
    };
  }
  for (const blocked of settings.blockedPincodes) {
    if (blocked && pin.startsWith(blocked)) {
      return {
        serviceable: false,
        reason: `Delivery is currently unavailable for PIN code ${pin} per configured shipping rules.`,
      };
    }
  }
  return { serviceable: true };
}

export function computeWeightBreakdown(
  items: CartItemInput[],
  settings: ShippingSettings,
  productLookup: ProductLookup = PRODUCT_MAP
): WeightBreakdown {
  let itemCount = 0;
  let netProductWeightGrams = 0;
  let grossProductWeightGrams = 0;

  for (const line of items) {
    const product = productLookup.get(line.id);
    const qty = Math.max(0, Math.min(99, Math.floor(Number(line.qty) || 0)));
    if (!product || qty <= 0) continue;
    const spec = settings.productWeights[product.id];
    const netG = spec?.netWeightGrams ?? product.weightGrams;
    const grossG = spec?.grossWeightGrams ?? product.grossWeightGrams;
    itemCount += qty;
    netProductWeightGrams += netG * qty;
    grossProductWeightGrams += grossG * qty;
  }

  const effectiveItems = Math.max(1, itemCount);
  const sortedPresets = [...settings.boxPresets].sort((a, b) => a.maxItems - b.maxItems);
  const matchedPreset =
    sortedPresets.find((p) => p.maxItems >= effectiveItems) ||
    sortedPresets[sortedPresets.length - 1];

  const cartonCount = matchedPreset
    ? Math.max(1, Math.ceil(effectiveItems / matchedPreset.maxItems))
    : 1;
  const boxWeightPerCarton = matchedPreset
    ? matchedPreset.boxWeightGrams
    : settings.defaultPackagingWeightGrams;
  const packagingWeightGrams =
    itemCount === 0 ? boxWeightPerCarton : cartonCount * boxWeightPerCarton;

  const length = matchedPreset?.lengthCm ?? 23;
  const width = matchedPreset?.widthCm ?? 15;
  const height = matchedPreset?.heightCm ?? 10;

  const actualWeightGrams =
    itemCount === 0 ? 365 + packagingWeightGrams : grossProductWeightGrams + packagingWeightGrams;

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

  return {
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
}

function buildDemoCourierOptions(
  zone: DeliveryZoneKey,
  slabCount500g: number,
  discountedSubtotal: number,
  settings: ShippingSettings
): CourierOption[] {
  const rule = settings.zoneRules[zone];
  const extraSlabs = Math.max(0, slabCount500g - 1);
  const surfaceFreight = Math.round(rule.baseRate500g + extraSlabs * rule.additional500gRate);
  const expressFreight = Math.round(surfaceFreight * (rule.expressMultiplier || 1.35));

  const codFee = rule.codAvailable
    ? Math.round(rule.codFeeFlat + (discountedSubtotal * rule.codFeePercent) / 100)
    : 0;

  const airMin = Math.max(1, rule.minDays - 1);
  const airMax = Math.max(airMin, rule.maxDays - 1);

  return [
    {
      id: `rule-${zone}-surface`,
      name: `Standard Surface (${rule.label.split("·")[1]?.trim() || zone})`,
      mode: "Surface",
      shippingCharge: surfaceFreight,
      codFee,
      codSupported: rule.codAvailable,
      etdDaysMin: rule.minDays,
      etdDaysMax: rule.maxDays,
      etdLabel: `${rule.minDays}–${rule.maxDays} business days`,
      source: "rule_estimate",
    },
    {
      id: `rule-${zone}-air`,
      name: `Priority Air (${rule.label.split("·")[1]?.trim() || zone})`,
      mode: "Air",
      shippingCharge: expressFreight,
      codFee,
      codSupported: rule.codAvailable,
      etdDaysMin: airMin,
      etdDaysMax: airMax,
      etdLabel: `${airMin}–${airMax} business days`,
      source: "rule_estimate",
    },
  ];
}

export function calculateFrontendShippingQuote(req: {
  items: CartItemInput[];
  destinationPincode?: string;
  discountCode?: string;
  paymentMethod?: PaymentMethod;
  selectedCourierId?: string;
  settings?: ShippingSettings;
  productLookup?: ProductLookup;
}): ShippingCalculationResult {
  const settings = req.settings || loadFrontendShippingSettings();
  const productLookup = req.productLookup || PRODUCT_MAP;
  const items = Array.isArray(req.items) ? req.items : [];

  const productSubtotal = items.reduce((sum, line) => {
    const product = productLookup.get(line.id);
    const qty = Math.max(0, Math.min(99, Math.floor(Number(line.qty) || 0)));
    return product && qty > 0 ? sum + product.price * qty : sum;
  }, 0);

  const cleanCode = (req.discountCode || "").trim().toUpperCase();
  let discountAmount = 0;
  let appliedCode: string | undefined;
  let discountNotice: string | undefined;

  if (cleanCode) {
    const promo = settings.promoCodes.find((p) => p.code.toUpperCase() === cleanCode && p.active);
    if (!promo) {
      discountNotice = `Promo code "${cleanCode}" is not valid or inactive.`;
    } else if (productSubtotal < promo.minOrderAmount) {
      discountNotice = `${promo.code} requires a minimum subtotal of ₹${promo.minOrderAmount.toLocaleString("en-IN")}.`;
    } else {
      appliedCode = promo.code;
      discountAmount =
        promo.type === "percent"
          ? Math.round((productSubtotal * promo.value) / 100)
          : Math.min(productSubtotal, Math.round(promo.value));
      discountNotice = `${promo.code} applied (${promo.description}).`;
    }
  }

  const discountedSubtotal = Math.max(0, productSubtotal - discountAmount);
  const weightBreakdown = computeWeightBreakdown(items, settings, productLookup);
  const destPin = (req.destinationPincode || "").trim();
  const paymentMethod: PaymentMethod = req.paymentMethod === "cod" ? "cod" : "prepaid";

  const thresholdBasis = settings.freeShippingEvaluatesAfterDiscount
    ? discountedSubtotal
    : productSubtotal;
  const qualifiesForFreeShipping =
    productSubtotal > 0 && thresholdBasis >= settings.freeShippingThreshold;
  const amountForFreeShipping = Math.max(0, settings.freeShippingThreshold - thresholdBasis);

  if (!destPin) {
    return {
      serviceable: true,
      rateSource: qualifiesForFreeShipping ? "free_shipping" : "rule_estimate",
      liveApiConfigured: false,
      liveApiConnected: false,
      apiNotice: "Enter a 6-digit delivery PIN code to calculate zone & package weight rates.",
      pickupPincode: settings.pickupPincode,
      pickupCity: settings.pickupCity,
      destinationPincode: "",
      zone: "national",
      zoneLabel: "Awaiting delivery PIN code",
      destinationRegionHint: "Enter 6-digit PIN",
      freeShippingThreshold: settings.freeShippingThreshold,
      qualifiesForFreeShipping,
      amountForFreeShipping,
      productSubtotal,
      discountCode: appliedCode,
      discountAmount,
      discountNotice,
      discountedSubtotal,
      weightBreakdown,
      courierOptions: [],
      selectedCourierId: "",
      shippingCharge: 0,
      codAvailable: settings.codEnabled && discountedSubtotal <= settings.codMaxOrderAmount,
      codFee: 0,
      paymentMethod,
      estimatedDeliveryLabel: "Enter PIN for delivery estimate",
      finalTotal: discountedSubtotal,
    };
  }

  const serviceCheck = checkPincodeServiceability(destPin, settings);
  const { zone, regionHint } = isValidIndianPincode(destPin)
    ? classifyIndianZone(settings.pickupPincode, destPin)
    : { zone: "national" as DeliveryZoneKey, regionHint: "Invalid PIN" };
  const zoneRule = settings.zoneRules[zone];

  if (!serviceCheck.serviceable) {
    return {
      serviceable: false,
      unavailableReason: serviceCheck.reason,
      rateSource: "unavailable",
      liveApiConfigured: false,
      liveApiConnected: false,
      pickupPincode: settings.pickupPincode,
      pickupCity: settings.pickupCity,
      destinationPincode: destPin,
      zone,
      zoneLabel: zoneRule.label,
      destinationRegionHint: regionHint,
      freeShippingThreshold: settings.freeShippingThreshold,
      qualifiesForFreeShipping,
      amountForFreeShipping,
      productSubtotal,
      discountCode: appliedCode,
      discountAmount,
      discountNotice,
      discountedSubtotal,
      weightBreakdown,
      courierOptions: [],
      selectedCourierId: "",
      shippingCharge: 0,
      codAvailable: false,
      codFee: 0,
      codUnavailableReason: serviceCheck.reason,
      paymentMethod,
      estimatedDeliveryLabel: "Unavailable",
      finalTotal: discountedSubtotal,
    };
  }

  const courierOptions = buildDemoCourierOptions(
    zone,
    weightBreakdown.slabCount500g,
    discountedSubtotal,
    settings
  );

  const chosenCourier =
    courierOptions.find((c) => c.id === req.selectedCourierId) || courierOptions[0];

  const shippingCharge = qualifiesForFreeShipping ? 0 : chosenCourier?.shippingCharge ?? 0;

  let codAvailable = Boolean(
    settings.codEnabled &&
      chosenCourier?.codSupported &&
      discountedSubtotal <= settings.codMaxOrderAmount
  );
  let codUnavailableReason: string | undefined;

  if (!settings.codEnabled) {
    codAvailable = false;
    codUnavailableReason = "Cash on Delivery is currently disabled in Shipping Settings.";
  } else if (discountedSubtotal > settings.codMaxOrderAmount) {
    codAvailable = false;
    codUnavailableReason = `Cash on Delivery is available up to ₹${settings.codMaxOrderAmount.toLocaleString("en-IN")}.`;
  } else if (!chosenCourier?.codSupported) {
    codAvailable = false;
    codUnavailableReason = `Cash on Delivery is not available for ${zoneRule.label}.`;
  }

  const codFee = paymentMethod === "cod" && codAvailable ? chosenCourier?.codFee ?? 0 : 0;

  return {
    serviceable: true,
    rateSource: qualifiesForFreeShipping ? "free_shipping" : "rule_estimate",
    liveApiConfigured: false,
    liveApiConnected: false,
    apiNotice: "Calculated live from DAYMARK shipping rules, PIN zone, and carton weight.",
    pickupPincode: settings.pickupPincode,
    pickupCity: settings.pickupCity,
    destinationPincode: destPin,
    zone,
    zoneLabel: zoneRule.label,
    destinationRegionHint: regionHint,
    freeShippingThreshold: settings.freeShippingThreshold,
    qualifiesForFreeShipping,
    amountForFreeShipping,
    productSubtotal,
    discountCode: appliedCode,
    discountAmount,
    discountNotice,
    discountedSubtotal,
    weightBreakdown,
    courierOptions,
    selectedCourierId: chosenCourier?.id || "",
    shippingCharge,
    codAvailable,
    codFee,
    codUnavailableReason,
    paymentMethod: codAvailable ? paymentMethod : "prepaid",
    estimatedDeliveryLabel:
      chosenCourier?.etdLabel || `${zoneRule.minDays}–${zoneRule.maxDays} business days`,
    finalTotal: Math.max(0, discountedSubtotal + shippingCharge + codFee),
  };
}
