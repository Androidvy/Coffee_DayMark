const loaders = {
  shop: () => import("../pages/ShopPage"),
  product: () => import("../pages/ProductPage"),
  approach: () => import("../pages/ApproachPage"),
  cart: () => import("../pages/CartPage"),
  checkout: () => import("../pages/CheckoutPage"),
  orderConfirmation: () => import("../pages/OrderConfirmationPage"),
  paymentRecovery: () => import("../pages/PaymentRecoveryPage"),
  paymentVerification: () => import("../pages/PaymentVerificationPage"),
  paymentFailed: () => import("../pages/PaymentFailedPage"),
  shipping: () => import("../pages/ShippingPage"),
  admin: () => import("../pages/AdminDashboardPage"),
  adminShipping: () => import("../pages/AdminShippingPage"),
  auth: () => import("../pages/AuthPages"),
  account: () => import("../pages/AccountPage"),
} as const;

export const routeLoaders = loaders;

const prefetched = new Set<string>();

function resolveLoaderKey(path: string): keyof typeof loaders | null {
  const clean = (path.split("?")[0].split("#")[0] || "/").replace(/\/+$/, "") || "/";
  switch (clean) {
    case "/shop":
    case "/shop.html":
      return "shop";
    case "/product":
    case "/product.html":
      return "product";
    case "/approach":
    case "/approach.html":
    case "/pages/roasting":
    case "/pages/sourcing":
      return "approach";
    case "/cart":
    case "/cart.html":
      return "cart";
    case "/checkout":
    case "/checkout.html":
      return "checkout";
    case "/order-confirmation":
    case "/order-confirmation.html":
      return "orderConfirmation";
    case "/payment-recovery":
    case "/payment-recovery.html":
      return "paymentRecovery";
    case "/payment-verification":
    case "/payment-verification.html":
      return "paymentVerification";
    case "/payment-failed":
    case "/payment-failed.html":
      return "paymentFailed";
    case "/pages/shipping":
    case "/pages/shipping.html":
      return "shipping";
    case "/admin":
      return "admin";
    case "/admin/shipping":
    case "/admin/shipping.html":
      return "adminShipping";
    case "/login":
    case "/signup":
    case "/forgot-password":
    case "/reset-password":
    case "/auth/action":
      return "auth";
    case "/account":
      return "account";
    default:
      return null;
  }
}

export function prefetchRoute(path: string): void {
  const key = resolveLoaderKey(path);
  if (!key || prefetched.has(key)) return;
  prefetched.add(key);
  void loaders[key]().catch(() => {
    prefetched.delete(key);
  });
}

export function scheduleIdlePrefetch(): () => void {
  const topRoutes = ["/shop", "/product", "/approach", "/pages/shipping"];
  const run = () => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData || conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g") {
      return;
    }
    topRoutes.forEach((route, idx) => {
      window.setTimeout(() => prefetchRoute(route), idx * 180);
    });
  };

  const w = typeof window !== "undefined" ? (window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  }) : undefined;

  if (w?.requestIdleCallback && w.cancelIdleCallback) {
    const cancel = w.cancelIdleCallback.bind(w);
    const id = w.requestIdleCallback(run, { timeout: 2200 });
    return () => cancel(id);
  }

  const timer = globalThis.setTimeout(run, 900);
  return () => globalThis.clearTimeout(timer);
}
