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
  DEFAULT_REVIEWS,
  DEFAULT_SITE_CONTENT,
  fetchCategoriesFromFirestore,
  fetchOriginsFromFirestore,
  fetchReviewsFromFirestore,
  fetchSiteContentFromFirestore,
  mergeGuestCartToFirestore,
  subscribeCatalogProducts,
  syncCartItemToFirestore,
  type CatalogProduct,
  type CategoryRecord,
  type OriginRecord,
  type ReviewRecord,
  type SiteContentRecord,
} from "../services/firebaseStore";
import { useAuth } from "./AuthContext";

const CART_KEY = "daymark-cart";
const LAST_ORDER_KEY = "daymark-last-order";
const SAVED_PIN_KEY = "daymark-dest-pincode";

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
  navigate: (to: string) => void;
  products: CatalogProduct[];
  productMap: Map<string, CatalogProduct>;
  categories: CategoryRecord[];
  origins: OriginRecord[];
  siteContent: SiteContentRecord;
  reviews: ReviewRecord[];
  catalogLoaded: boolean;
  catalogError: string | null;
  hasFirestoreCatalog: boolean;
  refreshStorefront: () => Promise<void>;
  cart: Record<string, number>;
  cartLines: CartLine[];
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
  addToCart: (id: string, qty?: number, toastText?: string) => void;
  setQty: (id: string, qty: number) => void;
  removeItem: (id: string) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  bumpKey: number;
  lastOrder: OrderRecord | null;
  completeOrder: (record: OrderRecord) => void;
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

  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [categories, setCategories] = useState<CategoryRecord[]>(DEFAULT_CATEGORIES);
  const [origins, setOrigins] = useState<OriginRecord[]>(DEFAULT_ORIGINS);
  const [siteContent, setSiteContent] = useState<SiteContentRecord>(DEFAULT_SITE_CONTENT);
  const [reviews, setReviews] = useState<ReviewRecord[]>(DEFAULT_REVIEWS);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [hasFirestoreCatalog, setHasFirestoreCatalog] = useState(false);

  const [cart, setCart] = useState<Record<string, number>>(loadLocalCart);
  const [lastOrder, setLastOrder] = useState<OrderRecord | null>(loadLastOrder);
  const [savedPincode, setSavedPincodeState] = useState<string>(loadSavedPincode);
  const [shippingConfig, setShippingConfig] = useState<PublicShippingConfig>(INITIAL_PUBLIC_CONFIG);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [bumpKey, setBumpKey] = useState(0);
  const toastTimer = useRef<number | null>(null);
  const syncedUidRef = useRef<string | null>(null);

  const productMap = useMemo(
    () => new Map<string, CatalogProduct>(products.map((p) => [p.id, p])),
    [products]
  );

  const refreshShippingConfig = useCallback(async () => {
    try {
      const cfg = await fetchPublicShippingConfig();
      setShippingConfig(cfg);
    } catch {
      /* keep defaults when offline */
    }
  }, []);

  const refreshStorefront = useCallback(async () => {
    try {
      const [remoteCats, remoteOrigins, remoteContent, remoteReviews] = await Promise.all([
        fetchCategoriesFromFirestore().catch(() => []),
        fetchOriginsFromFirestore().catch(() => []),
        fetchSiteContentFromFirestore().catch(() => null),
        fetchReviewsFromFirestore().catch(() => []),
      ]);

      if (remoteCats.length > 0) {
        setCategories(remoteCats);
      } else {
        setCategories(DEFAULT_CATEGORIES);
      }
      if (remoteOrigins.length > 0) {
        setOrigins(remoteOrigins);
      } else {
        setOrigins(DEFAULT_ORIGINS);
      }
      if (remoteContent) {
        setSiteContent(remoteContent);
      } else {
        setSiteContent(DEFAULT_SITE_CONTENT);
      }
      if (remoteReviews.length > 0) {
        setReviews(remoteReviews);
      } else {
        setReviews(DEFAULT_REVIEWS);
      }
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
    void refreshStorefront();
    void refreshShippingConfig();
    return () => unsub();
  }, [refreshStorefront, refreshShippingConfig]);

  // Sync guest cart with Firestore user cart when verified customer logs in
  useEffect(() => {
    if (!authReady) return;
    if (!user || !isVerified) {
      syncedUidRef.current = null;
      return;
    }
    if (syncedUidRef.current === user.uid) return;
    syncedUidRef.current = user.uid;

    const guestCart = loadLocalCart();
    void mergeGuestCartToFirestore(user.uid, guestCart)
      .then((merged) => {
        setCart(merged);
        try {
          window.localStorage.setItem(CART_KEY, JSON.stringify(merged));
        } catch {
          /* storage unavailable */
        }
      })
      .catch(() => undefined);
  }, [authReady, user, isVerified]);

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

  const navigate = useCallback((to: string) => {
    const [pathPart, hashPart] = to.split("#");
    const [rawPathname, rawQuery] = (pathPart || "/").split("?");
    const nextRoute = normalizeRoute(rawPathname || "/");
    const nextSearch = rawQuery ? `?${rawQuery}` : "";
    const fullUrl = `${nextRoute}${nextSearch}${hashPart ? `#${hashPart}` : ""}`;

    window.history.pushState({}, "", fullUrl);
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

  const setQty = useCallback(
    (id: string, qty: number) => {
      const product = productMap.get(id);
      if (!product) return;
      const maxAllowed = product.isAvailable ? Math.min(99, Math.max(0, product.stock)) : 0;
      const clampedQty = qty <= 0 ? 0 : Math.min(Math.floor(qty), maxAllowed || 99);

      setCart((prev) => {
        const next = { ...prev };
        if (clampedQty <= 0) {
          delete next[id];
        } else {
          next[id] = clampedQty;
        }
        persistCart(next);
        return next;
      });
      setBumpKey((k) => k + 1);
      if (user && isVerified) {
        void syncCartItemToFirestore(user.uid, id, clampedQty).catch(() => undefined);
      }
    },
    [productMap, persistCart, user, isVerified]
  );

  const addToCart = useCallback(
    (id: string, qty = 1, toastText?: string) => {
      const product = productMap.get(id);
      if (!product) return;
      if (!product.isAvailable || product.stock <= 0) {
        showToast(`${product.name} is currently sold out.`);
        return;
      }

      let finalQty = 1;
      setCart((prev) => {
        const currentQty = prev[id] || 0;
        const maxStock = Math.min(99, product.stock);
        finalQty = Math.min(currentQty + qty, maxStock);
        const next = {
          ...prev,
          [id]: finalQty,
        };
        persistCart(next);
        return next;
      });
      setBumpKey((k) => k + 1);
      showToast(toastText || `${product.name} added to bag.`);
      if (user && isVerified) {
        void syncCartItemToFirestore(user.uid, id, finalQty).catch(() => undefined);
      }
    },
    [productMap, persistCart, showToast, user, isVerified]
  );

  const removeItem = useCallback(
    (id: string) => {
      const product = productMap.get(id);
      setQty(id, 0);
      if (product) showToast(`${product.name} removed from bag.`);
    },
    [productMap, setQty, showToast]
  );

  const cartLines = useMemo<CartLine[]>(() => {
    const lines: CartLine[] = [];
    Object.entries(cart).forEach(([id, qty]) => {
      const product = productMap.get(id);
      if (product && qty > 0) lines.push({ product, qty });
    });
    return lines;
  }, [cart, productMap]);

  const itemCount = useMemo(
    () => cartLines.reduce((sum, line) => sum + line.qty, 0),
    [cartLines]
  );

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

  const value: CartContextValue = {
    route,
    search,
    navigate,
    products,
    productMap,
    categories,
    origins,
    siteContent,
    reviews,
    catalogLoaded,
    catalogError,
    hasFirestoreCatalog,
    refreshStorefront,
    cart,
    cartLines,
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
    openDrawer: () => setDrawerOpen(true),
    closeDrawer: () => setDrawerOpen(false),
    addToCart,
    setQty,
    removeItem,
    toastMessage,
    showToast,
    bumpKey,
    lastOrder,
    completeOrder,
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
