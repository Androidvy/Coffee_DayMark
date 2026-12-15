import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { isFreeShipping, PRODUCT_MAP, Product } from "../data/products";

const CART_KEY = "daymark-cart";
const LAST_ORDER_KEY = "daymark-last-order";

export type RoutePath =
  | "/"
  | "/shop"
  | "/product"
  | "/approach"
  | "/cart"
  | "/checkout"
  | "/order-confirmation"
  | "/pages/shipping";

export interface CartLine {
  product: Product;
  qty: number;
}

export interface OrderAddress {
  firstName: string;
  lastName: string;
  address: string;
  apartment?: string;
  city: string;
  state: string;
  postal: string;
}

export interface OrderRecord {
  orderNumber: string;
  email: string;
  phone?: string;
  address: OrderAddress;
  items: { id: string; qty: number }[];
  createdAt: string;
}

interface CartContextValue {
  route: RoutePath;
  search: string;
  navigate: (to: string) => void;
  cart: Record<string, number>;
  cartLines: CartLine[];
  itemCount: number;
  subtotal: number;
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
  placeDemoOrder: (details: Omit<OrderRecord, "orderNumber" | "items" | "createdAt">) => void;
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
    default:
      return "/";
  }
}

function loadCart(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(CART_KEY);
    const data = raw ? JSON.parse(raw) : {};
    const clean: Record<string, number> = {};
    if (data && typeof data === "object") {
      Object.entries(data).forEach(([id, qty]) => {
        const n = Math.floor(Number(qty));
        if (PRODUCT_MAP.has(id) && n > 0) {
          clean[id] = Math.min(n, 99);
        }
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

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<RoutePath>(() => normalizeRoute(window.location.pathname));
  const [search, setSearch] = useState<string>(() => window.location.search);
  const [cart, setCart] = useState<Record<string, number>>(loadCart);
  const [lastOrder, setLastOrder] = useState<OrderRecord | null>(loadLastOrder);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [bumpKey, setBumpKey] = useState(0);
  const toastTimer = useRef<number | null>(null);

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
      if (e.key === CART_KEY) setCart(loadCart());
      if (e.key === LAST_ORDER_KEY) setLastOrder(loadLastOrder());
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
      if (!PRODUCT_MAP.has(id)) return;
      setCart((prev) => {
        const next = { ...prev };
        if (qty <= 0) {
          delete next[id];
        } else {
          next[id] = Math.min(Math.floor(qty), 99);
        }
        persistCart(next);
        return next;
      });
      setBumpKey((k) => k + 1);
    },
    [persistCart]
  );

  const addToCart = useCallback(
    (id: string, qty = 1, toastText?: string) => {
      const product = PRODUCT_MAP.get(id);
      if (!product) return;
      setCart((prev) => {
        const next = {
          ...prev,
          [id]: Math.min((prev[id] || 0) + qty, 99),
        };
        persistCart(next);
        return next;
      });
      setBumpKey((k) => k + 1);
      showToast(toastText || `${product.name} added to bag.`);
    },
    [persistCart, showToast]
  );

  const removeItem = useCallback(
    (id: string) => {
      const product = PRODUCT_MAP.get(id);
      setQty(id, 0);
      if (product) showToast(`${product.name} removed from bag.`);
    },
    [setQty, showToast]
  );

  const cartLines = useMemo<CartLine[]>(() => {
    const lines: CartLine[] = [];
    Object.entries(cart).forEach(([id, qty]) => {
      const product = PRODUCT_MAP.get(id);
      if (product && qty > 0) lines.push({ product, qty });
    });
    return lines;
  }, [cart]);

  const itemCount = useMemo(
    () => cartLines.reduce((sum, line) => sum + line.qty, 0),
    [cartLines]
  );

  const subtotal = useMemo(
    () => cartLines.reduce((sum, line) => sum + line.product.price * line.qty, 0),
    [cartLines]
  );

  const shippingLabel = useMemo(() => {
    if (cartLines.length === 0) return "—";
    return isFreeShipping(subtotal) ? "Free" : "Calculated at checkout";
  }, [cartLines.length, subtotal]);

  const placeDemoOrder = useCallback(
    (details: Omit<OrderRecord, "orderNumber" | "items" | "createdAt">) => {
      const orderNum = `#DM-${Math.floor(1000 + Math.random() * 9000)}`;
      const record: OrderRecord = {
        ...details,
        orderNumber: orderNum,
        items: cartLines.map((l) => ({ id: l.product.id, qty: l.qty })),
        createdAt: new Date().toISOString(),
      };
      try {
        window.localStorage.setItem(LAST_ORDER_KEY, JSON.stringify(record));
        window.localStorage.setItem(CART_KEY, JSON.stringify({}));
      } catch {
        /* storage unavailable */
      }
      setLastOrder(record);
      setCart({});
      setBumpKey((k) => k + 1);
      navigate("/order-confirmation");
    },
    [cartLines, navigate]
  );

  const value: CartContextValue = {
    route,
    search,
    navigate,
    cart,
    cartLines,
    itemCount,
    subtotal,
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
    placeDemoOrder,
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
