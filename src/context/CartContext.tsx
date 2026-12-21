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
  fetchCategoriesFromFirestore,
  fetchOriginsFromFirestore,
  fetchSiteContentFromFirestore,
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
import {
  buildAuthRouteUrl,
  consumePendingAuthAction,
  savePendingAuthAction,
} from "../utils/authRedirect";

const CART_KEY = "daymark-cart";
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
  completeOrder: (record: OrderRecord) => void;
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
    if (syncedUidRef.current === user.uid) return;
    syncedUidRef.current = user.uid;

    const guestCart = loadLocalCart();
    void mergeGuestCartToFirestore(user.uid, guestCart, productMapRef.current)
      .then(({ merged, adjustments }) => {
        cartRef.current = merged;
        setCart(merged);
        try {
          window.localStorage.setItem(CART_KEY, JSON.stringify(merged));
        } catch {
          /* storage unavailable */
        }
        if (adjustments.length > 0) {
          showToast(adjustments[0]);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        setCartSyncedUid(user.uid);
      });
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

  const persistCart = useCallback((next: Record<string, number>) => {
    try {
      window.localStorage.setItem(CART_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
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
        void syncCartItemToFirestore(user.uid, id, qty).catch(() => undefined);
      });
    }
  }, [catalogLoaded, products, productMap, user, isVerified, cartSyncedUid, persistCart, showToast]);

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
      if (e.key === CART_KEY) setCart(loadLocalCart());
      if (e.key === LAST_ORDER_KEY) setLastOrder(loadLastOrder());
      if (e.key === SAVED_PIN_KEY) setSavedPincodeState(loadSavedPincode());
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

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
      void syncCartItemToFirestore(user.uid, id, clampedQty).catch(() => undefined);
    },
    [authReady, user, isVerified, productMap, persistCart, showToast, navigate, getCurrentFullPath]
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
      void syncCartItemToFirestore(user.uid, id, finalQty).catch(() => undefined);
      return true;
    },
    [authReady, user, isVerified, productMap, persistCart, showToast, navigate, getCurrentFullPath, markLastAdded]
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
    void syncCartItemToFirestore(user.uid, pending.productId, finalQty).catch(() => undefined);
  }, [authReady, user, isVerified, catalogLoaded, cartSyncedUid, route, productMap, persistCart, showToast, markLastAdded]);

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

  const completeOrder = useCallback(
    (record: OrderRecord) => {
      try {
        window.localStorage.setItem(LAST_ORDER_KEY, JSON.stringify(record));
        window.localStorage.setItem(CART_KEY, JSON.stringify({}));
      } catch {
        /* storage unavailable */
      }
      setLastOrder(record);
      setCart({});
      setBumpKey((k) => k + 1);
      void refreshStorefront();
      navigate("/order-confirmation");
    },
    [navigate, refreshStorefront]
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
