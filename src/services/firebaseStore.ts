import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryConstraint,
} from "firebase/firestore";
import { deleteObject, getDownloadURL, ref, uploadBytesResumable } from "firebase/storage";
import { reload, signOut, type User } from "firebase/auth";
import {
  DEFAULT_SHIPPING_SETTINGS,
  isValidIndianPincode,
  type DeliveryStatus,
  type OrderActivityEvent,
  type OrderActivityEventType,
  type OrderLifecycleStatus,
  type PaymentOption,
  type PaymentStatus,
  type PublicShippingConfig,
  type RefundLifecycleStatus,
  type ShippingSettings,
  type StoredOrderRecord,
} from "../../shared/shippingTypes";
import {
  PRODUCTS,
  type CustomerReview,
  type Product,
  type RoastType,
} from "../data/products";
import {
  ADMIN_BOOTSTRAP_EMAIL,
  auth,
  clampStr,
  db,
  handleFirestoreError,
  OperationType,
  storage,
  toSlugId,
} from "../lib/firebase";
import {
  AuthSessionError,
  classifyInvalidAuthError,
  clearLocalAuthSessionData,
  isAuthNetworkError,
} from "../utils/authSession";
import { resolveOptimizedAssetUrl } from "../components/ResilientImage";
import { optimizeImageForUpload } from "../utils/imageOptimize";

let lastVerifiedAtMs = 0;

function isFirestoreOfflineError(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code || "").toLowerCase();
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error || "").toLowerCase();
  return (
    code === "unavailable" ||
    msg.includes("client is offline") ||
    msg.includes("could not reach cloud firestore") ||
    msg.includes("network-request-failed")
  );
}

/**
 * Forces a live Firebase Auth check (`reload` + fresh ID token) before
 * sensitive operations like order placement. Immediately clears local state
 * and signs out if the user was deleted, disabled, or revoked.
 */
export async function requireActiveVerifiedAuthUser(
  expectedUid?: string,
  options?: { forceFresh?: boolean }
): Promise<User> {
  const forceFresh = options?.forceFresh ?? true;
  const active = auth.currentUser;
  if (!active) {
    clearLocalAuthSessionData();
    throw new AuthSessionError("AUTH_LOGGED_OUT");
  }
  if (expectedUid && active.uid !== expectedUid) {
    throw new AuthSessionError("AUTH_UID_MISMATCH");
  }

  const shouldHitServer = forceFresh || Date.now() - lastVerifiedAtMs > 120_000;
  if (shouldHitServer) {
    try {
      await reload(active);
      await active.getIdToken(true);
      lastVerifiedAtMs = Date.now();
    } catch (error) {
      const classified = classifyInvalidAuthError(error);
      if (classified) {
        await signOut(auth).catch(() => undefined);
        clearLocalAuthSessionData();
        throw classified;
      }
      if (isAuthNetworkError(error)) {
        if (forceFresh) {
          throw new Error(
            "Unable to verify your account right now. Please check your internet connection and try again."
          );
        }
        // For non-order routine calls, continue with the cached verified token;
        // Firestore security rules still enforce auth, email verification, and active profile server-side.
      } else {
        await signOut(auth).catch(() => undefined);
        clearLocalAuthSessionData();
        throw new AuthSessionError("AUTH_SESSION_INVALID");
      }
    }
  }

  const tokenRes = await active.getIdTokenResult();
  if (!active.emailVerified || tokenRes.claims.email_verified !== true) {
    throw new AuthSessionError("AUTH_UNVERIFIED");
  }
  return active;
}

export interface CatalogProduct extends Product {
  categoryId: string;
  origin: string;
  storagePath?: string;
  additionalImages: string[];
  additionalStoragePaths?: string[];
  stock: number;
  isAvailable: boolean;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CategoryRecord {
  id: string;
  name: string;
  description: string;
  active: boolean;
  sortOrder: number;
}

export interface OriginRecord {
  id: string;
  name: string;
  description: string;
  active: boolean;
  sortOrder: number;
}

export interface SiteContentRecord {
  id: string;
  announcementText: string;
  heroEyebrow: string;
  heroTitleLine1: string;
  heroTitleLine2: string;
  heroLead: string;
  heroImage: string;
  approachEyebrow: string;
  approachTitleLine1: string;
  approachTitleLine2: string;
  approachText: string;
  approachImage: string;
  roastScheduleNote: string;
  footerTagline: string;
  featuredProductIds?: string[];
}

export interface ReviewRecord extends CustomerReview {
  userId: string;
  approved: boolean;
  createdAt?: string;
}

export interface CustomerProfile {
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  defaultPincode: string;
  coffeePreference?: "whole-bean" | "ground";
  lastLoginAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CustomerAddress {
  id: string;
  userId: string;
  label: string;
  firstName: string;
  lastName: string;
  phone: string;
  address: string;
  apartment: string;
  city: string;
  state: string;
  postal: string;
  isDefault: boolean;
}

export interface AdminOrderRecord extends StoredOrderRecord {
  id: string;
  userId: string;
  trackingNumber: string;
  updatedAt?: string;
}

export interface AdminMemberRecord {
  uid: string;
  email: string;
  addedBy: string;
  createdAt?: string;
}

export const DEFAULT_SITE_CONTENT: SiteContentRecord = {
  id: "storefront",
  announcementText: "FREE SHIPPING ON ORDERS ₹1,500+ · ROASTED MONDAY–THURSDAY",
  heroEyebrow: "01 / The Morning Collection",
  heroTitleLine1: "Better days",
  heroTitleLine2: "start here.",
  heroLead: "Specialty coffee for the small ritual that makes a big difference.",
  heroImage: "/assets/aistudio/Morning_coffee_campaign_55f4ca95.webp",
  approachEyebrow: "Our Approach",
  approachTitleLine1: "Good coffee,",
  approachTitleLine2: "no guesswork.",
  approachText:
    "We source for sweetness, roast in small batches, and put everything you need to know right on the bag.",
  approachImage: "/assets/aistudio/Slow_morning_pour-over_e76b8985.webp",
  roastScheduleNote: "We roast Monday–Thursday and ship at peak freshness.",
  footerTagline:
    "Small-batch coffee for better mornings. Roasted Monday–Thursday in 12 oz (340 g) whole bean bags.",
};

export const DEFAULT_CATEGORIES: CategoryRecord[] = [
  {
    id: "house-blend",
    name: "House Blend",
    description: "Approachable everyday blends roasted for balanced sweetness.",
    active: true,
    sortOrder: 1,
  },
  {
    id: "single-origin",
    name: "Single Origin",
    description: "Traceable micro-lots celebrating regional terroir and clarity.",
    active: true,
    sortOrder: 2,
  },
  {
    id: "decaf-blend",
    name: "Decaf Blend",
    description: "Full-bodied decaf crafted for evening cups without caffeine.",
    active: true,
    sortOrder: 3,
  },
];

export const DEFAULT_ORIGINS: OriginRecord[] = [
  {
    id: "house-blend",
    name: "House Blend",
    description: "Signature DAYMARK everyday balanced blends.",
    active: true,
    sortOrder: 1,
  },
  {
    id: "colombia",
    name: "Colombia",
    description: "Washed & honey-processed Andean harvests with stone-fruit sweetness.",
    active: true,
    sortOrder: 2,
  },
  {
    id: "ethiopia",
    name: "Ethiopia",
    description: "High-elevation floral and bergamot heirloom lots.",
    active: true,
    sortOrder: 3,
  },
  {
    id: "decaf-blend",
    name: "Decaf Blend",
    description: "Naturally decaffeinated roasts for calm evening rituals.",
    active: true,
    sortOrder: 4,
  },
];

export const DEFAULT_CATALOG_PRODUCTS: CatalogProduct[] = PRODUCTS.map((p, index) => ({
  ...p,
  categoryId: toSlugId(p.category, "cat"),
  origin: p.origin || p.category,
  additionalImages: Array.isArray(p.additionalImages) ? p.additionalImages : [],
  additionalStoragePaths: [],
  stock: 42,
  isAvailable: true,
  sortOrder: index + 1,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
}));

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (val && typeof val === "object" && "toDate" in val && typeof (val as { toDate: () => Date }).toDate === "function") {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === "string" && val.trim()) return val;
  return new Date().toISOString();
}

function optionalTimestampToIso(val: unknown): string | undefined {
  if (val === null || val === undefined || val === "") return undefined;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    val &&
    typeof val === "object" &&
    "toDate" in val &&
    typeof (val as { toDate: () => Date }).toDate === "function"
  ) {
    try {
      const d = (val as { toDate: () => Date }).toDate();
      return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
    } catch {
      return undefined;
    }
  }
  if (val && typeof val === "object" && "seconds" in val) {
    const secs = Number((val as { seconds?: unknown }).seconds);
    if (Number.isFinite(secs) && secs > 0) {
      const nanos = Number((val as { nanoseconds?: unknown }).nanoseconds) || 0;
      return new Date(secs * 1000 + nanos / 1e6).toISOString();
    }
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return undefined;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  return undefined;
}

function normalizeProductDoc(id: string, data: Record<string, unknown>, idx: number): CatalogProduct {
  const roastVal = data.roast === "light" || data.roast === "medium" || data.roast === "decaf"
    ? (data.roast as RoastType)
    : "medium";
  const dims = (data.dimensionsCm && typeof data.dimensionsCm === "object"
    ? data.dimensionsCm
    : {}) as Record<string, unknown>;
  const stockNum =
    typeof data.stock === "number" && Number.isFinite(data.stock)
      ? Math.max(0, Math.floor(data.stock))
      : 0;
  const categoryName = String(data.category || "House Blend");
  const originName = String(data.origin || categoryName);
  const additionalImages = Array.isArray(data.additionalImages)
    ? data.additionalImages
        .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
        .map(resolveOptimizedAssetUrl)
        .slice(0, 8)
    : [];
  const additionalStoragePaths = Array.isArray(data.additionalStoragePaths)
    ? data.additionalStoragePaths.filter((u): u is string => typeof u === "string" && u.trim().length > 0).slice(0, 8)
    : [];

  return {
    id,
    name: String(data.name || "Untitled Coffee"),
    category: categoryName,
    categoryId: String(data.categoryId || toSlugId(categoryName)),
    origin: originName,
    notes: String(data.notes || "Balanced · sweet"),
    price: typeof data.price === "number" ? data.price : 450,
    roast: roastVal,
    bg: String(data.bg || "#F9CB55"),
    image: resolveOptimizedAssetUrl(String(data.image || "/images/first-light.svg")),
    storagePath: typeof data.storagePath === "string" ? data.storagePath : undefined,
    additionalImages,
    additionalStoragePaths,
    fallbackImage: String(data.fallbackImage || "/images/first-light.svg"),
    description: String(data.description || ""),
    brewTip: String(data.brewTip || "18 g coffee to 290 ml water at 93°C."),
    weight: String(data.weight || "12 oz (340 g)"),
    weightGrams: typeof data.weightGrams === "number" ? data.weightGrams : 340,
    grossWeightGrams: typeof data.grossWeightGrams === "number" ? data.grossWeightGrams : 365,
    dimensionsCm: {
      length: typeof dims.length === "number" ? dims.length : 22,
      width: typeof dims.width === "number" ? dims.width : 13,
      height: typeof dims.height === "number" ? dims.height : 9,
    },
    stock: stockNum,
    isAvailable: stockNum > 0 && (typeof data.isAvailable === "boolean" ? data.isAvailable : true),
    sortOrder: typeof data.sortOrder === "number" ? data.sortOrder : idx + 1,
    createdAt: data.createdAt ? timestampToIso(data.createdAt) : undefined,
    updatedAt: data.updatedAt ? timestampToIso(data.updatedAt) : undefined,
  };
}

// ---------- Public Storefront Fetches & Live Subscriptions ----------

export async function fetchProductsFromFirestore(): Promise<CatalogProduct[]> {
  const path = "products";
  try {
    const q = query(collection(db, path), orderBy("sortOrder", "asc"), limit(200));
    const snap = await getDocs(q);
    if (snap.empty) return [];
    return snap.docs.map((d, i) => normalizeProductDoc(d.id, d.data() as Record<string, unknown>, i));
  } catch (error) {
    if (isFirestoreOfflineError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeCatalogProducts(
  onData: (products: CatalogProduct[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = query(collection(db, "products"), orderBy("sortOrder", "asc"), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d, i) =>
        normalizeProductDoc(d.id, d.data() as Record<string, unknown>, i)
      );
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export function subscribeFilteredShopProducts(
  filters: { roast: "all" | RoastType; origin: string; category: string },
  onData: (products: CatalogProduct[]) => void,
  onError?: (err: Error) => void
): () => void {
  const constraints: QueryConstraint[] = [];
  if (filters.roast !== "all") {
    constraints.push(where("roast", "==", filters.roast));
  } else if (filters.origin !== "all") {
    constraints.push(where("origin", "==", filters.origin));
  } else if (filters.category !== "all") {
    constraints.push(where("category", "==", filters.category));
  } else {
    constraints.push(orderBy("sortOrder", "asc"));
  }
  constraints.push(limit(200));

  const q = query(collection(db, "products"), ...constraints);
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d, i) => normalizeProductDoc(d.id, d.data() as Record<string, unknown>, i))
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export async function fetchCategoriesFromFirestore(): Promise<CategoryRecord[]> {
  const path = "categories";
  try {
    const q = query(collection(db, path), orderBy("sortOrder", "asc"), limit(50));
    const snap = await getDocs(q);
    if (snap.empty) return [];
    return snap.docs.map((d, i) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        name: String(data.name || d.id),
        description: String(data.description || ""),
        active: typeof data.active === "boolean" ? data.active : true,
        sortOrder: typeof data.sortOrder === "number" ? data.sortOrder : i + 1,
      };
    });
  } catch (error) {
    if (isFirestoreOfflineError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchOriginsFromFirestore(): Promise<OriginRecord[]> {
  const path = "origins";
  try {
    const q = query(collection(db, path), orderBy("sortOrder", "asc"), limit(50));
    const snap = await getDocs(q);
    if (snap.empty) return [];
    return snap.docs.map((d, i) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        name: String(data.name || d.id),
        description: String(data.description || ""),
        active: typeof data.active === "boolean" ? data.active : true,
        sortOrder: typeof data.sortOrder === "number" ? data.sortOrder : i + 1,
      };
    });
  } catch (error) {
    if (isFirestoreOfflineError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchSiteContentFromFirestore(): Promise<SiteContentRecord | null> {
  const path = "siteContent/storefront";
  try {
    const snap = await getDoc(doc(db, "siteContent", "storefront"));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      id: snap.id,
      announcementText: String(data.announcementText || DEFAULT_SITE_CONTENT.announcementText),
      heroEyebrow: String(data.heroEyebrow || DEFAULT_SITE_CONTENT.heroEyebrow),
      heroTitleLine1: String(data.heroTitleLine1 || DEFAULT_SITE_CONTENT.heroTitleLine1),
      heroTitleLine2: String(data.heroTitleLine2 ?? DEFAULT_SITE_CONTENT.heroTitleLine2),
      heroLead: String(data.heroLead || DEFAULT_SITE_CONTENT.heroLead),
      heroImage: resolveOptimizedAssetUrl(String(data.heroImage || DEFAULT_SITE_CONTENT.heroImage)),
      approachEyebrow: String(data.approachEyebrow || DEFAULT_SITE_CONTENT.approachEyebrow),
      approachTitleLine1: String(data.approachTitleLine1 || DEFAULT_SITE_CONTENT.approachTitleLine1),
      approachTitleLine2: String(data.approachTitleLine2 ?? DEFAULT_SITE_CONTENT.approachTitleLine2),
      approachText: String(data.approachText || DEFAULT_SITE_CONTENT.approachText),
      approachImage: resolveOptimizedAssetUrl(String(data.approachImage || DEFAULT_SITE_CONTENT.approachImage)),
      roastScheduleNote: String(data.roastScheduleNote || DEFAULT_SITE_CONTENT.roastScheduleNote),
      footerTagline: String(data.footerTagline || DEFAULT_SITE_CONTENT.footerTagline),
      featuredProductIds: Array.isArray(data.featuredProductIds)
        ? data.featuredProductIds
            .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
            .slice(0, 8)
        : undefined,
    };
  } catch (error) {
    if (isFirestoreOfflineError(error)) return null;
    handleFirestoreError(error, OperationType.GET, path);
  }
}

function mapReviewDoc(id: string, data: Record<string, unknown>): ReviewRecord {
  const ratingVal = Number(data.rating);
  return {
    id,
    userId: String(data.userId || ""),
    author: String(data.author || "Customer"),
    city: String(data.city || ""),
    productId: String(data.productId || ""),
    productName: String(data.productName || "DAYMARK Coffee"),
    rating: Number.isFinite(ratingVal) ? Math.max(1, Math.min(5, Math.round(ratingVal))) : 5,
    title: String(data.title || ""),
    quote: String(data.quote || ""),
    brewMethod: String(data.brewMethod || "Pour-over"),
    approved: Boolean(data.approved),
    createdAt: timestampToIso(data.createdAt),
  };
}

export async function fetchReviewsFromFirestore(): Promise<ReviewRecord[]> {
  const path = "reviews";
  try {
    const q = query(collection(db, path), where("approved", "==", true), limit(100));
    const snap = await getDocs(q);
    if (snap.empty) return [];
    return snap.docs
      .map((d) => mapReviewDoc(d.id, d.data() as Record<string, unknown>))
      .filter((r) => r.userId !== "daymark-curated")
      .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  } catch (error) {
    if (isFirestoreOfflineError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeApprovedReviews(
  onData: (reviews: ReviewRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = query(collection(db, "reviews"), where("approved", "==", true), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapReviewDoc(d.id, d.data() as Record<string, unknown>))
        .filter((r) => r.userId !== "daymark-curated")
        .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export async function fetchShippingConfigFromFirestore(): Promise<ShippingSettings | null> {
  const path = "shippingConfig/default";
  try {
    const snap = await getDoc(doc(db, "shippingConfig", "default"));
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<ShippingSettings>;
    return {
      ...DEFAULT_SHIPPING_SETTINGS,
      ...data,
      zoneRules: {
        ...DEFAULT_SHIPPING_SETTINGS.zoneRules,
        ...(data.zoneRules || {}),
      },
      productWeights: {
        ...DEFAULT_SHIPPING_SETTINGS.productWeights,
        ...(data.productWeights || {}),
      },
      boxPresets: Array.isArray(data.boxPresets) ? data.boxPresets : DEFAULT_SHIPPING_SETTINGS.boxPresets,
      promoCodes: Array.isArray(data.promoCodes) ? data.promoCodes : DEFAULT_SHIPPING_SETTINGS.promoCodes,
      blockedPincodes: Array.isArray(data.blockedPincodes) ? data.blockedPincodes : [],
    };
  } catch (error) {
    if (isFirestoreOfflineError(error)) return null;
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function toPublicShippingConfig(settings: ShippingSettings): PublicShippingConfig {
  return {
    freeShippingThreshold: settings.freeShippingThreshold,
    freeShippingEvaluatesAfterDiscount: settings.freeShippingEvaluatesAfterDiscount,
    pickupPincode: settings.pickupPincode,
    pickupCity: settings.pickupCity,
    pickupState: settings.pickupState,
    volumetricDivisor: settings.volumetricDivisor,
    defaultPackagingWeightGrams: settings.defaultPackagingWeightGrams,
    productWeights: settings.productWeights,
    codEnabled: settings.codEnabled,
    codMaxOrderAmount: settings.codMaxOrderAmount,
    promoCodes: settings.promoCodes
      .filter((p) => p.active)
      .map((p) => ({
        code: p.code,
        type: p.type,
        value: p.value,
        minOrderAmount: p.minOrderAmount,
        description: p.description,
      })),
    courierMode: settings.courierMode,
    liveApiConfigured: false,
    liveApiVerified: false,
  };
}

// ---------- User Profile, Addresses & Cart ----------

const inFlightUserProfiles = new Map<string, Promise<CustomerProfile | null>>();
let inFlightEnableNetwork: Promise<void> | null = null;
let lastEnableNetworkAt = 0;

async function safeEnableNetwork(): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const now = Date.now();
  if (inFlightEnableNetwork) return inFlightEnableNetwork;
  if (now - lastEnableNetworkAt < 15_000) return;
  lastEnableNetworkAt = now;
  inFlightEnableNetwork = enableNetwork(db)
    .catch(() => undefined)
    .finally(() => {
      inFlightEnableNetwork = null;
    });
  return inFlightEnableNetwork;
}

function mapUserProfileDoc(uid: string, user: User, data: Record<string, unknown>): CustomerProfile {
  return {
    uid,
    email: String(data.email || user.email || ""),
    displayName: String(data.displayName || user.displayName || ""),
    phone: String(data.phone || ""),
    defaultPincode: String(data.defaultPincode || ""),
    coffeePreference: data.coffeePreference === "ground" ? "ground" : "whole-bean",
    lastLoginAt: optionalTimestampToIso(data.lastLoginAt),
    createdAt: optionalTimestampToIso(data.createdAt),
    updatedAt: optionalTimestampToIso(data.updatedAt),
  };
}

export async function recordUserLoginTimestamp(uid: string): Promise<void> {
  if (!uid || !SAFE_ORDER_ID_RE.test(uid)) return;
  try {
    await updateDoc(doc(db, "users", uid), {
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    /* non-fatal; profile may not exist yet for unverified signup */
  }
}

export async function ensureUserProfile(user: User): Promise<CustomerProfile | null> {
  if (!user.emailVerified) return null;
  const existingPromise = inFlightUserProfiles.get(user.uid);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<CustomerProfile | null> => {
    const path = `users/${user.uid}`;
    const docRef = doc(db, "users", user.uid);
    try {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        return mapUserProfileDoc(user.uid, user, snap.data() as Record<string, unknown>);
      }
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        try {
          await safeEnableNetwork();
          await new Promise((resolve) => globalThis.setTimeout(resolve, 800));
          const retrySnap = await getDoc(docRef);
          if (retrySnap.exists()) {
            return mapUserProfileDoc(user.uid, user, retrySnap.data() as Record<string, unknown>);
          }
          // Continue to creation flow only if retry succeeded and doc truly does not exist
        } catch (retryError) {
          if (isFirestoreOfflineError(retryError)) {
            return null;
          }
          handleFirestoreError(retryError, OperationType.GET, path);
        }
      } else {
        handleFirestoreError(error, OperationType.GET, path);
      }
    }

    let savedPref: "whole-bean" | "ground" = "whole-bean";
    try {
      const storedPref = window.localStorage.getItem("daymark-coffee-pref");
      if (storedPref === "ground") savedPref = "ground";
    } catch {
      /* storage unavailable */
    }

    const cleanEmail = clampStr(user.email || "customer@daymark.in", 160);
    const cleanName = clampStr(user.displayName || "", 100);

    try {
      return await runTransaction(db, async (tx) => {
        const txSnap = await tx.get(docRef);
        if (txSnap.exists()) {
          return mapUserProfileDoc(user.uid, user, txSnap.data() as Record<string, unknown>);
        }
        const payload = {
          uid: user.uid,
          email: cleanEmail,
          displayName: cleanName,
          phone: "",
          defaultPincode: "",
          coffeePreference: savedPref,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        tx.set(docRef, payload);
        return {
          uid: user.uid,
          email: cleanEmail,
          displayName: cleanName,
          phone: "",
          defaultPincode: "",
          coffeePreference: savedPref,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      });
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        return null;
      }
      // If another tab created the document concurrently, read it once cleanly
      const retrySnap = await getDoc(docRef).catch(() => null);
      if (retrySnap && retrySnap.exists()) {
        return mapUserProfileDoc(user.uid, user, retrySnap.data() as Record<string, unknown>);
      }
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  })();

  inFlightUserProfiles.set(user.uid, task);
  try {
    return await task;
  } finally {
    inFlightUserProfiles.delete(user.uid);
  }
}

export async function updateCustomerProfile(
  uid: string,
  patch: {
    displayName: string;
    phone: string;
    defaultPincode: string;
    email: string;
    coffeePreference?: "whole-bean" | "ground";
  }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await requireActiveVerifiedAuthUser(uid, { forceFresh: false });
    const updateBody: Record<string, unknown> = {
      displayName: clampStr(patch.displayName, 100),
      phone: clampStr(patch.phone, 20),
      defaultPincode: clampStr(patch.defaultPincode, 10),
      email: clampStr(patch.email, 160),
      updatedAt: serverTimestamp(),
    };
    if (patch.coffeePreference) {
      updateBody.coffeePreference = patch.coffeePreference;
    }
    await updateDoc(doc(db, "users", uid), updateBody);
  } catch (error) {
    if (error instanceof AuthSessionError || isAuthNetworkError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchUserAddresses(uid: string): Promise<CustomerAddress[]> {
  const path = `users/${uid}/addresses`;
  try {
    await requireActiveVerifiedAuthUser(uid, { forceFresh: false });
    const q = query(collection(db, "users", uid, "addresses"), limit(20));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        userId: String(data.userId || uid),
        label: String(data.label || "Home"),
        firstName: String(data.firstName || ""),
        lastName: String(data.lastName || ""),
        phone: String(data.phone || ""),
        address: String(data.address || ""),
        apartment: String(data.apartment || ""),
        city: String(data.city || ""),
        state: String(data.state || ""),
        postal: String(data.postal || ""),
        isDefault: Boolean(data.isDefault),
      };
    });
  } catch (error) {
    if (error instanceof AuthSessionError || isAuthNetworkError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveUserAddress(
  uid: string,
  input: Omit<CustomerAddress, "id" | "userId"> & { id?: string }
): Promise<CustomerAddress> {
  const isEditing = Boolean(input.id && input.id.trim().length >= 2);
  const id = isEditing ? toSlugId(input.id!, "addr") : `addr-${Date.now().toString(36)}`;
  const path = `users/${uid}/addresses/${id}`;
  const docRef = doc(db, "users", uid, "addresses", id);
  const cleanPostal = input.postal.replace(/\D/g, "").slice(0, 6);
  const cleanPhone = input.phone.replace(/\D/g, "").slice(0, 10);
  if (!clampStr(input.firstName, 60) || !clampStr(input.lastName, 60)) {
    throw new Error("Enter the recipient's first and last name.");
  }
  if (!clampStr(input.address, 200) || !clampStr(input.city, 80) || !clampStr(input.state, 80)) {
    throw new Error("Complete the street address, city, and state.");
  }
  if (cleanPhone && cleanPhone.length !== 10) {
    throw new Error("Enter a valid 10-digit mobile number.");
  }
  if (!isValidIndianPincode(cleanPostal)) {
    throw new Error("Enter a valid 6-digit Indian PIN code.");
  }

  try {
    await requireActiveVerifiedAuthUser(uid, { forceFresh: false });
    const colSnap = await getDocs(query(collection(db, "users", uid, "addresses"), limit(20)));
    const existingDoc = colSnap.docs.find((d) => d.id === id);
    const shouldBeDefault = Boolean(input.isDefault) || colSnap.docs.filter((d) => d.id !== id).length === 0;

    const record = {
      id,
      userId: uid,
      label: clampStr(input.label || "Home", 40),
      firstName: clampStr(input.firstName, 60),
      lastName: clampStr(input.lastName, 60),
      phone: cleanPhone,
      address: clampStr(input.address, 200),
      apartment: clampStr(input.apartment, 120),
      city: clampStr(input.city, 80),
      state: clampStr(input.state, 80),
      postal: cleanPostal,
      isDefault: shouldBeDefault,
      createdAt: existingDoc ? existingDoc.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    if (shouldBeDefault) {
      colSnap.docs.forEach((d) => {
        if (d.id !== id && Boolean(d.data().isDefault)) {
          batch.update(d.ref, {
            isDefault: false,
            updatedAt: serverTimestamp(),
          });
        }
      });
    }
    batch.set(docRef, record);
    await batch.commit();

    return {
      id,
      userId: uid,
      label: record.label,
      firstName: record.firstName,
      lastName: record.lastName,
      phone: record.phone,
      address: record.address,
      apartment: record.apartment,
      city: record.city,
      state: record.state,
      postal: record.postal,
      isDefault: record.isDefault,
    };
  } catch (error) {
    if (error instanceof AuthSessionError || isAuthNetworkError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function setDefaultUserAddress(uid: string, addressId: string): Promise<void> {
  const path = `users/${uid}/addresses/${addressId}`;
  try {
    await requireActiveVerifiedAuthUser(uid, { forceFresh: false });
    const colSnap = await getDocs(query(collection(db, "users", uid, "addresses"), limit(20)));
    const targetDoc = colSnap.docs.find((d) => d.id === addressId);
    if (!targetDoc) {
      throw new Error("That address no longer exists.");
    }
    const batch = writeBatch(db);
    let hasChanges = false;
    colSnap.docs.forEach((d) => {
      const nextDefault = d.id === addressId;
      if (Boolean(d.data().isDefault) !== nextDefault) {
        batch.update(d.ref, {
          isDefault: nextDefault,
          updatedAt: serverTimestamp(),
        });
        hasChanges = true;
      }
    });
    if (hasChanges) {
      await batch.commit();
    }
  } catch (error) {
    if (
      error instanceof AuthSessionError ||
      isAuthNetworkError(error) ||
      (error instanceof Error && error.message === "That address no longer exists.")
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteUserAddress(uid: string, addressId: string): Promise<void> {
  const path = `users/${uid}/addresses/${addressId}`;
  try {
    await requireActiveVerifiedAuthUser(uid, { forceFresh: false });
    await deleteDoc(doc(db, "users", uid, "addresses", addressId));
  } catch (error) {
    if (error instanceof AuthSessionError || isAuthNetworkError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchUserCart(uid: string): Promise<Record<string, number>> {
  const path = `users/${uid}/cart`;
  try {
    await requireActiveVerifiedAuthUser(uid, { forceFresh: false });
    const snap = await getDocs(query(collection(db, "users", uid, "cart"), limit(50)));
    const next: Record<string, number> = {};
    snap.docs.forEach((d) => {
      const qty = Math.floor(Number(d.data().qty) || 0);
      if (qty > 0) next[d.id] = Math.min(qty, 99);
    });
    return next;
  } catch (error) {
    if (error instanceof AuthSessionError || isAuthNetworkError(error)) {
      throw error;
    }
    // If sign-out raced with the in-flight cart read, treat it as a logged-out transition
    // rather than surfacing a false permission-denied error.
    if (!auth.currentUser || auth.currentUser.uid !== uid) {
      throw new AuthSessionError("AUTH_LOGGED_OUT");
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function syncCartItemToFirestore(
  uid: string,
  productId: string,
  qty: number
): Promise<void> {
  const path = `users/${uid}/cart/${productId}`;
  const docRef = doc(db, "users", uid, "cart", productId);
  try {
    await requireActiveVerifiedAuthUser(uid, { forceFresh: false });
    if (qty <= 0) {
      await deleteDoc(docRef);
      return;
    }
    const clampedQty = Math.max(1, Math.min(99, Math.floor(qty)));
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      await updateDoc(docRef, {
        qty: clampedQty,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        productId,
        userId: uid,
        qty: clampedQty,
        addedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    if (error instanceof AuthSessionError || isAuthNetworkError(error)) {
      throw error;
    }
    if (!auth.currentUser || auth.currentUser.uid !== uid) {
      throw new AuthSessionError("AUTH_LOGGED_OUT");
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface MergeGuestCartResult {
  merged: Record<string, number>;
  adjustments: string[];
  syncedProductIds: string[];
}

export interface MergeGuestCartOptions {
  /**
   * Explicit local mutations that have not yet been acknowledged by Firestore
   * (e.g. if the customer clicked +/- or Remove and refreshed immediately).
   * A qty of 0 indicates a pending deletion.
   */
  pendingOps?: Record<string, number>;
}

export async function mergeGuestCartToFirestore(
  uid: string,
  guestCart: Record<string, number>,
  stockLookup?: Map<string, Pick<CatalogProduct, "name" | "stock" | "isAvailable">>,
  options?: MergeGuestCartOptions
): Promise<MergeGuestCartResult> {
  const remote = await fetchUserCart(uid);
  const pendingOps = options?.pendingOps || {};
  const merged: Record<string, number> = {};
  const adjustments: string[] = [];
  const syncedProductIds: string[] = [];
  const batch = writeBatch(db);
  let hasWrites = false;

  const allProductIds = new Set<string>([
    ...Object.keys(remote),
    ...Object.keys(guestCart),
    ...Object.keys(pendingOps),
  ]);

  allProductIds.forEach((productId) => {
    const remoteQty = Math.max(0, Math.floor(Number(remote[productId]) || 0));
    const hasPendingOp = Object.prototype.hasOwnProperty.call(pendingOps, productId);
    const pendingQty = hasPendingOp
      ? Math.max(0, Math.floor(Number(pendingOps[productId]) || 0))
      : null;
    const guestQty = Math.max(0, Math.floor(Number(guestCart[productId]) || 0));

    // Never sum remoteQty + guestQty — summing caused cart quantities to double on every refresh
    // (1 -> 2 -> 4 -> 8 -> 16 -> 32 -> clamped to stock).
    const baseQty = hasPendingOp
      ? (pendingQty as number)
      : remoteQty > 0
        ? Math.max(remoteQty, guestQty)
        : guestQty;

    if (hasPendingOp) {
      syncedProductIds.push(productId);
    }

    if (baseQty <= 0) {
      if (remoteQty > 0) {
        batch.delete(doc(db, "users", uid, "cart", productId));
        hasWrites = true;
      }
      return;
    }

    const product = stockLookup?.get(productId);
    let nextQty = Math.min(99, baseQty);

    if (stockLookup) {
      if (!product || !product.isAvailable || product.stock <= 0) {
        if (remoteQty > 0) {
          batch.delete(doc(db, "users", uid, "cart", productId));
          hasWrites = true;
        }
        if (product) {
          adjustments.push(`${product.name} is out of stock and was removed from your bag.`);
        }
        return;
      }

      const maxStock = Math.min(99, Math.max(0, Math.floor(product.stock)));
      if (baseQty > maxStock) {
        nextQty = maxStock;
        adjustments.push(
          `${product.name} adjusted to ${maxStock} bag${maxStock === 1 ? "" : "s"} to match live stock.`
        );
      }
    }

    merged[productId] = nextQty;
    if (nextQty !== remoteQty) {
      const cartDocRef = doc(db, "users", uid, "cart", productId);
      if (remoteQty > 0) {
        batch.update(cartDocRef, {
          qty: nextQty,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(cartDocRef, {
          productId,
          userId: uid,
          qty: nextQty,
          addedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      hasWrites = true;
    }
  });

  if (hasWrites) {
    if (!auth.currentUser || auth.currentUser.uid !== uid) {
      throw new AuthSessionError("AUTH_LOGGED_OUT");
    }
    try {
      await batch.commit();
    } catch (error) {
      if (error instanceof AuthSessionError || isAuthNetworkError(error)) {
        throw error;
      }
      if (!auth.currentUser || auth.currentUser.uid !== uid) {
        throw new AuthSessionError("AUTH_LOGGED_OUT");
      }
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/cart`);
    }
  }
  return { merged, adjustments, syncedProductIds };
}

const SAFE_PRODUCT_ID_RE = /^[a-zA-Z0-9_-]{2,128}$/;

export async function clearUserCartFirestore(uid: string, productIds: string[]): Promise<void> {
  if (!uid || productIds.length === 0) return;
  const uniqueIds = Array.from(
    new Set(productIds.map((id) => String(id || "").trim()).filter((id) => SAFE_PRODUCT_ID_RE.test(id)))
  ).slice(0, 50);
  if (uniqueIds.length === 0) return;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  const batch = writeBatch(db);
  uniqueIds.forEach((pid) => {
    batch.delete(doc(db, "users", uid, "cart", pid));
  });
  try {
    await batch.commit();
  } catch (error) {
    if (!auth.currentUser || auth.currentUser.uid !== uid) return;
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/cart`);
  }
}

/**
 * Safely subtracts only the purchased quantities for each product in Firestore
 * `users/{uid}/cart`, deleting the document only when remaining qty <= 0.
 * Preserves unrelated products and extra bags added during payment processing.
 */
export async function decrementOrClearUserCartFirestore(
  uid: string,
  items: Array<{ id: string; qty: number }>
): Promise<boolean> {
  if (!uid || items.length === 0) return false;
  const qtyByProduct = new Map<string, number>();
  for (const item of items.slice(0, 50)) {
    const pid = String(item.id || "").trim();
    const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
    if (!pid || !SAFE_PRODUCT_ID_RE.test(pid) || qty <= 0) continue;
    qtyByProduct.set(pid, (qtyByProduct.get(pid) || 0) + qty);
  }
  if (qtyByProduct.size === 0) return false;
  if (!auth.currentUser || auth.currentUser.uid !== uid) return false;

  try {
    await runTransaction(db, async (tx) => {
      const entries = Array.from(qtyByProduct.entries());
      const snaps = await Promise.all(
        entries.map(async ([pid, purchasedQty]) => {
          const ref = doc(db, "users", uid, "cart", pid);
          const snap = await tx.get(ref);
          return { ref, snap, purchasedQty };
        })
      );
      for (const { ref, snap, purchasedQty } of snaps) {
        if (!snap.exists()) continue;
        const currentQty = Math.max(0, Math.floor(Number(snap.data()?.qty) || 0));
        if (currentQty <= purchasedQty) {
          tx.delete(ref);
        } else {
          tx.update(ref, {
            qty: currentQty - purchasedQty,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
    return true;
  } catch (error) {
    if (!auth.currentUser || auth.currentUser.uid !== uid) return false;
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/cart`);
  }
  return false;
}

// ---------- Orders & Customer Reviews & Newsletter ----------

const SAFE_ORDER_ID_RE = /^ord-[a-zA-Z0-9-]{4,48}$/;
const RZP_PAYMENT_ID_STRICT_RE = /^pay_[A-Za-z0-9]+$/;
const RZP_ORDER_ID_STRICT_RE = /^order_[A-Za-z0-9]+$/;

/**
 * Derives a deterministic, case-preserving Firestore order document ID from a
 * Razorpay Payment ID so retries, refreshes, or webhook/admin recoveries can
 * never create duplicate orders for the same captured payment.
 */
export function deriveRazorpayOrderDocId(paymentId: string): string {
  const clean = paymentId.trim().replace(/^pay_/, "").replace(/[^A-Za-z0-9]/g, "");
  if (!clean) return "";
  const candidate = `ord-rzp-${clean}`.slice(0, 52);
  return SAFE_ORDER_ID_RE.test(candidate) ? candidate : "";
}

export async function findExistingOrderByRazorpayPaymentId(
  uid: string,
  paymentId: string
): Promise<AdminOrderRecord | null> {
  const cleanPayId = paymentId.trim();
  if (!uid || !cleanPayId) return null;
  const derivedId = deriveRazorpayOrderDocId(cleanPayId);
  try {
    const q = query(collection(db, "orders"), where("userId", "==", uid), limit(50));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>;
      if (data.razorpayPaymentId === cleanPayId || (derivedId && d.id === derivedId)) {
        return mapOrderDoc(d.id, data);
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function findExistingOrderByRazorpayPaymentIdAdmin(
  paymentId: string
): Promise<AdminOrderRecord | null> {
  const cleanPayId = paymentId.trim();
  if (!cleanPayId) return null;
  const derivedId = deriveRazorpayOrderDocId(cleanPayId);
  try {
    if (derivedId) {
      const directSnap = await getDoc(doc(db, "orders", derivedId)).catch(() => null);
      if (directSnap?.exists()) {
        return mapOrderDoc(directSnap.id, directSnap.data() as Record<string, unknown>);
      }
    }
    const q = query(
      collection(db, "orders"),
      where("razorpayPaymentId", "==", cleanPayId),
      limit(1)
    );
    const snap = await getDocs(q);
    if (!snap.empty) {
      const first = snap.docs[0];
      return mapOrderDoc(first.id, first.data() as Record<string, unknown>);
    }
    return null;
  } catch {
    return null;
  }
}

function resolveInitialPaymentStatus(order: StoredOrderRecord): PaymentStatus {
  if (order.paymentMethod === "cod") return "COD Due";
  if (
    order.paymentStatus === "Paid" &&
    RZP_PAYMENT_ID_STRICT_RE.test(order.razorpayPaymentId || "") &&
    RZP_ORDER_ID_STRICT_RE.test(order.razorpayOrderId || "")
  ) {
    return "Paid";
  }
  return "Pending Payment";
}

export async function placeFirestoreOrder(params: {
  uid: string;
  order: StoredOrderRecord;
  idempotencyOrderId?: string;
}): Promise<AdminOrderRecord> {
  const derivedFromPay = params.order.razorpayPaymentId
    ? deriveRazorpayOrderDocId(params.order.razorpayPaymentId)
    : "";
  const candidateId = derivedFromPay || params.idempotencyOrderId?.trim() || "";
  const orderId = SAFE_ORDER_ID_RE.test(candidateId)
    ? candidateId
    : `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const path = `orders/${orderId}`;
  const { uid, order } = params;

  // CRITICAL: Always force a live Firebase Auth check (reload + fresh ID token)
  // right before creating any order so deleted, disabled, or revoked accounts are blocked immediately.
  await requireActiveVerifiedAuthUser(uid, { forceFresh: true });

  // Prevent duplicate orders if this Razorpay payment ID already created an order
  if (order.razorpayPaymentId && RZP_PAYMENT_ID_STRICT_RE.test(order.razorpayPaymentId)) {
    const existingByPay = await findExistingOrderByRazorpayPaymentId(uid, order.razorpayPaymentId);
    if (existingByPay) {
      if (existingByPay.orderStatus === "confirmed" || existingByPay.paymentStatus === "Paid" || existingByPay.paymentStatus === "COD Due") {
        await decrementOrClearUserCartFirestore(uid, existingByPay.items).catch(() => false);
      }
      return existingByPay;
    }
  }

  // Aggregate quantities per unique productId so duplicate line items cannot bypass stock checks
  const aggregatedItems = new Map<
    string,
    { id: string; name: string; totalQty: number; unitPrice: number }
  >();
  for (const item of order.items) {
    const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
    if (qty <= 0) continue;
    const prev = aggregatedItems.get(item.id);
    if (prev) {
      prev.totalQty += qty;
    } else {
      aggregatedItems.set(item.id, {
        id: item.id,
        name: item.name,
        totalQty: qty,
        unitPrice: item.unitPrice,
      });
    }
  }
  if (aggregatedItems.size === 0) {
    throw new Error("Your bag has no valid items.");
  }

  const resolvedPaymentStatus: PaymentStatus = resolveInitialPaymentStatus(order);

  try {
    await runTransaction(db, async (tx) => {
      // Confirm customer profile still exists in Firestore (matches firestore.rules)
      const userRef = doc(db, "users", uid);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new AuthSessionError(
          "AUTH_ACCOUNT_DELETED",
          "Your customer profile is no longer active. Please sign in or create a new account."
        );
      }

      // Read all unique product documents atomically inside the transaction
      const productSnaps = await Promise.all(
        Array.from(aggregatedItems.values()).map(async (entry) => {
          const pRef = doc(db, "products", entry.id);
          const pSnap = await tx.get(pRef);
          return { entry, pRef, pSnap };
        })
      );

      for (const { entry, pRef, pSnap } of productSnaps) {
        if (!pSnap.exists()) {
          throw new Error(`${entry.name} is no longer available.`);
        }
        const pData = pSnap.data();
        const currentStock = Math.max(0, Math.floor(Number(pData.stock) || 0));
        const isAvail = Boolean(pData.isAvailable);
        const livePrice = Number(pData.price);
        if (!isAvail || currentStock <= 0) {
          throw new Error(`${entry.name} is out of stock.`);
        }
        if (currentStock < entry.totalQty) {
          throw new Error(
            `${entry.name} only has ${currentStock} bag${currentStock === 1 ? "" : "s"} left in stock.`
          );
        }
        if (Number.isFinite(livePrice) && Math.abs(livePrice - entry.unitPrice) >= 1) {
          throw new Error(
            `Price for ${entry.name} updated to ₹${Math.round(livePrice).toLocaleString("en-IN")}. Please review your refreshed total and try again.`
          );
        }
        const nextStock = Math.max(0, currentStock - entry.totalQty);
        tx.update(pRef, {
          stock: nextStock,
          isAvailable: nextStock > 0,
          updatedAt: serverTimestamp(),
        });
      }

      const resolvedPaymentOption: PaymentOption =
        order.paymentMethod === "cod"
          ? "cod"
          : order.paymentOption === "card"
            ? "card"
            : "upi";

      const orderDocPayload: Record<string, unknown> = {
        id: orderId,
        orderNumber: clampStr(order.orderNumber, 24),
        userId: uid,
        email: clampStr(order.email, 160),
        phone: clampStr(order.phone || "", 20),
        address: {
          firstName: clampStr(order.address.firstName, 60),
          lastName: clampStr(order.address.lastName, 60),
          address: clampStr(order.address.address, 200),
          apartment: clampStr(order.address.apartment || "", 120),
          city: clampStr(order.address.city, 80),
          state: clampStr(order.address.state, 80),
          postal: clampStr(order.address.postal, 6),
        },
        items: order.items.slice(0, 30),
        paymentMethod: order.paymentMethod,
        paymentOption: resolvedPaymentOption,
        paymentStatus: resolvedPaymentStatus,
        courierId: clampStr(order.courierId, 64),
        courierName: clampStr(order.courierName, 120),
        rateSource: order.rateSource,
        zone: order.zone,
        zoneLabel: clampStr(order.zoneLabel, 120),
        weightBreakdown: order.weightBreakdown,
        productSubtotal: order.productSubtotal,
        discountCode: clampStr(order.discountCode || "", 40),
        discountAmount: order.discountAmount,
        shippingCharge: order.shippingCharge,
        codFee: order.codFee,
        finalTotal: order.finalTotal,
        estimatedDeliveryLabel: clampStr(order.estimatedDeliveryLabel, 80),
        deliveryStatus: "Order Placed" as DeliveryStatus,
        orderStatus: (order.paymentMethod === "cod" || resolvedPaymentStatus === "Paid"
          ? "confirmed"
          : "awaiting_payment") as OrderLifecycleStatus,
        stockDeducted: true,
        trackingNumber: "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (order.razorpayOrderId && RZP_ORDER_ID_STRICT_RE.test(order.razorpayOrderId)) {
        orderDocPayload.razorpayOrderId = order.razorpayOrderId.slice(0, 64);
      }
      if (order.razorpayPaymentId && RZP_PAYMENT_ID_STRICT_RE.test(order.razorpayPaymentId)) {
        orderDocPayload.razorpayPaymentId = order.razorpayPaymentId.slice(0, 64);
      }
      if (order.razorpayMode === "test" || order.razorpayMode === "live") {
        orderDocPayload.razorpayMode = order.razorpayMode;
      }

      // Because `orders/{orderId}` create rules deny overwriting an existing order for non-admins,
      // writing to the same idempotencyOrderId guarantees stock is deducted at most once per order.
      tx.set(doc(db, "orders", orderId), orderDocPayload);
    });

    if (resolvedPaymentStatus === "Paid" || resolvedPaymentStatus === "COD Due") {
      await decrementOrClearUserCartFirestore(
        uid,
        Array.from(aggregatedItems.values()).map((entry) => ({
          id: entry.id,
          qty: entry.totalQty,
        }))
      ).catch(() => false);
    }

    const finalPaymentOption: PaymentOption =
      order.paymentMethod === "cod"
        ? "cod"
        : order.paymentOption === "card"
          ? "card"
          : "upi";

    return {
      ...order,
      id: orderId,
      userId: uid,
      paymentOption: finalPaymentOption,
      paymentStatus: resolvedPaymentStatus,
      razorpayOrderId: order.razorpayOrderId,
      razorpayPaymentId: order.razorpayPaymentId,
      razorpayMode: order.razorpayMode,
      trackingNumber: "",
      deliveryStatus: "Order Placed",
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    // If a retried submit hit an already-committed order with the same idempotencyOrderId,
    // recover cleanly and return the existing order without deducting stock a second time.
    if (candidateId && SAFE_ORDER_ID_RE.test(candidateId)) {
      const code = String((error as { code?: unknown })?.code || "").toLowerCase();
      if (code === "permission-denied" || code === "already-exists" || code === "aborted") {
        const existingSnap = await getDoc(doc(db, "orders", orderId)).catch(() => null);
        if (existingSnap?.exists()) {
          const existingData = existingSnap.data() as Record<string, unknown>;
          if (existingData.userId === uid) {
            const existingOrderStatus = String(existingData.orderStatus || "");
            const existingPayStatus = String(existingData.paymentStatus || "");
            if (existingOrderStatus === "confirmed" || existingPayStatus === "Paid" || existingPayStatus === "COD Due") {
              await decrementOrClearUserCartFirestore(
                uid,
                Array.from(aggregatedItems.values()).map((entry) => ({
                  id: entry.id,
                  qty: entry.totalQty,
                }))
              ).catch(() => false);
            }
            return mapOrderDoc(existingSnap.id, existingData);
          }
        }
      }
    }
    if (error instanceof AuthSessionError) {
      await signOut(auth).catch(() => undefined);
      clearLocalAuthSessionData();
      throw error;
    }
    if (
      isAuthNetworkError(error) ||
      (error instanceof Error &&
        (error.message.includes("out of stock") ||
          error.message.includes("no longer available") ||
          error.message.includes("left in stock") ||
          error.message.includes("Price for ") ||
          error.message.includes("no valid items") ||
          error.message.includes("Unable to verify your account right now")))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Admin-only order recovery for a verified captured Razorpay payment where
 * order creation timed out on the customer's device. Uses the deterministic
 * `ord-rzp-{paymentId}` document ID and checks existing orders first so
 * duplicate orders can never be created.
 */
export async function createRecoveredOrderAdmin(params: {
  customerUid: string;
  order: StoredOrderRecord;
}): Promise<{ order: AdminOrderRecord; alreadyExisted: boolean }> {
  const { customerUid, order } = params;
  const adminUser = auth.currentUser;
  if (!adminUser || !adminUser.emailVerified) {
    throw new Error("Admin session must be signed in and verified to recover orders.");
  }
  const paymentId = order.razorpayPaymentId?.trim() || "";
  const razorpayOrderId = order.razorpayOrderId?.trim() || "";
  if (!RZP_PAYMENT_ID_STRICT_RE.test(paymentId) || !RZP_ORDER_ID_STRICT_RE.test(razorpayOrderId)) {
    throw new Error("Valid verified Razorpay Payment ID and Order ID are required.");
  }

  const existing = await findExistingOrderByRazorpayPaymentIdAdmin(paymentId);
  if (existing) {
    return { order: existing, alreadyExisted: true };
  }

  const orderId = deriveRazorpayOrderDocId(paymentId);
  if (!orderId) {
    throw new Error("Could not derive a valid order ID from the Razorpay Payment ID.");
  }

  const aggregatedItems = new Map<
    string,
    { id: string; name: string; totalQty: number; unitPrice: number }
  >();
  for (const item of order.items) {
    const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
    if (qty <= 0) continue;
    const prev = aggregatedItems.get(item.id);
    if (prev) prev.totalQty += qty;
    else {
      aggregatedItems.set(item.id, {
        id: item.id,
        name: item.name,
        totalQty: qty,
        unitPrice: item.unitPrice,
      });
    }
  }
  if (aggregatedItems.size === 0) {
    throw new Error("Select at least one coffee product to recover this order.");
  }

  const resolvedPaymentOption: PaymentOption =
    order.paymentOption === "card" ? "card" : "upi";
  const path = `orders/${orderId}`;
  let alreadyExisted = false;
  let existingOrder: AdminOrderRecord | null = null;

  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, "orders", orderId);
      const existingSnap = await tx.get(orderRef);
      if (existingSnap.exists()) {
        alreadyExisted = true;
        existingOrder = mapOrderDoc(existingSnap.id, existingSnap.data() as Record<string, unknown>);
        return;
      }

      const productSnaps = await Promise.all(
        Array.from(aggregatedItems.values()).map(async (entry) => {
          const pRef = doc(db, "products", entry.id);
          const pSnap = await tx.get(pRef);
          return { entry, pRef, pSnap };
        })
      );

      for (const { entry, pRef, pSnap } of productSnaps) {
        if (!pSnap.exists()) continue;
        const pData = pSnap.data();
        const currentStock = Math.max(0, Math.floor(Number(pData.stock) || 0));
        const nextStock = Math.max(0, currentStock - entry.totalQty);
        tx.update(pRef, {
          stock: nextStock,
          isAvailable: nextStock > 0,
          updatedAt: serverTimestamp(),
        });
      }

      const orderDocPayload: Record<string, unknown> = {
        id: orderId,
        orderNumber: clampStr(order.orderNumber, 24),
        userId: clampStr(customerUid, 128),
        email: clampStr(order.email, 160),
        phone: clampStr(order.phone || "", 20),
        address: {
          firstName: clampStr(order.address.firstName, 60),
          lastName: clampStr(order.address.lastName, 60),
          address: clampStr(order.address.address, 200),
          apartment: clampStr(order.address.apartment || "", 120),
          city: clampStr(order.address.city, 80),
          state: clampStr(order.address.state, 80),
          postal: clampStr(order.address.postal, 6),
        },
        items: order.items.slice(0, 30),
        paymentMethod: "prepaid",
        paymentOption: resolvedPaymentOption,
        paymentStatus: "Paid" as PaymentStatus,
        razorpayOrderId: razorpayOrderId.slice(0, 64),
        razorpayPaymentId: paymentId.slice(0, 64),
        razorpayMode: order.razorpayMode === "live" ? "live" : "test",
        courierId: clampStr(order.courierId, 64),
        courierName: clampStr(order.courierName, 120),
        rateSource: order.rateSource,
        zone: order.zone,
        zoneLabel: clampStr(order.zoneLabel, 120),
        weightBreakdown: order.weightBreakdown,
        productSubtotal: order.productSubtotal,
        discountCode: clampStr(order.discountCode || "", 40),
        discountAmount: order.discountAmount,
        shippingCharge: order.shippingCharge,
        codFee: order.codFee,
        finalTotal: order.finalTotal,
        estimatedDeliveryLabel: clampStr(order.estimatedDeliveryLabel, 80),
        deliveryStatus: "Order Placed" as DeliveryStatus,
        orderStatus: "confirmed" as OrderLifecycleStatus,
        stockDeducted: true,
        recoveredFromPayment: true,
        recoveredAt: serverTimestamp(),
        recoveryReason: "Recovered via Admin Dashboard after verified Razorpay capture.",
        trackingNumber: "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      tx.set(orderRef, orderDocPayload);
    });

    if (alreadyExisted && existingOrder) {
      return { order: existingOrder, alreadyExisted: true };
    }

    return {
      alreadyExisted: false,
      order: {
        ...order,
        id: orderId,
        userId: customerUid,
        paymentMethod: "prepaid",
        paymentOption: resolvedPaymentOption,
        paymentStatus: "Paid",
        razorpayOrderId,
        razorpayPaymentId: paymentId,
        razorpayMode: order.razorpayMode === "live" ? "live" : "test",
        trackingNumber: "",
        deliveryStatus: "Order Placed",
        updatedAt: new Date().toISOString(),
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Step 1 of resilient Razorpay checkout:
 * Creates the pending order BEFORE opening the Razorpay popup.
 * Sets paymentStatus = "Pending Payment", orderStatus = "awaiting_payment", stockDeducted = false.
 * Does NOT deduct stock or clear the customer's shopping bag.
 */
export async function createPendingOrderBeforePayment(params: {
  uid: string;
  order: StoredOrderRecord;
  orderId: string;
}): Promise<AdminOrderRecord> {
  const { uid, order } = params;
  const orderId = SAFE_ORDER_ID_RE.test(params.orderId)
    ? params.orderId
    : `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const path = `orders/${orderId}`;

  const verifiedUser = await requireActiveVerifiedAuthUser(uid, { forceFresh: true });
  const activeProfile = await ensureUserProfile(verifiedUser);
  if (!activeProfile) {
    throw new Error(
      "Could not load or create your customer profile. Please refresh the page and try again."
    );
  }

  const payload: Record<string, unknown> = {
    id: orderId,
    orderNumber: clampStr(order.orderNumber || "#DM-ORDER", 24),
    userId: uid,
    email: clampStr(order.email || verifiedUser.email || "customer@daymark.in", 160),
    phone: clampStr(order.phone || "", 20),
    address: {
      firstName: clampStr(order.address.firstName, 60),
      lastName: clampStr(order.address.lastName, 60),
      address: clampStr(order.address.address, 200),
      apartment: clampStr(order.address.apartment || "", 120),
      city: clampStr(order.address.city, 80),
      state: clampStr(order.address.state, 80),
      postal: clampStr(order.address.postal, 6),
    },
    items: order.items.slice(0, 30),
    paymentMethod: "prepaid",
    paymentOption: order.paymentOption === "card" ? "card" : "upi",
    paymentStatus: "Pending Payment" as PaymentStatus,
    orderStatus: "awaiting_payment" as OrderLifecycleStatus,
    stockDeducted: false,
    courierId: clampStr(order.courierId || "standard", 64),
    courierName: clampStr(order.courierName || "Standard Courier", 120),
    rateSource: order.rateSource,
    zone: order.zone,
    zoneLabel: clampStr(order.zoneLabel || "Standard Zone", 120),
    weightBreakdown: order.weightBreakdown,
    productSubtotal: order.productSubtotal,
    discountCode: clampStr(order.discountCode || "", 40),
    discountAmount: order.discountAmount,
    shippingCharge: order.shippingCharge,
    codFee: 0,
    finalTotal: order.finalTotal,
    estimatedDeliveryLabel: clampStr(order.estimatedDeliveryLabel || "3–6 business days", 80),
    deliveryStatus: "Order Placed" as DeliveryStatus,
    trackingNumber: "",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, "orders", orderId), payload);
    return {
      ...order,
      id: orderId,
      userId: uid,
      paymentMethod: "prepaid",
      paymentOption: order.paymentOption === "card" ? "card" : "upi",
      paymentStatus: "Pending Payment",
      orderStatus: "awaiting_payment",
      stockDeducted: false,
      trackingNumber: "",
      deliveryStatus: "Order Placed",
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function attachRazorpayOrderToPendingOrder(
  orderId: string,
  razorpayOrderId: string,
  mode: "test" | "live"
): Promise<void> {
  if (!SAFE_ORDER_ID_RE.test(orderId) || !RZP_ORDER_ID_STRICT_RE.test(razorpayOrderId)) return;
  try {
    const orderRef = doc(db, "orders", orderId);
    const snap = await getDoc(orderRef).catch(() => null);
    const patch: Record<string, unknown> = {
      razorpayOrderId: razorpayOrderId.slice(0, 64),
      razorpayMode: mode,
      updatedAt: serverTimestamp(),
    };
    if (!snap?.exists() || !snap.data()?.paymentInitiatedAt) {
      patch.paymentInitiatedAt = serverTimestamp();
    }
    await updateDoc(orderRef, patch);
  } catch {
    /* non-fatal; payment doc & Razorpay notes also store the link */
  }
}

export async function markPendingOrderFailed(
  orderId: string,
  razorpayPaymentId?: string
): Promise<void> {
  if (!SAFE_ORDER_ID_RE.test(orderId)) return;
  try {
    const patch: Record<string, unknown> = {
      paymentStatus: "Payment Failed" as PaymentStatus,
      updatedAt: serverTimestamp(),
    };
    if (razorpayPaymentId && RZP_PAYMENT_ID_STRICT_RE.test(razorpayPaymentId)) {
      patch.razorpayPaymentId = razorpayPaymentId.slice(0, 64);
    }
    await updateDoc(doc(db, "orders", orderId), patch);
  } catch {
    /* never throw if order already confirmed by webhook */
  }
}

export interface ConfirmPendingOrderResult {
  order: AdminOrderRecord;
  outcome: "confirmed" | "already_confirmed" | "refund_required";
  refundReason?: string;
  cartCleared?: boolean;
}

/**
 * Atomically confirms a pending order after server-side Razorpay verification.
 * - Checks `stockDeducted` so stock is deducted AT MOST ONCE.
 * - If stock ran out before recovery completes, marks `refund_required` instead of confirming silently.
 * - Clears customer cart ONLY once confirmed or flagged refund_required.
 */
export async function confirmPendingOrderAtomically(params: {
  uid: string;
  orderId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpayMode: "test" | "live";
  recoveredFromPayment?: boolean;
  recoveryReason?: string;
}): Promise<ConfirmPendingOrderResult> {
  const { orderId, uid, razorpayOrderId, razorpayPaymentId, razorpayMode } = params;
  if (!SAFE_ORDER_ID_RE.test(orderId)) {
    throw new Error("Invalid order ID.");
  }
  if (!RZP_PAYMENT_ID_STRICT_RE.test(razorpayPaymentId) || !RZP_ORDER_ID_STRICT_RE.test(razorpayOrderId)) {
    throw new Error("Valid verified Razorpay IDs are required to confirm an order.");
  }

  const path = `orders/${orderId}`;
  let resultOrder: AdminOrderRecord | null = null;
  let outcome: "confirmed" | "already_confirmed" | "refund_required" = "confirmed";
  let refundReason = "";
  let cartCleared = false;

  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, "orders", orderId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error("Pending order not found.");
      }
      const data = orderSnap.data() as Record<string, unknown>;
      const existingStatus = String(data.orderStatus || "awaiting_payment");
      const existingPayStatus = String(data.paymentStatus || "Pending Payment");
      const stockAlreadyDeducted = Boolean(data.stockDeducted);
      const items = Array.isArray(data.items) ? (data.items as StoredOrderRecord["items"]) : [];

      if (existingStatus === "confirmed" || existingPayStatus === "Paid") {
        outcome = "already_confirmed";
        resultOrder = mapOrderDoc(orderSnap.id, data);
        return;
      }

      if (existingStatus === "refund_required" || existingStatus === "refunded") {
        outcome = "refund_required";
        refundReason = String(data.refundReason || "This order is already queued for a refund.");
        resultOrder = mapOrderDoc(orderSnap.id, data);
        return;
      }

      if (!stockAlreadyDeducted) {
        const productChecks = await Promise.all(
          items.map(async (item) => {
            const pRef = doc(db, "products", item.id);
            const pSnap = await tx.get(pRef);
            return { item, pRef, pSnap };
          })
        );

        for (const check of productChecks) {
          const pData = check.pSnap.data();
          const currentStock = Math.max(0, Math.floor(Number(pData?.stock) || 0));
          const isAvail = Boolean(pData?.isAvailable);
          if (!check.pSnap.exists() || !isAvail || currentStock < check.item.qty) {
            refundReason = `${check.item.name} became unavailable (needed ${check.item.qty}, left ${currentStock}) before order confirmation.`;
            outcome = "refund_required";
            tx.update(orderRef, {
              orderStatus: "refund_required" as OrderLifecycleStatus,
              paymentStatus: "Refund Required" as PaymentStatus,
              stockDeducted: false,
              refundStatus: "pending" as RefundLifecycleStatus,
              refundReason: clampStr(refundReason, 300),
              razorpayOrderId: razorpayOrderId.slice(0, 64),
              razorpayPaymentId: razorpayPaymentId.slice(0, 64),
              razorpayMode,
              updatedAt: serverTimestamp(),
            });
            resultOrder = mapOrderDoc(orderSnap.id, {
              ...data,
              orderStatus: "refund_required",
              paymentStatus: "Refund Required",
              stockDeducted: false,
              refundStatus: "pending",
              refundReason,
              razorpayOrderId,
              razorpayPaymentId,
              razorpayMode,
            });
            return;
          }
        }

        for (const check of productChecks) {
          const currentStock = Math.max(0, Math.floor(Number(check.pSnap.data()?.stock) || 0));
          const nextStock = Math.max(0, currentStock - check.item.qty);
          tx.update(check.pRef, {
            stock: nextStock,
            isAvailable: nextStock > 0,
            updatedAt: serverTimestamp(),
          });
        }
      }

      const patch: Record<string, unknown> = {
        orderStatus: "confirmed" as OrderLifecycleStatus,
        paymentStatus: "Paid" as PaymentStatus,
        stockDeducted: true,
        razorpayOrderId: razorpayOrderId.slice(0, 64),
        razorpayPaymentId: razorpayPaymentId.slice(0, 64),
        razorpayMode,
        updatedAt: serverTimestamp(),
      };
      if (params.recoveredFromPayment) {
        patch.recoveredFromPayment = true;
        patch.recoveredAt = serverTimestamp();
        patch.recoveryReason = clampStr(
          params.recoveryReason || "Recovered automatically after verified Razorpay payment.",
          300
        );
      }
      tx.update(orderRef, patch);
      outcome = "confirmed";
      resultOrder = mapOrderDoc(orderSnap.id, {
        ...data,
        ...patch,
        updatedAt: new Date().toISOString(),
      });
    });

    const finalOrder = resultOrder as AdminOrderRecord | null;
    if (!finalOrder) {
      throw new Error("Could not finalize order state.");
    }

    if (outcome === "confirmed" && finalOrder.items.length > 0 && uid) {
      cartCleared = await decrementOrClearUserCartFirestore(uid, finalOrder.items).catch(() => false);
    }

    return { order: finalOrder, outcome, refundReason: refundReason || undefined, cartCleared };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function confirmOrderFromAdminRecovery(params: {
  orderId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpayMode: "test" | "live";
  recoveryReason?: string;
}): Promise<ConfirmPendingOrderResult> {
  return confirmPendingOrderAtomically({
    uid: "",
    orderId: params.orderId,
    razorpayOrderId: params.razorpayOrderId,
    razorpayPaymentId: params.razorpayPaymentId,
    razorpayMode: params.razorpayMode,
    recoveredFromPayment: true,
    recoveryReason:
      params.recoveryReason || "Manually recovered & confirmed from Admin Dashboard.",
  });
}

export async function applyOrderRefundAdmin(params: {
  orderId?: string;
  paymentAttemptId?: string;
  refundId: string;
  refundStatus: "pending" | "processed" | "failed";
  refundAmount: number;
  refundReason: string;
}): Promise<void> {
  const { orderId, paymentAttemptId, refundId, refundStatus, refundAmount, refundReason } = params;
  const safeRefundReason = clampStr(refundReason || "Refund issued by admin.", 300);

  if (orderId && SAFE_ORDER_ID_RE.test(orderId)) {
    const path = `orders/${orderId}`;
    try {
      await runTransaction(db, async (tx) => {
        const orderRef = doc(db, "orders", orderId);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists()) return;
        const data = orderSnap.data() as Record<string, unknown>;
        const alreadyRefundedSame =
          data.orderStatus === "refunded" &&
          String(data.refundId || "") === clampStr(refundId, 64) &&
          data.stockDeducted !== true;
        if (alreadyRefundedSame) return;

        // Restore stock ONLY if stock was actually deducted
        if (data.stockDeducted === true && Array.isArray(data.items)) {
          for (const rawItem of data.items as StoredOrderRecord["items"]) {
            if (!rawItem.id || rawItem.qty <= 0) continue;
            const pRef = doc(db, "products", rawItem.id);
            const pSnap = await tx.get(pRef);
            if (pSnap.exists()) {
              const nextStock = Math.max(0, Math.floor(Number(pSnap.data()?.stock) || 0)) + rawItem.qty;
              tx.update(pRef, {
                stock: nextStock,
                isAvailable: nextStock > 0,
                updatedAt: serverTimestamp(),
              });
            }
          }
        }
        const refundPatch: Record<string, unknown> = {
          orderStatus: (refundStatus === "processed" ? "refunded" : "refund_required") as OrderLifecycleStatus,
          paymentStatus: (refundStatus === "processed" ? "Refunded" : "Refund Required") as PaymentStatus,
          stockDeducted: false,
          refundId: clampStr(refundId, 64),
          refundStatus,
          refundAmount: Math.max(0, Math.min(550000, refundAmount)),
          refundReason: safeRefundReason,
          statusUpdatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (!data.refundRequestedAt) {
          refundPatch.refundRequestedAt = serverTimestamp();
        }
        if (refundStatus === "processed") {
          if (!data.refundedAt) refundPatch.refundedAt = serverTimestamp();
          if (!data.refundProcessedAt) refundPatch.refundProcessedAt = serverTimestamp();
        }
        tx.update(orderRef, refundPatch);
      });
      await addDoc(collection(db, "orders", orderId, "activity"), {
        orderId,
        eventType: refundStatus === "processed" ? "refund_processed" : "refund_requested",
        label:
          refundStatus === "processed"
            ? `Refund processed (${clampStr(refundId, 64)})`
            : `Refund requested (${clampStr(refundId, 64)})`,
        actor: "admin",
        actorEmail: clampStr(auth.currentUser?.email || "", 180) || undefined,
        source: "admin_panel",
        occurredAt: serverTimestamp(),
        refundId: clampStr(refundId, 64),
        note: safeRefundReason,
        nextStatus: refundStatus === "processed" ? "Refunded" : "Refund Required",
      }).catch(() => undefined);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  if (paymentAttemptId && SAFE_ORDER_ID_RE.test(paymentAttemptId)) {
    try {
      await updateDoc(doc(db, "payments", paymentAttemptId), {
        refundId: clampStr(refundId, 64),
        refundStatus,
        refundAmount: Math.max(0, Math.min(550000, refundAmount)),
        refundReason: safeRefundReason,
        ...(refundStatus === "processed"
          ? { rawGatewayStatus: "refunded", refundedAt: serverTimestamp() }
          : {}),
        updatedAt: serverTimestamp(),
      });
    } catch {
      /* payment doc may not exist if legacy order */
    }
  }
}

export async function fetchCustomerOrders(uid: string): Promise<AdminOrderRecord[]> {
  const path = "orders";
  try {
    await requireActiveVerifiedAuthUser(uid, { forceFresh: false });
    const q = query(collection(db, path), where("userId", "==", uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapOrderDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
  } catch (error) {
    if (error instanceof AuthSessionError || isAuthNetworkError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeCustomerOrders(
  uid: string,
  onData: (orders: AdminOrderRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = "orders";
  const q = query(collection(db, path), where("userId", "==", uid), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapOrderDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export function subscribeCustomerOrderById(
  orderId: string,
  onData: (order: AdminOrderRecord | null) => void,
  onError?: (err: Error) => void
): () => void {
  const cleanId = orderId.trim();
  if (!cleanId) {
    onData(null);
    return () => undefined;
  }
  const ref = doc(db, "orders", cleanId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapOrderDoc(snap.id, snap.data() as Record<string, unknown>));
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

function mapOrderDoc(id: string, data: Record<string, unknown>): AdminOrderRecord {
  const addr = (data.address && typeof data.address === "object"
    ? data.address
    : {}) as Record<string, unknown>;
  const paymentMethod = data.paymentMethod === "cod" ? "cod" : "prepaid";
  const rawOption = data.paymentOption;
  const paymentOption: PaymentOption | undefined =
    rawOption === "upi" || rawOption === "card" || rawOption === "cod"
      ? rawOption
      : undefined;
  const rawPayStatus = data.paymentStatus;
  const paymentStatus: PaymentStatus | undefined =
    rawPayStatus === "Pending Payment" ||
    rawPayStatus === "Paid" ||
    rawPayStatus === "COD Due" ||
    rawPayStatus === "Payment Failed" ||
    rawPayStatus === "Refund Required" ||
    rawPayStatus === "Refunded"
      ? rawPayStatus
      : undefined;
  const rawOrderStatus = data.orderStatus;
  const orderStatus: OrderLifecycleStatus | undefined =
    rawOrderStatus === "awaiting_payment" ||
    rawOrderStatus === "confirmed" ||
    rawOrderStatus === "cancelled" ||
    rawOrderStatus === "refund_required" ||
    rawOrderStatus === "refunded"
      ? rawOrderStatus
      : undefined;
  const rawRefundStatus = data.refundStatus;
  const refundStatus: RefundLifecycleStatus | undefined =
    rawRefundStatus === "none" ||
    rawRefundStatus === "pending" ||
    rawRefundStatus === "processed" ||
    rawRefundStatus === "failed"
      ? rawRefundStatus
      : undefined;
  return {
    id,
    userId: String(data.userId || ""),
    orderNumber: String(data.orderNumber || id),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
    email: String(data.email || ""),
    phone: typeof data.phone === "string" && data.phone ? data.phone : undefined,
    address: {
      firstName: String(addr.firstName || ""),
      lastName: String(addr.lastName || ""),
      address: String(addr.address || ""),
      apartment: typeof addr.apartment === "string" && addr.apartment ? addr.apartment : undefined,
      city: String(addr.city || ""),
      state: String(addr.state || ""),
      postal: String(addr.postal || ""),
    },
    items: Array.isArray(data.items) ? (data.items as StoredOrderRecord["items"]) : [],
    paymentMethod,
    paymentOption,
    paymentStatus,
    razorpayOrderId:
      typeof data.razorpayOrderId === "string" && data.razorpayOrderId
        ? data.razorpayOrderId
        : undefined,
    razorpayPaymentId:
      typeof data.razorpayPaymentId === "string" && data.razorpayPaymentId
        ? data.razorpayPaymentId
        : undefined,
    razorpayMode:
      data.razorpayMode === "live" || data.razorpayMode === "test"
        ? data.razorpayMode
        : undefined,
    courierId: String(data.courierId || ""),
    courierName: String(data.courierName || ""),
    rateSource: (data.rateSource as StoredOrderRecord["rateSource"]) || "rule_estimate",
    zone: (data.zone as StoredOrderRecord["zone"]) || "national",
    zoneLabel: String(data.zoneLabel || ""),
    weightBreakdown: data.weightBreakdown as StoredOrderRecord["weightBreakdown"],
    productSubtotal: Number(data.productSubtotal) || 0,
    discountCode: typeof data.discountCode === "string" && data.discountCode ? data.discountCode : undefined,
    discountAmount: Number(data.discountAmount) || 0,
    shippingCharge: Number(data.shippingCharge) || 0,
    codFee: Number(data.codFee) || 0,
    finalTotal: Number(data.finalTotal) || 0,
    estimatedDeliveryLabel: String(data.estimatedDeliveryLabel || ""),
    deliveryStatus: (data.deliveryStatus as DeliveryStatus) || "Order Placed",
    trackingNumber: String(data.trackingNumber || ""),
    orderStatus,
    stockDeducted: typeof data.stockDeducted === "boolean" ? data.stockDeducted : undefined,
    recoveredFromPayment: data.recoveredFromPayment === true ? true : undefined,
    recoveredAt: optionalTimestampToIso(data.recoveredAt),
    recoveryReason: typeof data.recoveryReason === "string" && data.recoveryReason ? data.recoveryReason : undefined,
    refundId: typeof data.refundId === "string" && data.refundId ? data.refundId : undefined,
    refundStatus,
    refundAmount: typeof data.refundAmount === "number" ? data.refundAmount : undefined,
    refundReason: typeof data.refundReason === "string" && data.refundReason ? data.refundReason : undefined,
    refundedAt: optionalTimestampToIso(data.refundedAt),
    confirmationEmailSent: data.confirmationEmailSent === true ? true : undefined,
    confirmationEmailSentAt: optionalTimestampToIso(data.confirmationEmailSentAt),
    duplicatePaymentIds: Array.isArray(data.duplicatePaymentIds)
      ? (data.duplicatePaymentIds as unknown[]).map((x) => String(x)).filter(Boolean)
      : undefined,
    checkoutStartedAt: optionalTimestampToIso(data.checkoutStartedAt),
    paymentInitiatedAt: optionalTimestampToIso(data.paymentInitiatedAt),
    paymentAuthorizedAt: optionalTimestampToIso(data.paymentAuthorizedAt),
    paymentCapturedAt: optionalTimestampToIso(data.paymentCapturedAt),
    paymentFailedAt: optionalTimestampToIso(data.paymentFailedAt),
    paymentCancelledAt: optionalTimestampToIso(data.paymentCancelledAt),
    paymentExpiredAt: optionalTimestampToIso(data.paymentExpiredAt),
    paymentRetriedAt: optionalTimestampToIso(data.paymentRetriedAt),
    confirmedAt: optionalTimestampToIso(data.confirmedAt),
    processingAt: optionalTimestampToIso(data.processingAt),
    shippedAt: optionalTimestampToIso(data.shippedAt),
    deliveredAt: optionalTimestampToIso(data.deliveredAt),
    cancelledAt: optionalTimestampToIso(data.cancelledAt),
    refundRequestedAt: optionalTimestampToIso(data.refundRequestedAt),
    refundProcessedAt: optionalTimestampToIso(data.refundProcessedAt),
    lastWebhookReceivedAt: optionalTimestampToIso(data.lastWebhookReceivedAt),
    statusUpdatedAt: optionalTimestampToIso(data.statusUpdatedAt),
  };
}

export function subscribeOrderActivity(
  orderId: string,
  onUpdate: (events: OrderActivityEvent[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  if (!orderId || !SAFE_ORDER_ID_RE.test(orderId)) {
    onUpdate([]);
    return () => undefined;
  }
  const q = query(
    collection(db, "orders", orderId, "activity"),
    orderBy("occurredAt", "asc"),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      const mapped: OrderActivityEvent[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          orderId: String(data.orderId || orderId),
          eventType: String(data.eventType || "admin_status_updated") as OrderActivityEventType,
          label: String(data.label || "Activity recorded"),
          actor:
            data.actor === "customer" ||
            data.actor === "gateway" ||
            data.actor === "admin"
              ? data.actor
              : "system",
          actorEmail:
            typeof data.actorEmail === "string" && data.actorEmail ? data.actorEmail : undefined,
          source: (typeof data.source === "string"
            ? data.source
            : "server_api") as OrderActivityEvent["source"],
          occurredAt: optionalTimestampToIso(data.occurredAt) || "",
          gatewayEventAt: optionalTimestampToIso(data.gatewayEventAt),
          webhookReceivedAt: optionalTimestampToIso(data.webhookReceivedAt),
          webhookEventId:
            typeof data.webhookEventId === "string" && data.webhookEventId
              ? data.webhookEventId
              : undefined,
          paymentId:
            typeof data.paymentId === "string" && data.paymentId ? data.paymentId : undefined,
          razorpayOrderId:
            typeof data.razorpayOrderId === "string" && data.razorpayOrderId
              ? data.razorpayOrderId
              : undefined,
          refundId:
            typeof data.refundId === "string" && data.refundId ? data.refundId : undefined,
          note: typeof data.note === "string" && data.note ? data.note : undefined,
          previousStatus:
            typeof data.previousStatus === "string" && data.previousStatus
              ? data.previousStatus
              : undefined,
          nextStatus:
            typeof data.nextStatus === "string" && data.nextStatus ? data.nextStatus : undefined,
        };
      });
      onUpdate(mapped);
    },
    (error) => {
      onError?.(error);
    },
  );
}

export async function subscribeNewsletterFirestore(uid: string, email: string): Promise<void> {
  const id = `sub-${uid}`;
  const path = `newsletterSubscribers/${id}`;
  try {
    await setDoc(doc(db, "newsletterSubscribers", id), {
      id,
      userId: uid,
      email: clampStr(email, 160),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function submitCustomerReview(input: {
  userId: string;
  author: string;
  city: string;
  productId: string;
  productName: string;
  rating: number;
  title: string;
  quote: string;
  brewMethod: string;
}): Promise<ReviewRecord> {
  const id = `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const path = `reviews/${id}`;
  const payload = {
    id,
    userId: input.userId,
    author: clampStr(input.author, 80),
    city: clampStr(input.city, 60),
    productId: toSlugId(input.productId, "prod"),
    productName: clampStr(input.productName, 80),
    rating: Math.max(1, Math.min(5, Math.round(input.rating))),
    title: clampStr(input.title, 120),
    quote: clampStr(input.quote, 500),
    brewMethod: clampStr(input.brewMethod, 60),
    approved: true,
    createdAt: serverTimestamp(),
  };
  try {
    await requireActiveVerifiedAuthUser(input.userId, { forceFresh: false });
    await setDoc(doc(db, "reviews", id), payload);
    return {
      ...payload,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    if (error instanceof AuthSessionError) throw error;
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ---------- Admin RBAC & Management ----------

export async function checkAdminAccess(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  try {
    const tokenResult = await user.getIdTokenResult();
    if (tokenResult.claims.email_verified !== true) return false;
    if (tokenResult.claims.admin === true) {
      return true;
    }
    if (user.email?.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL.toLowerCase()) {
      return true;
    }
    const snap = await getDoc(doc(db, "admins", user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

async function uploadStarterAssetToStorage(localUrl: string, productId: string): Promise<{ url: string; storagePath?: string }> {
  try {
    const response = await fetch(localUrl);
    if (!response.ok) return { url: localUrl };
    const blob = await response.blob();
    const ext =
      localUrl.endsWith(".webp")
        ? "webp"
        : localUrl.endsWith(".jpg") || localUrl.endsWith(".jpeg")
          ? "jpg"
          : "png";
    const mime =
      ext === "webp" ? "image/webp" : ext === "jpg" ? "image/jpeg" : "image/png";
    const file = new File([blob], `${productId}-bag.${ext}`, {
      type: blob.type || mime,
    });
    const uploaded = await uploadImageToStorage(file, "products");
    return { url: uploaded.url, storagePath: uploaded.storagePath };
  } catch {
    return { url: localUrl };
  }
}

export async function seedInitialCatalogToFirestore(options?: {
  uploadImagesToStorage?: boolean;
  onStep?: (message: string) => void;
}): Promise<{ productsSeeded: number; storageUploaded: number }> {
  const uploadImages = options?.uploadImagesToStorage !== false;
  let storageUploaded = 0;

  // Read existing products, categories, and origins so we preserve createdAt and custom items
  const [existingProductsSnap, existingCatsSnap, existingOriginsSnap] = await Promise.all([
    getDocs(query(collection(db, "products"), limit(200))),
    getDocs(query(collection(db, "categories"), limit(50))),
    getDocs(query(collection(db, "origins"), limit(50))),
  ]);
  const existingProductDataMap = new Map(existingProductsSnap.docs.map((d) => [d.id, d.data()]));
  const existingCatDataMap = new Map(existingCatsSnap.docs.map((d) => [d.id, d.data()]));
  const existingOriginDataMap = new Map(existingOriginsSnap.docs.map((d) => [d.id, d.data()]));

  // Batch 1: Up to 8 starter products (keeps writeBatch <= 10 docs)
  const productBatch = writeBatch(db);
  for (let i = 0; i < DEFAULT_CATALOG_PRODUCTS.length; i++) {
    const prod = DEFAULT_CATALOG_PRODUCTS[i];
    const prev = existingProductDataMap.get(prod.id) as Record<string, unknown> | undefined;
    let imageUrl = typeof prev?.image === "string" && prev.image.startsWith("https://") ? prev.image : prod.image;
    let storagePath = typeof prev?.storagePath === "string" ? prev.storagePath : undefined;

    if (uploadImages && !imageUrl.startsWith("https://")) {
      options?.onStep?.(`Uploading ${prod.name} image to Firebase Storage (${i + 1}/${DEFAULT_CATALOG_PRODUCTS.length})…`);
      const uploaded = await uploadStarterAssetToStorage(prod.image, prod.id);
      imageUrl = uploaded.url;
      if (uploaded.storagePath) {
        storagePath = uploaded.storagePath;
        storageUploaded += 1;
      }
    }

    const prevStock =
      typeof prev?.stock === "number" && Number.isFinite(prev.stock)
        ? Math.max(0, Math.floor(prev.stock))
        : prod.stock;
    const prevCreatedAt = prev?.createdAt;

    const docPayload: Record<string, unknown> = {
      id: prod.id,
      name: prod.name,
      category: prod.category,
      categoryId: prod.categoryId,
      origin: prod.origin,
      notes: prod.notes,
      price: typeof prev?.price === "number" && prev.price >= 1 ? prev.price : prod.price,
      roast: prod.roast,
      bg: prod.bg,
      image: imageUrl,
      additionalImages: Array.isArray(prev?.additionalImages)
        ? prev.additionalImages.filter((u): u is string => typeof u === "string").slice(0, 8)
        : [],
      fallbackImage: prod.fallbackImage,
      description: prod.description,
      brewTip: prod.brewTip,
      weight: prod.weight,
      weightGrams: prod.weightGrams,
      grossWeightGrams: prod.grossWeightGrams,
      dimensionsCm: prod.dimensionsCm,
      stock: prevStock,
      isAvailable:
        typeof prev?.isAvailable === "boolean"
          ? prevStock > 0
            ? prev.isAvailable
            : false
          : prevStock > 0,
      sortOrder: prod.sortOrder,
      createdAt: prevCreatedAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (storagePath) docPayload.storagePath = storagePath;
    if (Array.isArray(prev?.additionalStoragePaths)) {
      docPayload.additionalStoragePaths = prev.additionalStoragePaths
        .filter((p): p is string => typeof p === "string")
        .slice(0, 8);
    }

    productBatch.set(doc(db, "products", prod.id), docPayload);
  }

  // Batch 2: Categories (3) + Origins (4) + siteContent (1) + shippingConfig (1) = 9 docs (<= 10)
  const metaBatch = writeBatch(db);

  DEFAULT_CATEGORIES.forEach((cat) => {
    const prev = existingCatDataMap.get(cat.id) as Record<string, unknown> | undefined;
    metaBatch.set(doc(db, "categories", cat.id), {
      ...cat,
      createdAt: prev?.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  DEFAULT_ORIGINS.forEach((origin) => {
    const prev = existingOriginDataMap.get(origin.id) as Record<string, unknown> | undefined;
    metaBatch.set(doc(db, "origins", origin.id), {
      ...origin,
      createdAt: prev?.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  metaBatch.set(doc(db, "siteContent", "storefront"), {
    ...DEFAULT_SITE_CONTENT,
    updatedAt: serverTimestamp(),
  });

  metaBatch.set(doc(db, "shippingConfig", "default"), {
    ...DEFAULT_SHIPPING_SETTINGS,
    updatedAt: serverTimestamp(),
  });

  options?.onStep?.("Saving catalog, categories & origins to Firestore…");
  try {
    await productBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "seedInitialCatalog/products");
  }

  try {
    await metaBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "seedInitialCatalog/meta");
  }

  return {
    productsSeeded: DEFAULT_CATALOG_PRODUCTS.length,
    storageUploaded,
  };
}

export interface SaveProductResult {
  product: CatalogProduct;
  changedFields: number;
  mode: "created" | "updated" | "noop";
}

function normalizeProductWriteData(product: CatalogProduct) {
  const id = toSlugId(product.id || product.name, "coffee");
  const cleanStock = Math.max(0, Math.floor(Number(product.stock) || 0));
  const cleanAdditionalImages = Array.isArray(product.additionalImages)
    ? product.additionalImages.map((u) => clampStr(u, 1000)).filter(Boolean).slice(0, 8)
    : [];
  const cleanAdditionalPaths = Array.isArray(product.additionalStoragePaths)
    ? product.additionalStoragePaths.map((p) => clampStr(p, 300)).filter(Boolean).slice(0, 8)
    : [];
  const normalized: Record<string, unknown> = {
    id,
    name: clampStr(product.name, 80),
    category: clampStr(product.category, 60),
    categoryId: toSlugId(product.categoryId || product.category, "cat"),
    origin: clampStr(product.origin || product.category || "House Blend", 60),
    notes: clampStr(product.notes, 140),
    price: Math.max(1, Math.min(100000, Number(product.price) || 1)),
    roast: product.roast,
    bg: clampStr(product.bg || "#F9CB55", 24),
    image: clampStr(product.image, 1000),
    additionalImages: cleanAdditionalImages,
    fallbackImage: clampStr(product.fallbackImage || "/images/first-light.svg", 500),
    description: clampStr(product.description, 1000),
    brewTip: clampStr(product.brewTip, 400),
    weight: clampStr(product.weight || "12 oz (340 g)", 60),
    weightGrams: Math.max(50, Math.min(10000, Number(product.weightGrams) || 340)),
    grossWeightGrams: Math.max(50, Math.min(12000, Number(product.grossWeightGrams) || 365)),
    dimensionsCm: {
      length: Math.max(1, Math.min(200, Number(product.dimensionsCm?.length) || 22)),
      width: Math.max(1, Math.min(200, Number(product.dimensionsCm?.width) || 13)),
      height: Math.max(1, Math.min(200, Number(product.dimensionsCm?.height) || 9)),
    },
    stock: cleanStock,
    isAvailable: cleanStock > 0 ? Boolean(product.isAvailable) : false,
    sortOrder: Math.max(0, Math.min(10000, Number(product.sortOrder) || 1)),
  };
  const storagePath = product.storagePath ? clampStr(product.storagePath, 300) : "";
  if (storagePath) {
    normalized.storagePath = storagePath;
  }
  if (cleanAdditionalPaths.length > 0) {
    normalized.additionalStoragePaths = cleanAdditionalPaths;
  }
  return { id, normalized, cleanStock, cleanAdditionalImages, cleanAdditionalPaths, storagePath };
}

function stringArraysEqual(a: unknown, b: unknown): boolean {
  const arrA = Array.isArray(a) ? a : [];
  const arrB = Array.isArray(b) ? b : [];
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i++) {
    if (arrA[i] !== arrB[i]) return false;
  }
  return true;
}

export async function saveProductAdmin(
  product: CatalogProduct,
  existingProduct?: CatalogProduct | null
): Promise<SaveProductResult> {
  const { id, normalized, cleanStock, cleanAdditionalImages, cleanAdditionalPaths, storagePath } =
    normalizeProductWriteData(product);
  const path = `products/${id}`;
  const docRef = doc(db, "products", id);

  const savedProduct: CatalogProduct = {
    ...product,
    id,
    origin: String(normalized.origin),
    image: String(normalized.image),
    storagePath: storagePath || undefined,
    additionalImages: cleanAdditionalImages,
    additionalStoragePaths: cleanAdditionalPaths,
    stock: cleanStock,
    isAvailable: Boolean(normalized.isAvailable),
    updatedAt: new Date().toISOString(),
  };

  try {
    // Fast partial update path: zero redundant getDoc read, writes only changed fields!
    if (existingProduct && toSlugId(existingProduct.id, "coffee") === id) {
      const prev = normalizeProductWriteData(existingProduct);
      const patch: Record<string, unknown> = {};
      const scalarKeys = [
        "name",
        "category",
        "categoryId",
        "origin",
        "notes",
        "price",
        "roast",
        "bg",
        "image",
        "fallbackImage",
        "description",
        "brewTip",
        "weight",
        "weightGrams",
        "grossWeightGrams",
        "stock",
        "isAvailable",
        "sortOrder",
      ] as const;

      for (const key of scalarKeys) {
        if (normalized[key] !== prev.normalized[key]) {
          patch[key] = normalized[key];
        }
      }

      const nextDims = normalized.dimensionsCm as { length: number; width: number; height: number };
      const prevDims = prev.normalized.dimensionsCm as { length: number; width: number; height: number };
      if (
        nextDims.length !== prevDims.length ||
        nextDims.width !== prevDims.width ||
        nextDims.height !== prevDims.height
      ) {
        patch.dimensionsCm = nextDims;
      }

      if (!stringArraysEqual(cleanAdditionalImages, prev.cleanAdditionalImages)) {
        patch.additionalImages = cleanAdditionalImages;
      }
      if (storagePath !== prev.storagePath) {
        patch.storagePath = storagePath ? storagePath : deleteField();
      }
      if (!stringArraysEqual(cleanAdditionalPaths, prev.cleanAdditionalPaths)) {
        patch.additionalStoragePaths =
          cleanAdditionalPaths.length > 0 ? cleanAdditionalPaths : deleteField();
      }

      const changedCount = Object.keys(patch).length;
      if (changedCount === 0) {
        return { product: savedProduct, changedFields: 0, mode: "noop" };
      }

      patch.updatedAt = serverTimestamp();
      await updateDoc(docRef, patch);
      return { product: savedProduct, changedFields: changedCount, mode: "updated" };
    }

    // Create path: single setDoc write (no redundant pre-read)
    await setDoc(docRef, {
      ...normalized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      product: { ...savedProduct, createdAt: savedProduct.createdAt || new Date().toISOString() },
      changedFields: Object.keys(normalized).length,
      mode: "created",
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function toggleProductAvailabilityAdmin(
  productId: string,
  isAvailable: boolean
): Promise<void> {
  const path = `products/${productId}`;
  try {
    await updateDoc(doc(db, "products", productId), {
      isAvailable,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProductAdmin(
  productId: string,
  storagePath?: string,
  additionalStoragePaths?: string[]
): Promise<void> {
  const path = `products/${productId}`;
  try {
    await deleteDoc(doc(db, "products", productId));
    // Clean up orphaned Storage files in background so UI returns immediately
    if (storagePath) {
      void deleteImageFromStorage(storagePath).catch(() => undefined);
    }
    if (Array.isArray(additionalStoragePaths) && additionalStoragePaths.length > 0) {
      additionalStoragePaths.forEach((p) => {
        if (p) void deleteImageFromStorage(p).catch(() => undefined);
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCategoryAdmin(category: CategoryRecord): Promise<CategoryRecord> {
  const id = toSlugId(category.id || category.name, "cat");
  const path = `categories/${id}`;
  const docRef = doc(db, "categories", id);
  try {
    const existing = await getDoc(docRef);
    const payload = {
      id,
      name: clampStr(category.name, 60),
      description: clampStr(category.description, 300),
      active: Boolean(category.active),
      sortOrder: Math.max(0, Math.min(1000, Number(category.sortOrder) || 1)),
      createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(docRef, payload);
    return {
      id,
      name: payload.name,
      description: payload.description,
      active: payload.active,
      sortOrder: payload.sortOrder,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCategoryAdmin(categoryId: string): Promise<void> {
  const path = `categories/${categoryId}`;
  try {
    await deleteDoc(doc(db, "categories", categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveOriginAdmin(origin: OriginRecord): Promise<OriginRecord> {
  const id = toSlugId(origin.id || origin.name, "origin");
  const path = `origins/${id}`;
  const docRef = doc(db, "origins", id);
  try {
    const existing = await getDoc(docRef);
    const payload = {
      id,
      name: clampStr(origin.name, 60),
      description: clampStr(origin.description, 300),
      active: Boolean(origin.active),
      sortOrder: Math.max(0, Math.min(1000, Number(origin.sortOrder) || 1)),
      createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(docRef, payload);
    return {
      id,
      name: payload.name,
      description: payload.description,
      active: payload.active,
      sortOrder: payload.sortOrder,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteOriginAdmin(originId: string): Promise<void> {
  const path = `origins/${originId}`;
  try {
    await deleteDoc(doc(db, "origins", originId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveSiteContentAdmin(content: SiteContentRecord): Promise<SiteContentRecord> {
  const path = "siteContent/storefront";
  const cleanFeatured = Array.isArray(content.featuredProductIds)
    ? Array.from(
        new Set(content.featuredProductIds.map((id) => clampStr(id, 128)).filter(Boolean))
      ).slice(0, 8)
    : undefined;
  const payload: Record<string, unknown> = {
    id: "storefront",
    announcementText: clampStr(content.announcementText, 180),
    heroEyebrow: clampStr(content.heroEyebrow, 80),
    heroTitleLine1: clampStr(content.heroTitleLine1, 60),
    heroTitleLine2: clampStr(content.heroTitleLine2, 60),
    heroLead: clampStr(content.heroLead, 240),
    heroImage: clampStr(content.heroImage, 1000),
    approachEyebrow: clampStr(content.approachEyebrow, 80),
    approachTitleLine1: clampStr(content.approachTitleLine1, 60),
    approachTitleLine2: clampStr(content.approachTitleLine2, 60),
    approachText: clampStr(content.approachText, 400),
    approachImage: clampStr(content.approachImage, 1000),
    roastScheduleNote: clampStr(content.roastScheduleNote, 200),
    footerTagline: clampStr(content.footerTagline, 240),
    updatedAt: serverTimestamp(),
  };
  if (cleanFeatured && cleanFeatured.length > 0) {
    payload.featuredProductIds = cleanFeatured;
  }
  try {
    await setDoc(doc(db, "siteContent", "storefront"), payload);
    return {
      ...content,
      id: "storefront",
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveShippingConfigAdmin(settings: ShippingSettings): Promise<ShippingSettings> {
  const path = "shippingConfig/default";
  const cleanBlocked = Array.isArray(settings.blockedPincodes)
    ? Array.from(
        new Set(
          settings.blockedPincodes
            .map((p) => String(p).replace(/\D/g, "").slice(0, 6))
            .filter((p) => p.length >= 2)
        )
      ).slice(0, 200)
    : [];

  const sanitized: ShippingSettings = {
    ...settings,
    freeShippingThreshold: Math.max(0, Math.min(100000, Math.round(Number(settings.freeShippingThreshold) || 0))),
    pickupPincode: isValidIndianPincode(settings.pickupPincode) ? settings.pickupPincode : "560001",
    pickupCity: clampStr(settings.pickupCity || "Bengaluru", 60),
    pickupState: clampStr(settings.pickupState || "Karnataka", 60),
    volumetricDivisor: Math.max(1000, Math.min(10000, Math.round(Number(settings.volumetricDivisor) || 5000))),
    defaultPackagingWeightGrams: Math.max(0, Math.min(5000, Math.round(Number(settings.defaultPackagingWeightGrams) || 0))),
    codMaxOrderAmount: Math.max(0, Math.min(200000, Math.round(Number(settings.codMaxOrderAmount) || 0))),
    blockedPincodes: cleanBlocked,
    boxPresets: settings.boxPresets.slice(0, 20),
    promoCodes: settings.promoCodes.slice(0, 50),
    shiprocketChannelId: clampStr(settings.shiprocketChannelId || "", 80),
  };

  try {
    await setDoc(doc(db, "shippingConfig", "default"), {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });
    return sanitized;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchAllOrdersAdmin(): Promise<AdminOrderRecord[]> {
  const path = "orders";
  try {
    const q = query(collection(db, path), orderBy("createdAt", "desc"), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapOrderDoc(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeAllOrdersAdmin(
  onData: (orders: AdminOrderRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = query(collection(db, "orders"), orderBy("createdAt", "desc"), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => mapOrderDoc(d.id, d.data() as Record<string, unknown>)));
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

export async function updateOrderStatusAdmin(
  orderId: string,
  deliveryStatus: DeliveryStatus,
  trackingNumber?: string,
  paymentStatus?: PaymentStatus
): Promise<void> {
  const path = `orders/${orderId}`;
  try {
    const orderRef = doc(db, "orders", orderId);
    const existingSnap = await getDoc(orderRef);
    const existing = existingSnap.exists() ? (existingSnap.data() as Record<string, unknown>) : {};
    const prevDelivery = String(existing.deliveryStatus || "");
    const prevPayment = String(existing.paymentStatus || "");

    const patch: Record<string, unknown> = {
      deliveryStatus,
      statusUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (deliveryStatus === "Roasted & Packed" && !existing.processingAt) {
      patch.processingAt = serverTimestamp();
    } else if (
      (deliveryStatus === "Dispatched" || deliveryStatus === "Out for Delivery") &&
      !existing.shippedAt
    ) {
      patch.shippedAt = serverTimestamp();
    } else if (deliveryStatus === "Delivered") {
      if (!existing.shippedAt) patch.shippedAt = serverTimestamp();
      if (!existing.deliveredAt) patch.deliveredAt = serverTimestamp();
    }

    if (typeof trackingNumber === "string") {
      patch.trackingNumber = clampStr(trackingNumber, 64);
    }
    if (paymentStatus) {
      patch.paymentStatus = paymentStatus;
      patch.orderStatus =
        paymentStatus === "Payment Failed"
          ? "cancelled"
          : paymentStatus === "Pending Payment"
            ? "awaiting_payment"
            : paymentStatus === "Refund Required"
              ? "refund_required"
              : paymentStatus === "Refunded"
                ? "refunded"
                : "confirmed";
      if (paymentStatus === "Payment Failed" && !existing.cancelledAt) {
        patch.cancelledAt = serverTimestamp();
      } else if (paymentStatus === "Refund Required" && !existing.refundRequestedAt) {
        patch.refundRequestedAt = serverTimestamp();
      } else if (paymentStatus === "Refunded" && !existing.refundProcessedAt) {
        patch.refundProcessedAt = serverTimestamp();
      } else if (
        (paymentStatus === "Paid" || paymentStatus === "COD Due") &&
        !existing.confirmedAt
      ) {
        patch.confirmedAt = serverTimestamp();
      }
    }
    await updateDoc(orderRef, patch);

    const eventType: OrderActivityEventType =
      deliveryStatus === "Delivered" && prevDelivery !== "Delivered"
        ? "order_delivered"
        : deliveryStatus === "Out for Delivery" && prevDelivery !== "Out for Delivery"
          ? "order_out_for_delivery"
          : deliveryStatus === "Dispatched" && prevDelivery !== "Dispatched"
            ? "order_shipped"
            : deliveryStatus === "Roasted & Packed" && prevDelivery !== "Roasted & Packed"
              ? "order_processing"
              : paymentStatus === "Payment Failed" && prevPayment !== "Payment Failed"
                ? "order_cancelled"
                : "admin_status_updated";

    const statusChangeParts: string[] = [];
    if (prevDelivery !== deliveryStatus) {
      statusChangeParts.push(`Delivery: ${prevDelivery || "—"} → ${deliveryStatus}`);
    }
    if (paymentStatus && prevPayment !== paymentStatus) {
      statusChangeParts.push(`Payment: ${prevPayment || "—"} → ${paymentStatus}`);
    }
    if (typeof trackingNumber === "string" && trackingNumber.trim()) {
      statusChangeParts.push(`AWB: ${clampStr(trackingNumber, 64)}`);
    }

    const activityPayload: Record<string, unknown> = {
      orderId,
      eventType,
      label:
        statusChangeParts.length > 0
          ? `Admin updated order (${deliveryStatus})`
          : `Order details saved by admin`,
      actor: "admin",
      source: "admin_panel",
      occurredAt: serverTimestamp(),
      previousStatus: prevDelivery || prevPayment || undefined,
      nextStatus: paymentStatus || deliveryStatus,
      note: statusChangeParts.join(" · ") || undefined,
    };
    const adminEmail = clampStr(auth.currentUser?.email || "", 180);
    if (adminEmail) activityPayload.actorEmail = adminEmail;
    // Strip undefined fields for Firestore SDK safety
    Object.keys(activityPayload).forEach((k) => {
      if (activityPayload[k] === undefined) delete activityPayload[k];
    });
    await addDoc(collection(db, "orders", orderId, "activity"), activityPayload).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchAllCustomersAdmin(): Promise<CustomerProfile[]> {
  const path = "users";
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        uid: d.id,
        email: String(data.email || ""),
        displayName: String(data.displayName || ""),
        phone: String(data.phone || ""),
        defaultPincode: String(data.defaultPincode || ""),
        coffeePreference:
          data.coffeePreference === "ground" ? "ground" : data.coffeePreference === "whole-bean" ? "whole-bean" : undefined,
        lastLoginAt: optionalTimestampToIso(data.lastLoginAt),
        createdAt: optionalTimestampToIso(data.createdAt),
        updatedAt: optionalTimestampToIso(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllReviewsAdmin(): Promise<ReviewRecord[]> {
  const path = "reviews";
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        userId: String(data.userId || "customer"),
        author: String(data.author || ""),
        city: String(data.city || ""),
        productId: String(data.productId || ""),
        productName: String(data.productName || ""),
        rating: Number(data.rating) || 5,
        title: String(data.title || ""),
        quote: String(data.quote || ""),
        brewMethod: String(data.brewMethod || ""),
        approved: Boolean(data.approved),
        createdAt: timestampToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateReviewApprovedAdmin(
  reviewId: string,
  approved: boolean
): Promise<void> {
  const path = `reviews/${reviewId}`;
  try {
    await updateDoc(doc(db, "reviews", reviewId), { approved });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteReviewAdmin(reviewId: string): Promise<void> {
  const path = `reviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, "reviews", reviewId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchAdminsList(): Promise<AdminMemberRecord[]> {
  const path = "admins";
  try {
    const snap = await getDocs(query(collection(db, path), limit(50)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        uid: d.id,
        email: String(data.email || ""),
        addedBy: String(data.addedBy || ""),
        createdAt: timestampToIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addAdminMember(uid: string, email: string, addedBy: string): Promise<void> {
  const cleanUid = clampStr(uid, 128);
  const path = `admins/${cleanUid}`;
  try {
    await setDoc(doc(db, "admins", cleanUid), {
      uid: cleanUid,
      email: clampStr(email, 160),
      addedBy,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeAdminMember(uid: string): Promise<void> {
  const path = `admins/${uid}`;
  try {
    await deleteDoc(doc(db, "admins", uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Firebase Storage Image Management ----------

export async function uploadImageToStorage(
  file: File,
  folder: "products" | "site",
  onProgress?: (percent: number) => void
): Promise<{ url: string; storagePath: string; compressed?: boolean; finalBytes?: number; originalBytes?: number }> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please select an image file (PNG, JPG, WebP, or SVG).");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Image file size must be 10 MB or less.");
  }

  onProgress?.(2);
  const optimized = await optimizeImageForUpload(file, {
    maxDimension: folder === "products" ? 1200 : 1600,
    quality: 0.82,
  });
  const uploadFile = optimized.file;
  if (uploadFile.size > 5 * 1024 * 1024) {
    throw new Error("Compressed image is still larger than 5 MB. Please choose a smaller photo.");
  }

  const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 60);
  const storagePath = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${safeName}`;
  const storageRef = ref(storage, storagePath);

  return new Promise((resolve, reject) => {
    const uploadTask = uploadBytesResumable(storageRef, uploadFile, {
      contentType: uploadFile.type,
      cacheControl: "public, max-age=31536000, immutable",
    });
    uploadTask.on(
      "state_changed",
      (snapshot) => {
        if (onProgress && snapshot.totalBytes > 0) {
          const pct = Math.min(99, Math.max(5, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)));
          onProgress(pct);
        }
      },
      (error) => {
        reject(
          new Error(
            error.code === "storage/unauthorized"
              ? "Storage upload denied. Deploy storage.rules and verify you are signed in with an admin account."
              : error.message || "Failed to upload image to Firebase Storage."
          )
        );
      },
      async () => {
        try {
          const url = await getDownloadURL(uploadTask.snapshot.ref);
          onProgress?.(100);
          resolve({
            url,
            storagePath,
            compressed: optimized.compressed,
            finalBytes: optimized.finalBytes,
            originalBytes: optimized.originalBytes,
          });
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

export async function deleteImageFromStorage(storagePath: string): Promise<void> {
  if (!storagePath) return;
  const storageRef = ref(storage, storagePath);
  await deleteObject(storageRef);
}
