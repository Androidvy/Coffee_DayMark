import crypto from "node:crypto";
import { FieldValue, type Firestore, type DocumentData, type DocumentReference } from "firebase-admin/firestore";
import type {
  FactoryResetBackupResponse,
  FactoryResetCustomerSummary,
  FactoryResetOrderSummary,
  FactoryResetPaymentSummary,
  FactoryResetPreviewResponse,
  FactoryResetRazorpayMode,
  FactoryResetReportRecord,
  FactoryResetReviewSummary,
  FactoryResetSelectedCounts,
  FactoryResetSelection,
} from "../shared/factoryResetTypes.js";

/**
 * HARD SAFETY BOUNDARY:
 * This module NEVER imports `firebase-admin/auth` or `firebase-admin/storage`,
 * and NEVER reads or deletes from protected collections below.
 */
export const PROTECTED_COLLECTIONS = new Set<string>([
  "products",
  "categories",
  "origins",
  "siteContent",
  "shippingConfig",
  "admins",
  "newsletterSubscribers",
  "passwordResetSessions",
  "test",
  "factoryResetLogs",
]);

export const PROTECTED_ITEMS_SUMMARY: string[] = [
  "Products (names, descriptions, categories, origins)",
  "Product images & editorial images (Firebase Storage)",
  "Product prices & stock quantities",
  "Admin account & Admin team registry",
  "All customer Firebase Authentication accounts",
  "Website content & storefront settings",
  "Shipping rules, zones, box presets & promo codes",
  "Firebase config, Firestore security rules & Razorpay API keys",
  "All live customer orders & live payment records",
];

export const REQUIRED_CONFIRM_PHRASE = "DELETE TEST DATA";
export const MAX_REAUTH_AGE_SECONDS = 300; // 5 minutes
const BACKUP_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes
const DELETE_BATCH_LIMIT = 400; // below Firestore's 500-op batch cap
const ADMIN_BOOTSTRAP_EMAIL = "sivaprakashpalraj@gmail.com";

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

let ephemeralFallbackKey: string | null = null;

function getBackupSigningSecret(): string {
  const configured =
    (process.env.FACTORY_RESET_SECRET || "").trim() ||
    (process.env.RAZORPAY_KEY_SECRET || "").trim() ||
    (process.env.FIREBASE_PRIVATE_KEY || "").trim();
  if (configured) {
    return crypto.createHash("sha256").update(`daymark-factory-reset:${configured}`).digest("hex");
  }
  if (!ephemeralFallbackKey) {
    ephemeralFallbackKey = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralFallbackKey;
}

function getRazorpayKeyPrefixMode(): FactoryResetRazorpayMode {
  const keyId = (process.env.RAZORPAY_KEY_ID || process.env.key_id || "").trim();
  return keyId.startsWith("rzp_live_") ? "live" : "test";
}

function isTimestampLike(val: unknown): val is { toDate: () => Date; seconds?: number; nanoseconds?: number } {
  return Boolean(val && typeof val === "object" && typeof (val as { toDate?: unknown }).toDate === "function");
}

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  if (isTimestampLike(val)) {
    const d = val.toDate();
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  if (typeof val === "string") {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof val === "number" && Number.isFinite(val)) {
    const d = new Date(val > 1e12 ? val : val * 1000);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function serializeFirestoreValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (isTimestampLike(val)) {
    const d = val.toDate();
    return {
      __type: "timestamp",
      iso: Number.isNaN(d.getTime()) ? null : d.toISOString(),
      seconds: typeof val.seconds === "number" ? val.seconds : Math.floor(d.getTime() / 1000),
      nanoseconds: typeof val.nanoseconds === "number" ? val.nanoseconds : 0,
    };
  }
  if (Array.isArray(val)) {
    return val.map((item) => serializeFirestoreValue(item));
  }
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return val;
}

function sanitizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!SAFE_ID_RE.test(trimmed)) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function normalizeSelection(raw: unknown): FactoryResetSelection {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    includeTestOrders: obj.includeTestOrders !== false,
    includeTestPayments: obj.includeTestPayments !== false,
    includeUnmarkedLegacyOrderIds: sanitizeIdList(obj.includeUnmarkedLegacyOrderIds),
    includeCodOrderIds: sanitizeIdList(obj.includeCodOrderIds),
    includeReviewIds: sanitizeIdList(obj.includeReviewIds),
    includeCustomerUids: sanitizeIdList(obj.includeCustomerUids),
  };
}

export function computeSelectionDigest(sel: FactoryResetSelection): string {
  const canonical = JSON.stringify({
    includeTestOrders: Boolean(sel.includeTestOrders),
    includeTestPayments: Boolean(sel.includeTestPayments),
    includeUnmarkedLegacyOrderIds: [...sel.includeUnmarkedLegacyOrderIds].sort(),
    includeCodOrderIds: [...sel.includeCodOrderIds].sort(),
    includeReviewIds: [...sel.includeReviewIds].sort(),
    includeCustomerUids: [...sel.includeCustomerUids].sort(),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export function isOrderHardProtected(data: DocumentData): boolean {
  return String(data.razorpayMode || "").trim().toLowerCase() === "live";
}

export function isOrderDefaultTest(data: DocumentData): boolean {
  if (isOrderHardProtected(data)) return false;
  return String(data.razorpayMode || "").trim().toLowerCase() === "test";
}

export function isOrderCod(data: DocumentData): boolean {
  if (isOrderHardProtected(data)) return false;
  return String(data.paymentMethod || "").trim().toLowerCase() === "cod";
}

export function isOrderUnmarkedLegacy(data: DocumentData): boolean {
  if (isOrderHardProtected(data)) return false;
  if (isOrderDefaultTest(data)) return false;
  if (isOrderCod(data)) return false;
  return true;
}

export function isPaymentHardProtected(data: DocumentData): boolean {
  return String(data.mode || "").trim().toLowerCase() === "live";
}

export function isPaymentDefaultTest(data: DocumentData): boolean {
  if (isPaymentHardProtected(data)) return false;
  return String(data.mode || "").trim().toLowerCase() === "test";
}

export interface SignedBackupTokenPayload {
  backupId: string;
  adminUid: string;
  sha256: string;
  selectionDigest: string;
  documentCount: number;
  issuedAtMs: number;
  expiresAtMs: number;
}

export function signBackupToken(payload: SignedBackupTokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getBackupSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyBackupToken(token: string): SignedBackupTokenPayload {
  const parts = String(token || "").split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error("Invalid backup verification token.");
  }
  const expectedSig = crypto
    .createHmac("sha256", getBackupSigningSecret())
    .update(parts[0])
    .digest("base64url");
  const a = Buffer.from(expectedSig, "utf8");
  const b = Buffer.from(parts[1], "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error("Backup verification signature mismatch. Please create a fresh backup.");
  }
  let parsed: SignedBackupTokenPayload;
  try {
    parsed = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as SignedBackupTokenPayload;
  } catch {
    throw new Error("Malformed backup verification token.");
  }
  if (!parsed || typeof parsed.expiresAtMs !== "number" || Date.now() > parsed.expiresAtMs) {
    throw new Error("Backup verification token expired (15 min limit). Please create a fresh backup.");
  }
  return parsed;
}

interface ResolvedDeletionPlan {
  orderDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData; activityDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData }> }>;
  paymentDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData }>;
  webhookEventDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData }>;
  emailOutboxDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData }>;
  reviewDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData }>;
  customerDocs: Array<{
    uid: string;
    ref: DocumentReference;
    data: DocumentData;
    addresses: Array<{ id: string; ref: DocumentReference; data: DocumentData }>;
    cart: Array<{ id: string; ref: DocumentReference; data: DocumentData }>;
  }>;
  skippedProtectedCount: number;
  counts: FactoryResetSelectedCounts;
}

interface DbSnapshot {
  ordersSnap: FirebaseFirestore.QuerySnapshot;
  paymentsSnap: FirebaseFirestore.QuerySnapshot;
  webhookSnap: FirebaseFirestore.QuerySnapshot;
  emailSnap: FirebaseFirestore.QuerySnapshot;
  reviewsSnap: FirebaseFirestore.QuerySnapshot;
  usersSnap: FirebaseFirestore.QuerySnapshot;
  adminsSnap: FirebaseFirestore.QuerySnapshot;
  productsCount: number;
}

async function loadDbSnapshot(db: Firestore): Promise<DbSnapshot> {
  const [
    ordersSnap,
    paymentsSnap,
    webhookSnap,
    emailSnap,
    reviewsSnap,
    usersSnap,
    adminsSnap,
    productsCountSnap,
  ] = await Promise.all([
    db.collection("orders").get(),
    db.collection("payments").get(),
    db.collection("webhookEvents").get(),
    db.collection("emailOutbox").get(),
    db.collection("reviews").get(),
    db.collection("users").get(),
    db.collection("admins").get(),
    db.collection("products").count().get(),
  ]);

  return {
    ordersSnap,
    paymentsSnap,
    webhookSnap,
    emailSnap,
    reviewsSnap,
    usersSnap,
    adminsSnap,
    productsCount: productsCountSnap.data().count,
  };
}

function getAdminUidAndEmailSets(adminsSnap: FirebaseFirestore.QuerySnapshot): {
  adminUids: Set<string>;
  adminEmails: Set<string>;
} {
  const adminUids = new Set<string>();
  const extraAdminEmails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const adminEmails = new Set<string>([ADMIN_BOOTSTRAP_EMAIL, ...extraAdminEmails]);

  for (const doc of adminsSnap.docs) {
    adminUids.add(doc.id);
    const data = doc.data();
    const em = String(data.email || "").trim().toLowerCase();
    if (em) adminEmails.add(em);
  }
  return { adminUids, adminEmails };
}

function getLiveProtectionSets(snapshot: DbSnapshot): {
  liveOrderIds: Set<string>;
  liveRazorpayOrderIds: Set<string>;
  liveRazorpayPaymentIds: Set<string>;
  liveBuyerUids: Set<string>;
  liveOrderCount: number;
  livePaymentCount: number;
} {
  const liveOrderIds = new Set<string>();
  const liveRazorpayOrderIds = new Set<string>();
  const liveRazorpayPaymentIds = new Set<string>();
  const liveBuyerUids = new Set<string>();
  let liveOrderCount = 0;
  let livePaymentCount = 0;

  for (const doc of snapshot.ordersSnap.docs) {
    const data = doc.data();
    if (isOrderHardProtected(data)) {
      liveOrderCount += 1;
      liveOrderIds.add(doc.id);
      if (data.razorpayOrderId) liveRazorpayOrderIds.add(String(data.razorpayOrderId));
      if (data.razorpayPaymentId) liveRazorpayPaymentIds.add(String(data.razorpayPaymentId));
      if (data.userId) liveBuyerUids.add(String(data.userId));
    }
  }

  for (const doc of snapshot.paymentsSnap.docs) {
    const data = doc.data();
    if (isPaymentHardProtected(data)) {
      livePaymentCount += 1;
      if (data.orderId) liveOrderIds.add(String(data.orderId));
      if (data.razorpayOrderId) liveRazorpayOrderIds.add(String(data.razorpayOrderId));
      if (data.paymentId) liveRazorpayPaymentIds.add(String(data.paymentId));
      if (data.customerId) liveBuyerUids.add(String(data.customerId));
    }
  }

  return {
    liveOrderIds,
    liveRazorpayOrderIds,
    liveRazorpayPaymentIds,
    liveBuyerUids,
    liveOrderCount,
    livePaymentCount,
  };
}

function toOrderSummary(
  id: string,
  data: DocumentData,
  category: "test" | "unmarked_legacy" | "cod"
): FactoryResetOrderSummary {
  return {
    id,
    orderNumber: String(data.orderNumber || id),
    email: String(data.email || ""),
    paymentMethod: String(data.paymentMethod || ""),
    paymentStatus: String(data.paymentStatus || ""),
    orderStatus: String(data.orderStatus || ""),
    finalTotal: typeof data.finalTotal === "number" ? data.finalTotal : 0,
    razorpayMode: String(data.razorpayMode || ""),
    razorpayOrderId: String(data.razorpayOrderId || ""),
    razorpayPaymentId: String(data.razorpayPaymentId || ""),
    createdAtIso: toIsoOrNull(data.createdAt),
    category,
  };
}

function toPaymentSummary(
  id: string,
  data: DocumentData,
  category: "test" | "cod"
): FactoryResetPaymentSummary {
  return {
    id,
    paymentId: String(data.paymentId || ""),
    orderId: String(data.orderId || ""),
    orderNumber: String(data.orderNumber || ""),
    customerEmail: String(data.customerEmail || ""),
    amount: typeof data.amount === "number" ? data.amount : 0,
    method: String(data.method || ""),
    status: String(data.status || ""),
    rawGatewayStatus: String(data.rawGatewayStatus || ""),
    mode: String(data.mode || ""),
    createdAtIso: toIsoOrNull(data.createdAt),
    category,
  };
}

export async function runFactoryResetPreview(db: Firestore): Promise<FactoryResetPreviewResponse> {
  const snapshot = await loadDbSnapshot(db);
  const { adminUids, adminEmails } = getAdminUidAndEmailSets(snapshot.adminsSnap);
  const live = getLiveProtectionSets(snapshot);

  const testOrders: FactoryResetOrderSummary[] = [];
  const unmarkedLegacyOrders: FactoryResetOrderSummary[] = [];
  const codOrders: FactoryResetOrderSummary[] = [];
  const testOrderIds = new Set<string>();
  const testRzpOrderIds = new Set<string>();
  const testRzpPaymentIds = new Set<string>();
  const testOrderCountByUid = new Map<string, number>();

  for (const doc of snapshot.ordersSnap.docs) {
    const data = doc.data();
    if (isOrderHardProtected(data)) continue;
    if (isOrderDefaultTest(data)) {
      testOrders.push(toOrderSummary(doc.id, data, "test"));
      testOrderIds.add(doc.id);
      if (data.razorpayOrderId) testRzpOrderIds.add(String(data.razorpayOrderId));
      if (data.razorpayPaymentId) testRzpPaymentIds.add(String(data.razorpayPaymentId));
      const uid = String(data.userId || "");
      if (uid) testOrderCountByUid.set(uid, (testOrderCountByUid.get(uid) || 0) + 1);
    } else if (isOrderCod(data)) {
      codOrders.push(toOrderSummary(doc.id, data, "cod"));
    } else if (isOrderUnmarkedLegacy(data)) {
      unmarkedLegacyOrders.push(toOrderSummary(doc.id, data, "unmarked_legacy"));
    }
  }

  const testPayments: FactoryResetPaymentSummary[] = [];
  let codPaymentsCount = 0;
  for (const doc of snapshot.paymentsSnap.docs) {
    const data = doc.data();
    if (isPaymentHardProtected(data)) continue;
    if (isPaymentDefaultTest(data)) {
      testPayments.push(toPaymentSummary(doc.id, data, "test"));
      if (data.razorpayOrderId) testRzpOrderIds.add(String(data.razorpayOrderId));
      if (data.paymentId) testRzpPaymentIds.add(String(data.paymentId));
    } else if (String(data.mode || "").trim().toLowerCase() === "cod") {
      codPaymentsCount += 1;
    }
  }

  // Count activity subcollection docs under test orders (read-only count aggregate)
  let activityLogsForTestOrders = 0;
  const activityCounts = await Promise.all(
    Array.from(testOrderIds).map(async (orderId) => {
      const snap = await db.collection("orders").doc(orderId).collection("activity").count().get();
      return snap.data().count;
    })
  );
  for (const c of activityCounts) activityLogsForTestOrders += c;

  let linkedWebhookEvents = 0;
  for (const doc of snapshot.webhookSnap.docs) {
    const data = doc.data();
    const pid = String(data.paymentId || "");
    const rzpOid = String(data.razorpayOrderId || "");
    if ((pid && live.liveRazorpayPaymentIds.has(pid)) || (rzpOid && live.liveRazorpayOrderIds.has(rzpOid))) {
      continue;
    }
    if ((pid && testRzpPaymentIds.has(pid)) || (rzpOid && testRzpOrderIds.has(rzpOid))) {
      linkedWebhookEvents += 1;
    }
  }

  let linkedEmailOutbox = 0;
  for (const doc of snapshot.emailSnap.docs) {
    const data = doc.data();
    const oid = String(data.orderId || "");
    const pid = String(data.paymentId || "");
    if ((oid && live.liveOrderIds.has(oid)) || (pid && live.liveRazorpayPaymentIds.has(pid))) {
      continue;
    }
    if ((oid && testOrderIds.has(oid)) || (pid && testRzpPaymentIds.has(pid))) {
      linkedEmailOutbox += 1;
    }
  }

  const reviews: FactoryResetReviewSummary[] = snapshot.reviewsSnap.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      author: String(data.author || ""),
      productName: String(data.productName || ""),
      rating: typeof data.rating === "number" ? data.rating : 0,
      title: String(data.title || ""),
      approved: Boolean(data.approved),
      createdAtIso: toIsoOrNull(data.createdAt),
    };
  });

  // Selectable customer profiles exclude Admins and anyone linked to a live order/payment
  const selectableCustomers: FactoryResetCustomerSummary[] = [];
  for (const doc of snapshot.usersSnap.docs) {
    const data = doc.data();
    const uid = doc.id;
    const email = String(data.email || "").trim().toLowerCase();
    const isAdminUser = adminUids.has(uid) || adminEmails.has(email);
    const hasLivePurchase = live.liveBuyerUids.has(uid);
    if (isAdminUser || hasLivePurchase) continue;

    const [addrCountSnap, cartCountSnap] = await Promise.all([
      doc.ref.collection("addresses").count().get(),
      doc.ref.collection("cart").count().get(),
    ]);
    selectableCustomers.push({
      uid,
      email: String(data.email || ""),
      displayName: String(data.displayName || ""),
      createdAtIso: toIsoOrNull(data.createdAt),
      testOrderCount: testOrderCountByUid.get(uid) || 0,
      liveOrderCount: 0,
      isAdmin: false,
      addressCount: addrCountSnap.data().count,
      cartCount: cartCountSnap.data().count,
    });
  }

  const sortDesc = <T extends { createdAtIso: string | null }>(items: T[]): T[] =>
    items.sort((a, b) => (b.createdAtIso || "").localeCompare(a.createdAtIso || ""));

  return {
    ok: true,
    scannedAtIso: new Date().toISOString(),
    razorpayServerMode: getRazorpayKeyPrefixMode(),
    counts: {
      testOrders: testOrders.length,
      testPayments: testPayments.length,
      unmarkedLegacyOrders: unmarkedLegacyOrders.length,
      codOrders: codOrders.length,
      codPayments: codPaymentsCount,
      activityLogsForTestOrders,
      linkedWebhookEvents,
      linkedEmailOutbox,
      reviewsTotal: reviews.length,
      selectableCustomerProfiles: selectableCustomers.length,
      protectedLiveOrders: live.liveOrderCount,
      protectedLivePayments: live.livePaymentCount,
      protectedProducts: snapshot.productsCount,
      protectedAdmins: snapshot.adminsSnap.size + 1,
    },
    testOrders: sortDesc(testOrders),
    testPayments: sortDesc(testPayments),
    unmarkedLegacyOrders: sortDesc(unmarkedLegacyOrders),
    codOrders: sortDesc(codOrders),
    reviews: sortDesc(reviews),
    selectableCustomers: sortDesc(selectableCustomers),
    protectedItems: PROTECTED_ITEMS_SUMMARY,
  };
}

async function resolveDeletionPlan(
  db: Firestore,
  selection: FactoryResetSelection
): Promise<ResolvedDeletionPlan> {
  const snapshot = await loadDbSnapshot(db);
  const { adminUids, adminEmails } = getAdminUidAndEmailSets(snapshot.adminsSnap);
  const live = getLiveProtectionSets(snapshot);

  const legacyAllowSet = new Set(selection.includeUnmarkedLegacyOrderIds);
  const codAllowSet = new Set(selection.includeCodOrderIds);
  const reviewAllowSet = new Set(selection.includeReviewIds);
  const customerAllowSet = new Set(selection.includeCustomerUids);

  const selectedOrderDocsRaw: Array<{ id: string; ref: DocumentReference; data: DocumentData }> = [];
  const selectedOrderIds = new Set<string>();
  const selectedRzpOrderIds = new Set<string>();
  const selectedRzpPaymentIds = new Set<string>();
  const selectedCodOrderIds = new Set<string>();

  for (const doc of snapshot.ordersSnap.docs) {
    const data = doc.data();
    // HARD BLOCK: never delete any live order
    if (isOrderHardProtected(data)) continue;

    const shouldDelete =
      (selection.includeTestOrders && isOrderDefaultTest(data)) ||
      (legacyAllowSet.has(doc.id) && isOrderUnmarkedLegacy(data)) ||
      (codAllowSet.has(doc.id) && isOrderCod(data));

    if (!shouldDelete) continue;

    selectedOrderDocsRaw.push({ id: doc.id, ref: doc.ref, data });
    selectedOrderIds.add(doc.id);
    if (isOrderCod(data)) selectedCodOrderIds.add(doc.id);
    if (data.razorpayOrderId) selectedRzpOrderIds.add(String(data.razorpayOrderId));
    if (data.razorpayPaymentId) selectedRzpPaymentIds.add(String(data.razorpayPaymentId));
  }

  // Load activity subcollection docs for selected orders only
  const orderDocs = await Promise.all(
    selectedOrderDocsRaw.map(async (item) => {
      const actSnap = await item.ref.collection("activity").get();
      return {
        ...item,
        activityDocs: actSnap.docs.map((a) => ({ id: a.id, ref: a.ref, data: a.data() })),
      };
    })
  );

  const paymentDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData }> = [];
  for (const doc of snapshot.paymentsSnap.docs) {
    const data = doc.data();
    // HARD BLOCK: never delete any live payment
    if (isPaymentHardProtected(data)) continue;

    const isTestPay = selection.includeTestPayments && isPaymentDefaultTest(data);
    const isLinkedSelectedCodPay =
      String(data.mode || "").trim().toLowerCase() === "cod" &&
      Boolean(data.orderId) &&
      selectedCodOrderIds.has(String(data.orderId));

    if (!isTestPay && !isLinkedSelectedCodPay) continue;

    paymentDocs.push({ id: doc.id, ref: doc.ref, data });
    if (data.razorpayOrderId) selectedRzpOrderIds.add(String(data.razorpayOrderId));
    if (data.paymentId) selectedRzpPaymentIds.add(String(data.paymentId));
  }

  const webhookEventDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData }> = [];
  for (const doc of snapshot.webhookSnap.docs) {
    const data = doc.data();
    const pid = String(data.paymentId || "");
    const rzpOid = String(data.razorpayOrderId || "");
    // Never remove logs touching live orders/payments
    if ((pid && live.liveRazorpayPaymentIds.has(pid)) || (rzpOid && live.liveRazorpayOrderIds.has(rzpOid))) {
      continue;
    }
    if ((pid && selectedRzpPaymentIds.has(pid)) || (rzpOid && selectedRzpOrderIds.has(rzpOid))) {
      webhookEventDocs.push({ id: doc.id, ref: doc.ref, data });
    }
  }

  const emailOutboxDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData }> = [];
  for (const doc of snapshot.emailSnap.docs) {
    const data = doc.data();
    const oid = String(data.orderId || "");
    const pid = String(data.paymentId || "");
    // Never remove email logs touching live orders/payments
    if ((oid && live.liveOrderIds.has(oid)) || (pid && live.liveRazorpayPaymentIds.has(pid))) {
      continue;
    }
    if ((oid && selectedOrderIds.has(oid)) || (pid && selectedRzpPaymentIds.has(pid))) {
      emailOutboxDocs.push({ id: doc.id, ref: doc.ref, data });
    }
  }

  const reviewDocs: Array<{ id: string; ref: DocumentReference; data: DocumentData }> = [];
  for (const doc of snapshot.reviewsSnap.docs) {
    if (reviewAllowSet.has(doc.id)) {
      reviewDocs.push({ id: doc.id, ref: doc.ref, data: doc.data() });
    }
  }

  const customerDocsRaw: Array<{ uid: string; ref: DocumentReference; data: DocumentData }> = [];
  for (const doc of snapshot.usersSnap.docs) {
    if (!customerAllowSet.has(doc.id)) continue;
    const data = doc.data();
    const email = String(data.email || "").trim().toLowerCase();
    // HARD BLOCK: never delete admin profile docs or live buyers
    if (adminUids.has(doc.id) || adminEmails.has(email) || live.liveBuyerUids.has(doc.id)) {
      continue;
    }
    customerDocsRaw.push({ uid: doc.id, ref: doc.ref, data });
  }

  const customerDocs = await Promise.all(
    customerDocsRaw.map(async (cust) => {
      const [addrSnap, cartSnap] = await Promise.all([
        cust.ref.collection("addresses").get(),
        cust.ref.collection("cart").get(),
      ]);
      return {
        ...cust,
        addresses: addrSnap.docs.map((a) => ({ id: a.id, ref: a.ref, data: a.data() })),
        cart: cartSnap.docs.map((c) => ({ id: c.id, ref: c.ref, data: c.data() })),
      };
    })
  );

  const activityLogsCount = orderDocs.reduce((acc, o) => acc + o.activityDocs.length, 0);
  const customerSubdocsCount = customerDocs.reduce((acc, c) => acc + c.addresses.length + c.cart.length, 0);
  const totalDocuments =
    orderDocs.length +
    paymentDocs.length +
    activityLogsCount +
    webhookEventDocs.length +
    emailOutboxDocs.length +
    reviewDocs.length +
    customerDocs.length +
    customerSubdocsCount;

  const skippedProtectedCount =
    live.liveOrderCount +
    live.livePaymentCount +
    snapshot.productsCount +
    snapshot.adminsSnap.size;

  return {
    orderDocs,
    paymentDocs,
    webhookEventDocs,
    emailOutboxDocs,
    reviewDocs,
    customerDocs,
    skippedProtectedCount,
    counts: {
      orders: orderDocs.length,
      payments: paymentDocs.length,
      activityLogs: activityLogsCount,
      webhookEvents: webhookEventDocs.length,
      emailOutbox: emailOutboxDocs.length,
      reviews: reviewDocs.length,
      customerProfiles: customerDocs.length,
      customerSubdocs: customerSubdocsCount,
      totalDocuments,
    },
  };
}

export async function runFactoryResetBackup(
  db: Firestore,
  adminCaller: { uid: string; email: string },
  rawSelection: unknown
): Promise<FactoryResetBackupResponse> {
  const selection = normalizeSelection(rawSelection);
  const plan = await resolveDeletionPlan(db, selection);
  const now = new Date();
  const backupId = `backup_${now.getTime()}_${crypto.randomBytes(4).toString("hex")}`;
  const dateStamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const filename = `daymark-test-data-backup-${dateStamp}.json`;

  const backupObject = {
    schemaVersion: 1,
    project: "daymark-store",
    backupId,
    createdAtIso: now.toISOString(),
    createdByAdminEmail: adminCaller.email,
    createdByAdminUid: adminCaller.uid,
    razorpayServerMode: getRazorpayKeyPrefixMode(),
    note: "Verified pre-reset backup containing ONLY the test records selected for Factory Reset. Products, images, stock, accounts, settings, and live records are untouched.",
    counts: plan.counts,
    collections: {
      orders: plan.orderDocs.map((o) => ({
        id: o.id,
        data: serializeFirestoreValue(o.data),
        activity: o.activityDocs.map((a) => ({ id: a.id, data: serializeFirestoreValue(a.data) })),
      })),
      payments: plan.paymentDocs.map((p) => ({
        id: p.id,
        data: serializeFirestoreValue(p.data),
      })),
      webhookEvents: plan.webhookEventDocs.map((w) => ({
        id: w.id,
        data: serializeFirestoreValue(w.data),
      })),
      emailOutbox: plan.emailOutboxDocs.map((e) => ({
        id: e.id,
        data: serializeFirestoreValue(e.data),
      })),
      reviews: plan.reviewDocs.map((r) => ({
        id: r.id,
        data: serializeFirestoreValue(r.data),
      })),
      users: plan.customerDocs.map((u) => ({
        uid: u.uid,
        data: serializeFirestoreValue(u.data),
        addresses: u.addresses.map((a) => ({ id: a.id, data: serializeFirestoreValue(a.data) })),
        cart: u.cart.map((c) => ({ id: c.id, data: serializeFirestoreValue(c.data) })),
      })),
    },
  };

  const backupPayloadJson = JSON.stringify(backupObject, null, 2);
  const sha256 = crypto.createHash("sha256").update(backupPayloadJson, "utf8").digest("hex");
  const expiresAtMs = now.getTime() + BACKUP_TOKEN_TTL_MS;
  const verificationToken = signBackupToken({
    backupId,
    adminUid: adminCaller.uid,
    sha256,
    selectionDigest: computeSelectionDigest(selection),
    documentCount: plan.counts.totalDocuments,
    issuedAtMs: now.getTime(),
    expiresAtMs,
  });

  return {
    ok: true,
    backupId,
    createdAtIso: now.toISOString(),
    filename,
    sha256,
    verificationToken,
    expiresAtIso: new Date(expiresAtMs).toISOString(),
    documentCount: plan.counts.totalDocuments,
    counts: plan.counts,
    backupPayloadJson,
  };
}

function assertNotProtectedRef(ref: DocumentReference): void {
  const segments = ref.path.split("/");
  const rootCollection = segments[0] || "";
  if (PROTECTED_COLLECTIONS.has(rootCollection)) {
    throw new Error(`Safety block: refused to delete from protected collection "${rootCollection}".`);
  }
}

async function deleteRefsInBatches(db: Firestore, refs: DocumentReference[]): Promise<void> {
  for (let i = 0; i < refs.length; i += DELETE_BATCH_LIMIT) {
    const chunk = refs.slice(i, i + DELETE_BATCH_LIMIT);
    const batch = db.batch();
    for (const ref of chunk) {
      assertNotProtectedRef(ref);
      batch.delete(ref);
    }
    await batch.commit();
  }
}

export async function runFactoryResetExecute(
  db: Firestore,
  adminCaller: { uid: string; email: string; authTime?: number },
  input: {
    selection: unknown;
    backupVerificationToken: string;
    backupSha256: string;
    confirmationPhrase: string;
    acknowledgedBackupSaved: boolean;
    acknowledgedTestOnly: boolean;
  }
): Promise<FactoryResetReportRecord> {
  // 1. Server-enforced recent Admin re-authentication check
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    typeof adminCaller.authTime !== "number" ||
    adminCaller.authTime <= 0 ||
    nowSec - adminCaller.authTime > MAX_REAUTH_AGE_SECONDS
  ) {
    throw new Error("Admin re-authentication required. Please re-authenticate and retry.");
  }

  // 2. Two-step confirmation checks enforced server-side
  if (!input.acknowledgedBackupSaved || !input.acknowledgedTestOnly) {
    throw new Error("Please complete both confirmation checkboxes before resetting.");
  }
  if (String(input.confirmationPhrase || "").trim() !== REQUIRED_CONFIRM_PHRASE) {
    throw new Error(`Confirmation phrase must match "${REQUIRED_CONFIRM_PHRASE}" exactly.`);
  }

  // 3. Verify HMAC-signed backup verification token & SHA-256 hash
  const selection = normalizeSelection(input.selection);
  const tokenPayload = verifyBackupToken(input.backupVerificationToken);
  if (tokenPayload.adminUid !== adminCaller.uid) {
    throw new Error("Backup verification token belongs to a different admin session.");
  }
  if (tokenPayload.sha256 !== String(input.backupSha256 || "").trim().toLowerCase()) {
    throw new Error("Backup SHA-256 checksum mismatch. Please create a fresh verified backup.");
  }
  if (tokenPayload.selectionDigest !== computeSelectionDigest(selection)) {
    throw new Error("Selection changed after backup was created. Please create a fresh backup.");
  }

  // 4. Re-resolve deletion plan under fresh safety filters
  const plan = await resolveDeletionPlan(db, selection);
  if (plan.counts.totalDocuments === 0) {
    throw new Error("No eligible test records were found to delete.");
  }

  // 5. Refuse if new records appeared that were NOT in the verified backup
  if (plan.counts.totalDocuments > tokenPayload.documentCount) {
    throw new Error(
      "New test records appeared since your backup was created. Please run Preview and Backup again."
    );
  }

  // 6. Gather exact refs — subcollections deleted before parent docs
  const refsToDelete: DocumentReference[] = [];
  for (const order of plan.orderDocs) {
    for (const act of order.activityDocs) refsToDelete.push(act.ref);
    refsToDelete.push(order.ref);
  }
  for (const pay of plan.paymentDocs) refsToDelete.push(pay.ref);
  for (const wh of plan.webhookEventDocs) refsToDelete.push(wh.ref);
  for (const mail of plan.emailOutboxDocs) refsToDelete.push(mail.ref);
  for (const rev of plan.reviewDocs) refsToDelete.push(rev.ref);
  for (const cust of plan.customerDocs) {
    for (const addr of cust.addresses) refsToDelete.push(addr.ref);
    for (const cartItem of cust.cart) refsToDelete.push(cartItem.ref);
    refsToDelete.push(cust.ref);
  }

  await deleteRefsInBatches(db, refsToDelete);

  // 7. Write immutable server-only Reset Report
  const resetId = `reset_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const razorpayModeAtReset = getRazorpayKeyPrefixMode();
  const reportDoc = {
    resetId,
    executedAt: FieldValue.serverTimestamp(),
    adminUid: adminCaller.uid,
    adminEmail: adminCaller.email,
    deletedOrdersCount: plan.counts.orders,
    deletedPaymentsCount: plan.counts.payments,
    deletedActivityCount: plan.counts.activityLogs,
    deletedWebhookEventsCount: plan.counts.webhookEvents,
    deletedEmailOutboxCount: plan.counts.emailOutbox,
    deletedReviewsCount: plan.counts.reviews,
    deletedCustomerProfilesCount: plan.counts.customerProfiles,
    deletedCustomerSubdocsCount: plan.counts.customerSubdocs,
    totalDeletedRecords: plan.counts.totalDocuments,
    backupSha256: tokenPayload.sha256,
    backupDocumentCount: tokenPayload.documentCount,
    razorpayModeAtReset,
    skippedProtectedCount: plan.skippedProtectedCount,
  };

  const reportRef = db.collection("factoryResetLogs").doc(resetId);
  await reportRef.set(reportDoc);
  const savedSnap = await reportRef.get();
  const savedData = savedSnap.data() || {};

  return {
    resetId,
    executedAtIso: toIsoOrNull(savedData.executedAt) || new Date().toISOString(),
    adminUid: adminCaller.uid,
    adminEmail: adminCaller.email,
    deletedOrdersCount: plan.counts.orders,
    deletedPaymentsCount: plan.counts.payments,
    deletedActivityCount: plan.counts.activityLogs,
    deletedWebhookEventsCount: plan.counts.webhookEvents,
    deletedEmailOutboxCount: plan.counts.emailOutbox,
    deletedReviewsCount: plan.counts.reviews,
    deletedCustomerProfilesCount: plan.counts.customerProfiles,
    deletedCustomerSubdocsCount: plan.counts.customerSubdocs,
    totalDeletedRecords: plan.counts.totalDocuments,
    backupSha256: tokenPayload.sha256,
    backupDocumentCount: tokenPayload.documentCount,
    razorpayModeAtReset,
    skippedProtectedCount: plan.skippedProtectedCount,
  };
}

export async function fetchFactoryResetHistory(
  db: Firestore,
  limitCount = 20
): Promise<FactoryResetReportRecord[]> {
  const snap = await db
    .collection("factoryResetLogs")
    .orderBy("executedAt", "desc")
    .limit(Math.max(1, Math.min(50, limitCount)))
    .get();

  return snap.docs.map((doc) => {
    const d = doc.data();
    return {
      resetId: String(d.resetId || doc.id),
      executedAtIso: toIsoOrNull(d.executedAt),
      adminUid: String(d.adminUid || ""),
      adminEmail: String(d.adminEmail || ""),
      deletedOrdersCount: Number(d.deletedOrdersCount || 0),
      deletedPaymentsCount: Number(d.deletedPaymentsCount || 0),
      deletedActivityCount: Number(d.deletedActivityCount || 0),
      deletedWebhookEventsCount: Number(d.deletedWebhookEventsCount || 0),
      deletedEmailOutboxCount: Number(d.deletedEmailOutboxCount || 0),
      deletedReviewsCount: Number(d.deletedReviewsCount || 0),
      deletedCustomerProfilesCount: Number(d.deletedCustomerProfilesCount || 0),
      deletedCustomerSubdocsCount: Number(d.deletedCustomerSubdocsCount || 0),
      totalDeletedRecords: Number(d.totalDeletedRecords || 0),
      backupSha256: String(d.backupSha256 || ""),
      backupDocumentCount: Number(d.backupDocumentCount || 0),
      razorpayModeAtReset: d.razorpayModeAtReset === "live" ? "live" : "test",
      skippedProtectedCount: Number(d.skippedProtectedCount || 0),
    };
  });
}

export function getFactoryResetServerMode(): FactoryResetRazorpayMode {
  return getRazorpayKeyPrefixMode();
}
