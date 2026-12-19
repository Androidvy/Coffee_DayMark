import { lazy, ReactNode, Suspense, useEffect, useState } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { CartProvider, useCart } from "./context/CartContext";
import { buildAuthRouteUrl } from "./utils/authRedirect";
import { buildInvalidSessionLoginUrl } from "./utils/authSession";
import { Header } from "./components/Header";
import { Footer } from "./components/Footer";
import { CartDrawer } from "./components/CartDrawer";
import { SplashScreen } from "./components/SplashScreen";
import { HomePage } from "./pages/HomePage";

const ShopPage = lazy(() => import("./pages/ShopPage").then((m) => ({ default: m.ShopPage })));
const ProductPage = lazy(() =>
  import("./pages/ProductPage").then((m) => ({ default: m.ProductPage }))
);
const ApproachPage = lazy(() =>
  import("./pages/ApproachPage").then((m) => ({ default: m.ApproachPage }))
);
const CartPage = lazy(() => import("./pages/CartPage").then((m) => ({ default: m.CartPage })));
const CheckoutPage = lazy(() =>
  import("./pages/CheckoutPage").then((m) => ({ default: m.CheckoutPage }))
);
const OrderConfirmationPage = lazy(() =>
  import("./pages/OrderConfirmationPage").then((m) => ({ default: m.OrderConfirmationPage }))
);
const ShippingPage = lazy(() =>
  import("./pages/ShippingPage").then((m) => ({ default: m.ShippingPage }))
);
const AdminDashboardPage = lazy(() =>
  import("./pages/AdminDashboardPage").then((m) => ({ default: m.AdminDashboardPage }))
);
const AdminShippingPage = lazy(() =>
  import("./pages/AdminShippingPage").then((m) => ({ default: m.AdminShippingPage }))
);
const LoginPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.LoginPage }))
);
const SignupPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.SignupPage }))
);
const ForgotPasswordPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.ForgotPasswordPage }))
);
const ResetPasswordPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.ResetPasswordPage }))
);
const AuthActionPage = lazy(() =>
  import("./pages/AuthPages").then((m) => ({ default: m.AuthActionPage }))
);
const AccountPage = lazy(() =>
  import("./pages/AccountPage").then((m) => ({ default: m.AccountPage }))
);

const SPLASH_SESSION_KEY = "daymark-splash-seen";

function RouteFallback() {
  return (
    <main className="route-fallback" aria-busy="true" aria-label="Loading page">
      <div className="dm-container">
        <div className="route-fallback-bar" />
      </div>
    </main>
  );
}

function RequireAuth({
  children,
  blockUntilVerified = false,
}: {
  children: ReactNode;
  blockUntilVerified?: boolean;
}) {
  const { user, authReady, verifyActiveAuthSession } = useAuth();
  const { route, search, navigate, showToast } = useCart();
  const [verifiedRouteKey, setVerifiedRouteKey] = useState<string | null>(null);
  const routeKey = `${route}${search}`;

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      navigate(buildAuthRouteUrl("login", routeKey), { replace: true });
      return;
    }

    let cancelled = false;
    void verifyActiveAuthSession({ requireVerified: false }).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        showToast(res.message);
        navigate(buildInvalidSessionLoginUrl(routeKey, res.code), { replace: true });
        return;
      }
      setVerifiedRouteKey(routeKey);
    });

    return () => {
      cancelled = true;
    };
  }, [authReady, user, routeKey, navigate, verifyActiveAuthSession, showToast]);

  if (!authReady || !user) {
    return <RouteFallback />;
  }

  if (blockUntilVerified && verifiedRouteKey !== routeKey) {
    return <RouteFallback />;
  }

  return <>{children}</>;
}

function DaymarkShell() {
  const { route, search, navigate, freeShippingLabel, productMap, toastMessage } = useCart();
  const [showSplash, setShowSplash] = useState(() => {
    if (route !== "/") return false;
    try {
      return window.sessionStorage.getItem(SPLASH_SESSION_KEY) !== "1";
    } catch {
      return true;
    }
  });

  useEffect(() => {
    switch (route) {
      case "/shop":
        document.title = "Shop All Coffee | DAYMARK";
        break;
      case "/product": {
        const id = new URLSearchParams(search).get("id") || "";
        const product = productMap.get(id);
        document.title = product ? `${product.name} | DAYMARK` : "Product not found | DAYMARK";
        break;
      }
      case "/approach":
        document.title = "Our Approach | DAYMARK";
        break;
      case "/cart":
        document.title = "Shopping Bag | DAYMARK";
        break;
      case "/checkout":
        document.title = "Checkout | DAYMARK";
        break;
      case "/order-confirmation":
        document.title = "Order Confirmation | DAYMARK";
        break;
      case "/pages/shipping":
        document.title = `Free Shipping ${freeShippingLabel} | DAYMARK`;
        break;
      case "/login":
        document.title = "Sign In | DAYMARK";
        break;
      case "/signup":
        document.title = "Create Account | DAYMARK";
        break;
      case "/forgot-password":
        document.title = "Forgot Password | DAYMARK";
        break;
      case "/reset-password":
        document.title = "Reset Password | DAYMARK";
        break;
      case "/auth/action":
        document.title = "Account Verification | DAYMARK";
        break;
      case "/account":
        document.title = "My Account | DAYMARK";
        break;
      case "/admin":
        document.title = "Admin Dashboard | DAYMARK";
        break;
      case "/admin/shipping":
        document.title = "Shipping Admin | DAYMARK";
        break;
      default:
        document.title = "DAYMARK | Specialty Coffee for Better Mornings";
        break;
    }
  }, [route, search, productMap, freeShippingLabel]);

  const handleSplashComplete = () => {
    try {
      window.sessionStorage.setItem(SPLASH_SESSION_KEY, "1");
    } catch {
      /* storage unavailable */
    }
    setShowSplash(false);
    if (route !== "/") {
      navigate("/");
    }
  };

  const isStandaloneAuthRoute =
    route === "/login" ||
    route === "/signup" ||
    route === "/forgot-password" ||
    route === "/reset-password" ||
    route === "/auth/action";
  const isAdminRoute = route === "/admin" || route === "/admin/shipping";
  const showStoreChrome = !isStandaloneAuthRoute && !isAdminRoute;

  return (
    <>
      {showSplash && <SplashScreen onComplete={handleSplashComplete} />}
      {showStoreChrome && <Header />}
      <Suspense fallback={<RouteFallback />}>
        {route === "/" && <HomePage />}
        {route === "/shop" && <ShopPage />}
        {route === "/product" && <ProductPage />}
        {route === "/approach" && <ApproachPage />}
        {route === "/cart" && (
          <RequireAuth>
            <CartPage />
          </RequireAuth>
        )}
        {route === "/checkout" && (
          <RequireAuth blockUntilVerified>
            <CheckoutPage />
          </RequireAuth>
        )}
        {route === "/order-confirmation" && (
          <RequireAuth blockUntilVerified>
            <OrderConfirmationPage />
          </RequireAuth>
        )}
        {route === "/pages/shipping" && <ShippingPage />}
        {route === "/login" && <LoginPage />}
        {route === "/signup" && <SignupPage />}
        {route === "/forgot-password" && <ForgotPasswordPage />}
        {route === "/reset-password" && <ResetPasswordPage />}
        {route === "/auth/action" && <AuthActionPage />}
        {route === "/account" && (
          <RequireAuth>
            <AccountPage />
          </RequireAuth>
        )}
        {route === "/admin" && <AdminDashboardPage />}
        {route === "/admin/shipping" && <AdminShippingPage />}
      </Suspense>
      {showStoreChrome && <Footer />}
      {showStoreChrome && <CartDrawer />}
      {toastMessage && (
        <div className="dm-toast-wrap" role="status" aria-live="polite" aria-atomic="true">
          <div className="dm-toast">{toastMessage}</div>
        </div>
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <CartProvider>
          <DaymarkShell />
        </CartProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
