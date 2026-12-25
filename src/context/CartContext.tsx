import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SHIPPING_SETTINGS,
  type PublicShippingConfig,
  type StoredOrderRecord,
} from "../../shared/shippingTypes";
import { FREE_SHIPPING_THRESHOLD, isFreeShipping } from "../data/products";
import { fetchPublicShippingConfig } from "../services/shippingApi";
import {
  DEFAULT_CATEGORIES,
  DEFAULT_ORIGINS,
  DEFAULT_SITE_CONTENT,
  decrementOrClearUserCartFirestore,
  fetchCategoriesFromFirestore,
  fetchOriginsFromFirestore,
  fetchSiteContentFromFirestore,
  fetchUserCart,
  mergeGuestCartToFirestore,
  subscribeApprovedReviews,
  subscribeCatalogProducts,
  syncCartItemToFirestore,
  type CatalogProduct,
  type CategoryRecord,
  type OriginRecord,
  type ReviewRecord,
  type SiteContentRecord,
} from "../services/firebaseStore";
import { useAuth } from "./AuthContext";
import { auth } from "../lib/firebase";
import { AuthSessionError } from "../utils/authSession";
import {
  buildAuthRouteUrl,
  consumePendingAuthAction,
  savePendingAuthAction,
} from "../utils/authRedirect";

const CART_KEY = "daymark-cart";
const CART_OWNER_KEY = "daymark-cart-owner";
const CART_PENDING_KEY = "daymark-cart-pending";
const CLEARED_ORDERS_KEY = "daymark-cleared-orders";
const LAST_ORDER_KEY = "daymark-last-order";
const SAVED_PIN_KEY = "daymark-dest-pincode";
const STOREFRONT_META_CACHE_KEY = "daymark-storefront-meta-v1";

interface StorefrontMetaCache {
  categories?: CategoryRecord[];
  origins?: OriginRecord[];
  siteContent?: SiteContentRecord;
  shippingConfig?: PublicShippingConfig;
}

function readStorefrontMetaCache(): StorefrontMetaCache {
  try {
    const raw = window.sessionStorage.getItem(STOREFRONT_META_CACHE_KEY);
    return raw ? (JSON.parse(raw) as StorefrontMetaCache) : {};
  } catch {
    return {};
  }
}

function writeStorefrontMetaCache(patch: StorefrontMetaCache): void {
  try {
    const prev = readStorefrontMetaCache();
    window.sessionStorage.setItem(STOREFRONT_META_CACHE_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    /* storage unavailable */
  }
}

export type RoutePath =
  | "/"
  | "/shop"
  | "/product"
  | "/approach"
  | "/cart"
  | "/checkout"
  | "/order-confirmation"
  | "/payment-recovery"
  | "/payment-verification"
  | "/payment-failed"
  | "/pages/shipping"
  | "/login"
  | "/signup"
  | "/forgot-password"
  | "/reset-password"
  | "/auth/action"
  | "/account"
  | "/admin"
  | "/admin/shipping";

export interface CartLine {
  product: CatalogProduct;
  qty: number;
}

export type OrderRecord = StoredOrderRecord;

const INITIAL_PUBLIC_CONFIG: PublicShippingConfig = {
  freeShippingThreshold: DEFAULT_SHIPPING_SETTINGS.freeShippingThreshold,
  freeShippingEvaluatesAfterDiscount: DEFAULT_SHIPPING_SETTINGS.freeShippingEvaluatesAfterDiscount,
  pickupPincode: DEFAULT_SHIPPING_SETTINGS.pickupPincode,
  pickupCity: DEFAULT_SHIPPING_SETTINGS.pickupCity,
  pickupState: DEFAULT_SHIPPING_SETTINGS.pickupState,
  volumetricDivisor: DEFAULT_SHIPPING_SETTINGS.volumetricDivisor,
  defaultPackagingWeightGrams: DEFAULT_SHIPPING_SETTINGS.defaultPackagingWeightGrams,
  productWeights: DEFAULT_SHIPPING_SETTINGS.productWeights,
  codEnabled: DEFAULT_SHIPPING_SETTINGS.codEnabled,
  codMaxOrderAmount: DEFAULT_SHIPPING_SETTINGS.codMaxOrderAmount,
  promoCodes: DEFAULT_SHIPPING_SETTINGS.promoCodes.filter((p) => p.active),
  courierMode: DEFAULT_SHIPPING_SETTINGS.courierMode,
  liveApiConfigured: false,
  liveApiVerified: false,
};

interface CartContextValue {
  route: RoutePath;
  search: string;
  navigate: (to: string, options?: { replace?: boolean }) => void;
  products: CatalogProduct[];
  productMap: Map<string, CatalogProduct>;
  categories: CategoryRecord[];
  origins: OriginRecord[];
  siteContent: SiteContentRecord;
  reviews: ReviewRecord[];
  reviewsLoaded: boolean;
  reviewsError: string | null;
  catalogLoaded: boolean;
  catalogError: string | null;
  hasFirestoreCatalog: boolean;
  refreshStorefront: () => Promise<void>;
  cart: Record<string, number>;
  cartLines: CartLine[];
  cartReady: boolean;
  itemCount: number;
  subtotal: number;
  netWeightGrams: number;
  grossProductWeightGrams: number;
  freeShippingThreshold: number;
  freeShippingLabel: string;
  shippingConfig: PublicShippingConfig;
  refreshShippingConfig: () => Promise<void>;
  savedPincode: string;
  setSavedPincode: (pin: string) => void;
  shippingLabel: string;
  drawerOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
  lastAddedId: string | null;
  addToCart: (id: string, qty?: number, toastText?: string, options?: { openDrawer?: boolean }) => boolean;
  setQty: (id: string, qty: number) => void;
  removeItem: (id: string) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  bumpKey: number;
  lastOrder: OrderRecord | null;
  clearPurchasedItemsForOrder: (
    record: OrderRecord,
    options?: { serverCartCleared?: boolean }
  ) => void;
  completeOrder: (
    record: OrderRecord,
    attemptId?: string,
    options?: { serverCartCleared?: boolean }
  ) => void;
  stockIssues: string[];
  hasStockIssues: boolean;
}

const CartContext = createContext<CartContextValue | null>(null);

function normalizeRoute(pathname: string): RoutePath {
  const clean = pathname.replace(/\/+$/, "") || "/";
  switch (clean) {
    case "/":
    case "/index.html":
      return "/";
    case "/shop":
    case "/shop.html":
      return "/shop";
    case "/product":
    case "/product.html":
      return "/product";
    case "/approach":
    case "/approach.html":
    case "/pages/roasting":
    case "/pages/roasting.html":
    case "/pages/sourcing":
    case "/pages/sourcing.html":
      return "/approach";
    case "/cart":
    case "/cart.html":
      return "/cart";
    case "/checkout":
    case "/checkout.html":
      return "/checkout";
    case "/order-confirmation":
    case "/order-confirmation.html":
      return "/order-confirmation";
    case "/payment-recovery":
    case "/payment-recovery.html":
      return "/payment-recovery";
    case "/payment-verification":
    case "/payment-verification.html":
      return "/payment-verification";
    case "/payment-failed":
    case "/payment-failed.html":
      return "/payment-failed";
    case "/pages/shipping":
    case "/pages/shipping.html":
      return "/pages/shipping";
    case "/login":
      return "/login";
    case "/signup":
      return "/signup";
    case "/forgot-password":
      return "/forgot-password";
    case "/reset-password":
      return "/reset-password";
    case "/auth/action":
      return "/auth/action";
    case "/account":
      return "/account";
    case "/admin":
      return "/admin";
    case "/admin/shipping":
    case "/admin/shipping.html":
      return "/admin/shipping";
    default:
      return "/";
  }
}

interface PendingCartOp {
  uid: string;
  qty: number;
  ts: number;
}

function readCartOwner(): string {
  try {
    return window.localStorage.getItem(CART_OWNER_KEY) || "";
  } catch {
    return "";
  }
}

function readPendingCartOpsMap(): Record<string, PendingCartOp> {
  try {
    const raw = window.localStorage.getItem(CART_PENDING_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const clean: Record<string, PendingCartOp> = {};
    Object.entries(parsed as Record<string, unknown>).forEach(([id, entry]) => {
      if (!entry || typeof entry !== "object") return;
      const obj = entry as Partial<PendingCartOp>;
      if (typeof obj.uid !== "string" || !obj.uid) return;
      const qty = Math.floor(Number(obj.qty));
      const ts = Number(obj.ts);
      if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(ts)) return;
      clean[id] = { uid: obj.uid, qty: Math.min(99, qty), ts };
    });
    return clean;
  } catch {
    return {};
  }
}

function writePendingCartOpsMap(map: Record<string, PendingCartOp>): void {
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(CART_PENDING_KEY);
    } else {
      window.localStorage.setItem(CART_PENDING_KEY, JSON.stringify(map));
    }
  } catch {
    /* storage unavailable */
  }
}

function readPendingCartOpsForUser(uid: string): Record<string, number> {
  const all = readPendingCartOpsMap();
  const mine: Record<string, number> = {};
  Object.entries(all).forEach(([productId, entry]) => {
    if (entry.uid === uid) {
      mine[productId] = entry.qty;
    }
  });
  return mine;
}

function readClearedOrderIdsMap(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(CLEARED_ORDERS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const clean: Record<string, string[]> = {};
    Object.entries(parsed as Record<string, unknown>).forEach(([uid, ids]) => {
      if (Array.isArray(ids)) {
        clean[uid] = ids
          .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          .slice(-50);
      }
    });
    return clean;
  } catch {
    return {};
  }
}

function hasOrderBeenClearedForUser(uid: string, orderId: string): boolean {
  if (!uid || !orderId) return false;
  const map = readClearedOrderIdsMap();
  return Array.isArray(map[uid]) && map[uid].includes(orderId);
}

function markOrderClearedForUser(uid: string, orderId: string): void {
  if (!uid || !orderId) return;
  try {
    const map = readClearedOrderIdsMap();
    const list = Array.isArray(map[uid]) ? map[uid].filter((id) => id !== orderId) : [];
    list.push(orderId);
    map[uid] = list.slice(-50);
    window.localStorage.setItem(CLEARED_ORDERS_KEY, JSON.stringify(map));
  } catch {
    /* storage unavailable */
  }
}

export function isConfirmedOrderForCartClear(record: OrderRecord | null | undefined): boolean {
  if (!record) return false;
  const rec = record as OrderRecord & {
    orderStatus?: string;
    paymentStatus?: string;
    paymentMethod?: string;
    id?: string;
  };
  const orderStatus = String(rec.orderStatus || "").toLowerCase();
  const paymentStatus = String(rec.paymentStatus || "");

  if (
    orderStatus === "cancelled" ||
    orderStatus === "refund_required" ||
    orderStatus === "refunded" ||
    orderStatus === "awaiting_payment"
  ) {
    return false;
  }
  if (
    paymentStatus === "Pending Payment" ||
    paymentStatus === "Payment Failed" ||
    paymentStatus === "Refund Required" ||
    paymentStatus === "Refunded"
  ) {
    return false;
  }
  if (orderStatus === "confirmed") return true;
  if (paymentStatus === "Paid" || paymentStatus === "COD Due") return true;
  if (rec.paymentMethod === "cod" && Boolean(rec.id)) return true;
  return false;
}

function subtractPurchasedQuantities(
  currentCart: Record<string, number>,
  items: OrderRecord["items"]
): { nextCart: Record<string, number>; purchasedQtyByProduct: Map<string, number> } {
  const purchasedQtyByProduct = new Map<string, number>();
  for (const item of items || []) {
    const pid = String(item?.id || "").trim();
    const qty = Math.max(0, Math.floor(Number(item?.qty) || 0));
    if (!pid || qty <= 0) continue;
    purchasedQtyByProduct.set(pid, (purchasedQtyByProduct.get(pid) || 0) + qty);
  }
  const nextCart: Record<string, number> = { ...currentCart };
  purchasedQtyByProduct.forEach((purchasedQty, pid) => {
    const currentQty = Math.max(0, Math.floor(Number(nextCart[pid]) || 0));
    if (currentQty <= purchasedQty) {
      delete nextCart[pid];
    } else {
      nextCart[pid] = currentQty - purchasedQty;
    }
  });
  return { nextCart, purchasedQtyByProduct };
}

function loadLocalCart(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(CART_KEY);
    const data = raw ? JSON.parse(raw) : {};
    const clean: Record<string, number> = {};
    if (data && typeof data === "object") {
      Object.entries(data).forEach(([id, qty]) => {
        const n = Math.floor(Number(qty));
        if (n > 0) clean[id] = Math.min(n, 99);
      });
    }
    return clean;
  } catch {
    return {};
  }
}

function loadLastOrder(): OrderRecord | null {
  try {
    const raw = window.localStorage.getItem(LAST_ORDER_KEY);
    return raw ? (JSON.parse(raw) as OrderRecord) : null;
  } catch {
    return null;
  }
}

function loadSavedPincode(): string {
  try {
    const raw = window.localStorage.getItem(SAVED_PIN_KEY) || "";
    return /^[1-9][0-9]{5}$/.test(raw) ? raw : "";
  } catch {
    return "";
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const { user, authReady, isVerified } = useAuth();
  const [route, setRoute] = useState<RoutePath>(() => normalizeRoute(window.location.pathname));
  const [search, setSearch] = useState<string>(() => window.location.search);

  const initialMeta = useMemo(() => readStorefrontMetaCache(), []);
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [categories, setCategories] = useState<CategoryRecord[]>(() =>
    initialMeta.categories?.length ? initialMeta.categories : DEFAULT_CATEGORIES
  );
  const [origins, setOrigins] = useState<OriginRecord[]>(() =>
    initialMeta.origins?.length ? initialMeta.origins : DEFAULT_ORIGINS
  );
  const [siteContent, setSiteContent] = useState<SiteContentRecord>(
    () => initialMeta.siteContent ?? DEFAULT_SITE_CONTENT
  );
  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [reviewsLoaded, setReviewsLoaded] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [hasFirestoreCatalog, setHasFirestoreCatalog] = useState(false);

  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartSyncedUid, setCartSyncedUid] = useState<string | null>(null);
  const [lastOrder, setLastOrder] = useState<OrderRecord | null>(loadLastOrder);
  const [savedPincode, setSavedPincodeState] = useState<string>(loadSavedPincode);
  const [shippingConfig, setShippingConfig] = useState<PublicShippingConfig>(
    () => initialMeta.shippingConfig ?? INITIAL_PUBLIC_CONFIG
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lastAddedId, setLastAddedId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [bumpKey, setBumpKey] = useState(0);
  const toastTimer = useRef<number | null>(null);
  const lastAddedTimer = useRef<number | null>(null);
  const cartRef = useRef<Record<string, number>>({});
  const syncedUidRef = useRef<string | null>(null);
  const clearedOrderIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  useEffect(() => {
    return () => {
      if (lastAddedTimer.current) window.clearTimeout(lastAddedTimer.current);
    };
  }, []);

  const markLastAdded = useCallback((id: string) => {
    setLastAddedId(id);
    if (lastAddedTimer.current) window.clearTimeout(lastAddedTimer.current);
    lastAddedTimer.current = window.setTimeout(() => setLastAddedId(null), 4000);
  }, []);

  const productMap = useMemo(
    () => new Map<string, CatalogProduct>(products.map((p) => [p.id, p])),
    [products]
  );
  const productMapRef = useRef(productMap);
  useEffect(() => {
    productMapRef.current = productMap;
  }, [productMap]);

  const refreshShippingConfig = useCallback(async () => {
    try {
      const cfg = await fetchPublicShippingConfig();
      setShippingConfig(cfg);
      writeStorefrontMetaCache({ shippingConfig: cfg });
    } catch {
      /* keep defaults when offline */
    }
  }, []);

  const refreshStorefront = useCallback(async () => {
    try {
      const [remoteCats, remoteOrigins, remoteContent] = await Promise.all([
        fetchCategoriesFromFirestore().catch(() => []),
        fetchOriginsFromFirestore().catch(() => []),
        fetchSiteContentFromFirestore().catch(() => null),
      ]);

      const nextCats = remoteCats.length > 0 ? remoteCats : DEFAULT_CATEGORIES;
      const nextOrigins = remoteOrigins.length > 0 ? remoteOrigins : DEFAULT_ORIGINS;
      const nextContent = remoteContent ?? DEFAULT_SITE_CONTENT;

      setCategories(nextCats);
      setOrigins(nextOrigins);
      setSiteContent(nextContent);
      writeStorefrontMetaCache({
        categories: nextCats,
        origins: nextOrigins,
        siteContent: nextContent,
      });
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : "Could not load storefront metadata.");
    }
  }, []);

  useEffect(() => {
    setCatalogError(null);
    const unsub = subscribeCatalogProducts(
      (remoteProducts) => {
        setProducts(remoteProducts);
        setHasFirestoreCatalog(remoteProducts.length > 0);
        setCatalogLoaded(true);
        setCatalogError(null);
      },
      (err) => {
        setCatalogError(err.message || "Unable to fetch coffee catalog from Firestore.");
        setCatalogLoaded(true);
      }
    );
    const unsubReviews = subscribeApprovedReviews(
      (remoteReviews) => {
        setReviews(remoteReviews);
        setReviewsLoaded(true);
        setReviewsError(null);
      },
      (err) => {
        setReviewsError(err.message || "Unable to load customer reviews from Firestore.");
        setReviewsLoaded(true);
      }
    );
    void refreshStorefront();
    void refreshShippingConfig();
    return () => {
      unsub();
      unsubReviews();
    };
  }, [refreshStorefront, refreshShippingConfig]);

  // Sync user cart with Firestore when a verified customer logs in (after live catalog loads so stock clamps accurately)
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      syncedUidRef.current = null;
      clearedOrderIdsRef.current.clear();
      setCartSyncedUid(null);
      setCart({});
      cartRef.current = {};
      setDrawerOpen(false);
      return;
    }
    if (!isVerified) {
      syncedUidRef.current = null;
      setCartSyncedUid(null);
      return;
    }
    if (!catalogLoaded) return;
    if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
      syncedUidRef.current = null;
      setCartSyncedUid(null);
      return;
    }
    if (syncedUidRef.current === user.uid) return;
    syncedUidRef.current = user.uid;
    let cancelled = false;
    let completed = false;

    const pendingOpsSnapshot = readPendingCartOpsMap();
    const pendingOps = readPendingCartOpsForUser(user.uid);
    const hasPendingOps = Object.keys(pendingOps).length > 0;
    // Never treat the signed-in user's cached localStorage cart as a guest cart to add on top
    // of Firestore — guests cannot add to daymark-cart directly, and summing caused quantities
    // to double on every page refresh up to product.stock.
    void mergeGuestCartToFirestore(
      user.uid,
      {},
      productMapRef.current,
      hasPendingOps ? { pendingOps } : undefined
    )
      .then(({ merged, adjustments, syncedProductIds }) => {
        if (cancelled || auth.currentUser?.uid !== user.uid) return;
        const currentPending = readPendingCartOpsMap();
        const reconciled: Record<string, number> = { ...merged };
        Object.entries(currentPending).forEach(([productId, entry]) => {
          if (entry.uid !== user.uid) return;
          const snap = pendingOpsSnapshot[productId];
          // Preserve any newer mutation written while initial Firestore sync was in flight
          if (!snap || snap.uid !== user.uid || entry.ts > snap.ts) {
            if (entry.qty <= 0) {
              delete reconciled[productId];
            } else {
              reconciled[productId] = entry.qty;
            }
          }
        });
        cartRef.current = reconciled;
        setCart(reconciled);
        try {
          window.localStorage.setItem(CART_KEY, JSON.stringify(reconciled));
          window.localStorage.setItem(CART_OWNER_KEY, user.uid);
        } catch {
          /* storage unavailable */
        }
        if (syncedProductIds.length > 0) {
          let modified = false;
          syncedProductIds.forEach((productId) => {
            const entry = currentPending[productId];
            const snap = pendingOpsSnapshot[productId];
            if (
              entry &&
              snap &&
              entry.uid === user.uid &&
              snap.uid === user.uid &&
              entry.ts === snap.ts &&
              entry.qty === snap.qty
            ) {
              delete currentPending[productId];
              modified = true;
            }
          });
          if (modified) writePendingCartOpsMap(currentPending);
        }
        if (adjustments.length > 0) {
          showToast(adjustments[0]);
        }
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof AuthSessionError || auth.currentUser?.uid !== user.uid) {
          syncedUidRef.current = null;
          setCartSyncedUid(null);
          return;
        }
        if (readCartOwner() === user.uid) {
          const cached = loadLocalCart();
          cartRef.current = cached;
          setCart(cached);
        }
      })
      .finally(() => {
        completed = true;
        if (!cancelled && auth.currentUser?.uid === user.uid) {
          setCartSyncedUid(user.uid);
        }
      });

    return () => {
      cancelled = true;
      if (!completed && syncedUidRef.current === user.uid) {
        syncedUidRef.current = null;
      }
    };
  }, [authReady, user, isVerified, catalogLoaded]);

  const setSavedPincode = useCallback((pin: string) => {
    const clean = pin.replace(/\D/g, "").slice(0, 6);
    setSavedPincodeState(clean);
    try {
      if (clean) {
        window.localStorage.setItem(SAVED_PIN_KEY, clean);
      } else {
        window.localStorage.removeItem(SAVED_PIN_KEY);
      }
    } catch {
      /* storage unavailable */
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 2400);
  }, []);

  const persistCart = useCallback(
    (next: Record<string, number>) => {
      try {
        window.localStorage.setItem(CART_KEY, JSON.stringify(next));
        if (user?.uid) {
          window.localStorage.setItem(CART_OWNER_KEY, user.uid);
        }
      } catch {
        /* storage unavailable */
      }
    },
    [user?.uid]
  );

  const syncCartMutation = useCallback((uid: string, productId: string, qty: number) => {
    if (!auth.currentUser || auth.currentUser.uid !== uid) return;
    const cleanQty = qty <= 0 ? 0 : Math.min(99, Math.floor(qty));
    const ts = Date.now();
    const nextPending = readPendingCartOpsMap();
    nextPending[productId] = { uid, qty: cleanQty, ts };
    writePendingCartOpsMap(nextPending);

    void syncCartItemToFirestore(uid, productId, cleanQty)
      .then(() => {
        const currentPending = readPendingCartOpsMap();
        const entry = currentPending[productId];
        if (entry && entry.uid === uid && entry.ts === ts) {
          delete currentPending[productId];
          writePendingCartOpsMap(currentPending);
        }
      })
      .catch(() => undefined);
  }, []);

  // Real-time stock reconciliation: whenever live Firestore `onSnapshot` lowers positive stock
  // below a customer's bag quantity, clamp it immediately across state, localStorage, and Firestore.
  // Items that reach 0 stock remain visible with an "Out of stock" warning & blocked checkout.
  useEffect(() => {
    if (!catalogLoaded || !products.length) return;
    if (user && isVerified && cartSyncedUid !== user.uid) return;
    const current = cartRef.current;
    const entries = Object.entries(current);
    if (entries.length === 0) return;

    let changed = false;
    const next: Record<string, number> = { ...current };
    const updatedToSync: Array<{ id: string; qty: number }> = [];
    let firstNotice = "";

    for (const [id, rawQty] of entries) {
      const product = productMap.get(id);
      if (!product) continue;
      if (product.isAvailable && product.stock > 0 && rawQty > product.stock) {
        const clamped = Math.min(99, Math.floor(product.stock));
        next[id] = clamped;
        changed = true;
        updatedToSync.push({ id, qty: clamped });
        if (!firstNotice) {
          firstNotice = `${product.name} adjusted to ${clamped} bag${clamped === 1 ? "" : "s"} to match live stock.`;
        }
      }
    }

    if (!changed) return;
    cartRef.current = next;
    persistCart(next);
    setCart(next);
    if (firstNotice) showToast(firstNotice);
    if (user && isVerified) {
      updatedToSync.forEach(({ id, qty }) => {
        syncCartMutation(user.uid, id, qty);
      });
    }
  }, [catalogLoaded, products, productMap, user, isVerified, cartSyncedUid, persistCart, syncCartMutation, showToast]);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    const [pathPart, hashPart] = to.split("#");
    const [rawPathname, rawQuery] = (pathPart || "/").split("?");
    const nextRoute = normalizeRoute(rawPathname || "/");
    const nextSearch = rawQuery ? `?${rawQuery}` : "";
    const fullUrl = `${nextRoute}${nextSearch}${hashPart ? `#${hashPart}` : ""}`;

    if (options?.replace) {
      window.history.replaceState({}, "", fullUrl);
    } else {
      window.history.pushState({}, "", fullUrl);
    }
    setRoute(nextRoute);
    setSearch(nextSearch);
    setDrawerOpen(false);

    if (hashPart) {
      window.setTimeout(() => {
        const el = document.getElementById(hashPart);
        if (el) el.scrollIntoView({ behavior: "smooth" });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizeRoute(window.location.pathname));
      setSearch(window.location.search);
      setDrawerOpen(false);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === CART_KEY) {
        if (!user || !isVerified || readCartOwner() !== user.uid) return;
        const synced = loadLocalCart();
        cartRef.current = synced;
        setCart(synced);
      }
      if (e.key === LAST_ORDER_KEY) setLastOrder(loadLastOrder());
      if (e.key === SAVED_PIN_KEY) setSavedPincodeState(loadSavedPincode());
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("storage", onStorage);
    };
  }, [user, isVerified]);

  const getCurrentFullPath = useCallback(() => {
    return `${window.location.pathname}${window.location.search}${window.location.hash}`;
  }, []);

  const setQty = useCallback(
    (id: string, qty: number) => {
      if (!authReady) return;
      if (!user) {
        showToast("Please sign in to manage your bag.");
        navigate(buildAuthRouteUrl("login", getCurrentFullPath()));
        return;
      }
      if (!isVerified) {
        showToast("Verify your email in My Account to update your bag.");
        navigate("/account");
        return;
      }
      const product = productMap.get(id);
      if (!product) return;

      const requested = Math.floor(Number(qty) || 0);
      const currentQty = cartRef.current[id] || 0;
      const maxAllowed = product.isAvailable ? Math.min(99, Math.max(0, Math.floor(product.stock))) : 0;

      if (requested > 0 && maxAllowed <= 0) {
        showToast(`${product.name} is currently out of stock.`);
        return;
      }

      const clampedQty = requested <= 0 ? 0 : Math.min(requested, maxAllowed);
      if (requested > maxAllowed && maxAllowed > 0) {
        showToast(
          `Only ${maxAllowed} bag${maxAllowed === 1 ? "" : "s"} of ${product.name} available.`
        );
      }
      if (clampedQty === currentQty && requested > maxAllowed) {
        return;
      }

      const next = { ...cartRef.current };
      if (clampedQty <= 0) {
        delete next[id];
      } else {
        next[id] = clampedQty;
      }
      cartRef.current = next;
      persistCart(next);
      setCart(next);
      setBumpKey((k) => k + 1);
      syncCartMutation(user.uid, id, clampedQty);
    },
    [authReady, user, isVerified, productMap, persistCart, syncCartMutation, showToast, navigate, getCurrentFullPath]
  );

  const addToCart = useCallback(
    (
      id: string,
      qty = 1,
      toastText?: string,
      options?: { openDrawer?: boolean }
    ): boolean => {
      if (!authReady) return false;
      const product = productMap.get(id);
      if (!product) return false;
      const maxStock = product.isAvailable ? Math.min(99, Math.max(0, Math.floor(product.stock))) : 0;
      if (maxStock <= 0) {
        showToast(`${product.name} is currently sold out.`);
        return false;
      }

      if (!user) {
        const returnTo = getCurrentFullPath();
        savePendingAuthAction({
          type: "add_to_cart",
          productId: id,
          productName: product.name,
          qty,
          toastText,
          returnTo,
        });
        showToast("Sign in or create an account to add coffee to your bag.");
        navigate(buildAuthRouteUrl("login", returnTo));
        return false;
      }

      if (!isVerified) {
        const returnTo = getCurrentFullPath();
        savePendingAuthAction({
          type: "add_to_cart",
          productId: id,
          productName: product.name,
          qty,
          toastText,
          returnTo,
        });
        showToast("Verify your email in My Account to add items to your bag.");
        navigate("/account");
        return false;
      }

      const safeQty = Math.max(1, Math.floor(qty) || 1);
      const currentQty = cartRef.current[id] || 0;
      const remaining = Math.max(0, maxStock - currentQty);
      if (remaining <= 0) {
        showToast(
          `Only ${maxStock} bag${maxStock === 1 ? "" : "s"} of ${product.name} available — already in your bag.`
        );
        return false;
      }

      const addedQty = Math.min(safeQty, remaining);
      const finalQty = currentQty + addedQty;
      const next = {
        ...cartRef.current,
        [id]: finalQty,
      };
      cartRef.current = next;
      persistCart(next);
      setCart(next);
      setBumpKey((k) => k + 1);
      markLastAdded(id);
      if (options?.openDrawer !== false) {
        setDrawerOpen(true);
      }
      if (addedQty < safeQty) {
        showToast(
          `Added ${addedQty} bag${addedQty === 1 ? "" : "s"} of ${product.name} — only ${maxStock} available.`
        );
      } else {
        showToast(toastText || `${product.name} added to bag.`);
      }
      syncCartMutation(user.uid, id, finalQty);
      return true;
    },
    [authReady, user, isVerified, productMap, persistCart, syncCartMutation, showToast, navigate, getCurrentFullPath, markLastAdded]
  );

  // Replay a pending guest add-to-cart action once verified user & catalog & cart sync are ready
  useEffect(() => {
    if (!authReady || !user || !isVerified || !catalogLoaded || cartSyncedUid !== user.uid) {
      return;
    }
    const isAuthRoute =
      route === "/login" ||
      route === "/signup" ||
      route === "/forgot-password" ||
      route === "/reset-password";
    if (isAuthRoute) return;

    const pending = consumePendingAuthAction();
    if (!pending || pending.type !== "add_to_cart") return;

    const product = productMap.get(pending.productId);
    if (!product) return;
    const maxStock = product.isAvailable ? Math.min(99, Math.max(0, Math.floor(product.stock))) : 0;
    if (maxStock <= 0) {
      showToast(`${product.name} is currently sold out.`);
      return;
    }

    const currentQty = cartRef.current[pending.productId] || 0;
    const remaining = Math.max(0, maxStock - currentQty);
    if (remaining <= 0) {
      showToast(
        `Only ${maxStock} bag${maxStock === 1 ? "" : "s"} of ${product.name} available — already in your bag.`
      );
      setDrawerOpen(true);
      return;
    }

    const requestedQty = Math.max(1, Math.floor(pending.qty) || 1);
    const addedQty = Math.min(requestedQty, remaining);
    const finalQty = currentQty + addedQty;
    const next = { ...cartRef.current, [pending.productId]: finalQty };
    cartRef.current = next;
    persistCart(next);
    setCart(next);
    setBumpKey((k) => k + 1);
    markLastAdded(pending.productId);
    setDrawerOpen(true);
    if (addedQty < requestedQty) {
      showToast(
        `Added ${addedQty} bag${addedQty === 1 ? "" : "s"} of ${product.name} — only ${maxStock} available.`
      );
    } else {
      showToast(
        pending.toastText || `${addedQty > 1 ? `${addedQty} × ` : ""}${product.name} added to bag.`
      );
    }
    syncCartMutation(user.uid, pending.productId, finalQty);
  }, [authReady, user, isVerified, catalogLoaded, cartSyncedUid, route, productMap, persistCart, syncCartMutation, showToast, markLastAdded]);

  const removeItem = useCallback(
    (id: string) => {
      const product = productMap.get(id);
      setQty(id, 0);
      if (user && isVerified && product) showToast(`${product.name} removed from bag.`);
    },
    [productMap, setQty, showToast, user, isVerified]
  );

  const cartLines = useMemo<CartLine[]>(() => {
    const lines: CartLine[] = [];
    Object.entries(cart).forEach(([id, qty]) => {
      const product = productMap.get(id);
      if (product && qty > 0) lines.push({ product, qty });
    });
    return lines;
  }, [cart, productMap]);

  const cartReady = useMemo(
    () =>
      authReady &&
      (!user || !isVerified || (cartSyncedUid === user.uid && catalogLoaded)),
    [authReady, user, isVerified, cartSyncedUid, catalogLoaded]
  );

  const itemCount = useMemo(
    () => cartLines.reduce((sum, line) => sum + line.qty, 0),
    [cartLines]
  );

  const stockIssues = useMemo(
    () =>
      cartLines
        .filter((line) => !line.product.isAvailable || line.product.stock <= 0 || line.product.stock < line.qty)
        .map((line) =>
          !line.product.isAvailable || line.product.stock <= 0
            ? `${line.product.name} is currently out of stock.`
            : `${line.product.name} only has ${line.product.stock} bag${line.product.stock === 1 ? "" : "s"} left (you have ${line.qty} in bag).`
        ),
    [cartLines]
  );
  const hasStockIssues = stockIssues.length > 0;

  const subtotal = useMemo(
    () => cartLines.reduce((sum, line) => sum + line.product.price * line.qty, 0),
    [cartLines]
  );

  const netWeightGrams = useMemo(
    () =>
      cartLines.reduce((sum, line) => {
        const spec = shippingConfig.productWeights[line.product.id];
        return sum + (spec?.netWeightGrams ?? line.product.weightGrams) * line.qty;
      }, 0),
    [cartLines, shippingConfig.productWeights]
  );

  const grossProductWeightGrams = useMemo(
    () =>
      cartLines.reduce((sum, line) => {
        const spec = shippingConfig.productWeights[line.product.id];
        return sum + (spec?.grossWeightGrams ?? line.product.grossWeightGrams) * line.qty;
      }, 0),
    [cartLines, shippingConfig.productWeights]
  );

  const freeShippingThreshold =
    shippingConfig.freeShippingThreshold ?? FREE_SHIPPING_THRESHOLD;

  const freeShippingLabel = `₹${freeShippingThreshold.toLocaleString("en-IN")}+`;

  const shippingLabel = useMemo(() => {
    if (cartLines.length === 0) return "—";
    return isFreeShipping(subtotal, freeShippingThreshold)
      ? "FREE SHIPPING"
      : "Calculated by PIN & weight";
  }, [cartLines.length, subtotal, freeShippingThreshold]);

  const clearPurchasedItemsForOrder = useCallback(
    (record: OrderRecord, options?: { serverCartCleared?: boolean }) => {
      if (!isConfirmedOrderForCartClear(record)) return;
      const items = Array.isArray(record.items) ? record.items : [];
      if (items.length === 0) return;

      const recWithMeta = record as OrderRecord & { id?: string; userId?: string };
      const orderId = typeof recWithMeta.id === "string" ? recWithMeta.id.trim() : "";
      const activeUid = user?.uid || recWithMeta.userId || "guest";
      const dedupeKey = orderId ? `${activeUid}:${orderId}` : "";

      if (
        orderId &&
        (clearedOrderIdsRef.current.has(dedupeKey) ||
          (user?.uid ? hasOrderBeenClearedForUser(user.uid, orderId) : false))
      ) {
        return;
      }

      const { nextCart, purchasedQtyByProduct } = subtractPurchasedQuantities(
        cartRef.current,
        items
      );
      if (purchasedQtyByProduct.size === 0) return;

      if (orderId) {
        clearedOrderIdsRef.current.add(dedupeKey);
        if (user?.uid) {
          markOrderClearedForUser(user.uid, orderId);
        }
      }

      cartRef.current = nextCart;
      persistCart(nextCart);
      setCart(nextCart);
      setBumpKey((k) => k + 1);

      const clearTs = Date.now();
      const canSyncFirestore = Boolean(
        user?.uid && auth.currentUser && auth.currentUser.uid === user.uid
      );

      if (canSyncFirestore && user?.uid) {
        const uid = user.uid;
        if (options?.serverCartCleared) {
          const pendingMap = readPendingCartOpsMap();
          let modified = false;
          purchasedQtyByProduct.forEach((_qty, pid) => {
            const entry = pendingMap[pid];
            if (entry && entry.uid === uid && entry.ts <= clearTs) {
              delete pendingMap[pid];
              modified = true;
            }
          });
          if (modified) writePendingCartOpsMap(pendingMap);

          void fetchUserCart(uid)
            .then((remoteCart) => {
              if (!auth.currentUser || auth.currentUser.uid !== uid) return;
              const currentPending = readPendingCartOpsMap();
              const reconciled: Record<string, number> = { ...remoteCart };
              Object.entries(currentPending).forEach(([pid, entry]) => {
                if (entry.uid !== uid || entry.ts <= clearTs) return;
                if (entry.qty <= 0) {
                  delete reconciled[pid];
                } else {
                  reconciled[pid] = entry.qty;
                }
              });
              cartRef.current = reconciled;
              persistCart(reconciled);
              setCart(reconciled);
            })
            .catch(() => undefined);
        } else {
          const pendingMap = readPendingCartOpsMap();
          purchasedQtyByProduct.forEach((_qty, pid) => {
            const existing = pendingMap[pid];
            if (!existing || existing.uid !== uid || existing.ts <= clearTs) {
              pendingMap[pid] = {
                uid,
                qty: nextCart[pid] ?? 0,
                ts: clearTs,
              };
            }
          });
          writePendingCartOpsMap(pendingMap);

          void decrementOrClearUserCartFirestore(uid, items)
            .then((ok) => {
              if (!ok || !auth.currentUser || auth.currentUser.uid !== uid) return;
              const currentPending = readPendingCartOpsMap();
              let modified = false;
              purchasedQtyByProduct.forEach((_qty, pid) => {
                const entry = currentPending[pid];
                if (entry && entry.uid === uid && entry.ts === clearTs) {
                  delete currentPending[pid];
                  modified = true;
                }
              });
              if (modified) writePendingCartOpsMap(currentPending);
            })
            .catch(() => undefined);
        }
      } else {
        const pendingMap = readPendingCartOpsMap();
        let modified = false;
        purchasedQtyByProduct.forEach((_qty, pid) => {
          const entry = pendingMap[pid];
          if (entry && (!user?.uid || entry.uid === user.uid) && entry.ts <= clearTs) {
            delete pendingMap[pid];
            modified = true;
          }
        });
        if (modified) writePendingCartOpsMap(pendingMap);
      }
    },
    [persistCart, user?.uid]
  );

  const completeOrder = useCallback(
    (
      record: OrderRecord,
      attemptId?: string,
      options?: { serverCartCleared?: boolean }
    ) => {
      try {
        window.localStorage.setItem(LAST_ORDER_KEY, JSON.stringify(record));
      } catch {
        /* storage unavailable */
      }
      setLastOrder(record);
      clearPurchasedItemsForOrder(record, options);
      void refreshStorefront();
      const params = new URLSearchParams();
      if (attemptId) params.set("attempt", attemptId);
      if ("id" in record && typeof (record as { id?: unknown }).id === "string") {
        params.set("order", (record as { id: string }).id);
      }
      const qs = params.toString();
      navigate(qs ? `/order-confirmation?${qs}` : "/order-confirmation");
    },
    [clearPurchasedItemsForOrder, navigate, refreshStorefront]
  );

  const openDrawer = useCallback(() => {
    if (!authReady) return;
    if (!user) {
      showToast("Please sign in to access your bag.");
      navigate(buildAuthRouteUrl("login", getCurrentFullPath()));
      return;
    }
    setDrawerOpen(true);
  }, [authReady, user, showToast, navigate, getCurrentFullPath]);
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    setLastAddedId(null);
  }, []);

  const value = useMemo<CartContextValue>(
    () => ({
      route,
      search,
      navigate,
      products,
      productMap,
      categories,
      origins,
      siteContent,
      reviews,
      reviewsLoaded,
      reviewsError,
      catalogLoaded,
      catalogError,
      hasFirestoreCatalog,
      refreshStorefront,
      cart,
      cartLines,
      cartReady,
      itemCount,
      subtotal,
      netWeightGrams,
      grossProductWeightGrams,
      freeShippingThreshold,
      freeShippingLabel,
      shippingConfig,
      refreshShippingConfig,
      savedPincode,
      setSavedPincode,
      shippingLabel,
      drawerOpen,
      openDrawer,
      closeDrawer,
      lastAddedId,
      addToCart,
      setQty,
      removeItem,
      toastMessage,
      showToast,
      bumpKey,
      lastOrder,
      clearPurchasedItemsForOrder,
      completeOrder,
      stockIssues,
      hasStockIssues,
    }),
    [
      route,
      search,
      navigate,
      products,
      productMap,
      categories,
      origins,
      siteContent,
      reviews,
      reviewsLoaded,
      reviewsError,
      catalogLoaded,
      catalogError,
      hasFirestoreCatalog,
      refreshStorefront,
      cart,
      cartLines,
      cartReady,
      itemCount,
      subtotal,
      netWeightGrams,
      grossProductWeightGrams,
      freeShippingThreshold,
      freeShippingLabel,
      shippingConfig,
      refreshShippingConfig,
      savedPincode,
      setSavedPincode,
      shippingLabel,
      drawerOpen,
      openDrawer,
      closeDrawer,
      lastAddedId,
      addToCart,
      setQty,
      removeItem,
      toastMessage,
      showToast,
      bumpKey,
      lastOrder,
      clearPurchasedItemsForOrder,
      completeOrder,
      stockIssues,
      hasStockIssues,
    ]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
