import { lazy, ComponentType, ReactNode, Suspense, useEffect, useState } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { CartProvider, useCart } from "./context/CartContext";
import { buildAuthRouteUrl } from "./utils/authRedirect";
import { buildInvalidSessionLoginUrl } from "./utils/authSession";
import { Header } from "./components/Header";
import { Footer } from "./components/Footer";
import { CartDrawer } from "./components/CartDrawer";
import { PaymentRecoveryModal } from "./components/PaymentRecoveryModal";
import { RouteSkeleton } from "./components/RouteSkeleton";
import { HomePage } from "./pages/HomePage";
import { testConnection } from "./lib/firebase";
import { routeLoaders, scheduleIdlePrefetch } from "./utils/routePrefetch";
import {
  attemptChunkReloadOnce,
  clearChunkReloadFlag,
  isDynamicImportError,
} from "./utils/chunkRecovery";

function lazyRoute<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(() =>
    factory().catch((error) => {
      if (isDynamicImportError(error) && attemptChunkReloadOnce()) {
        // Keep Suspense visible while the browser reloads into the newest deployment
        return new Promise<{ default: T }>(() => {});
      }
      throw error;
    })
  );
}

const ShopPage = lazyRoute(() => routeLoaders.shop().then((m) => ({ default: m.ShopPage })));
const ProductPage = lazyRoute(() => routeLoaders.product().then((m) => ({ default: m.ProductPage })));
const ApproachPage = lazyRoute(() => routeLoaders.approach().then((m) => ({ default: m.ApproachPage })));
const CartPage = lazyRoute(() => routeLoaders.cart().then((m) => ({ default: m.CartPage })));
const CheckoutPage = lazyRoute(() => routeLoaders.checkout().then((m) => ({ default: m.CheckoutPage })));
const OrderConfirmationPage = lazyRoute(() =>
  routeLoaders.orderConfirmation().then((m) => ({ default: m.OrderConfirmationPage }))
);
const PaymentRecoveryPage = lazyRoute(() =>
  routeLoaders.paymentRecovery().then((m) => ({ default: m.PaymentRecoveryPage }))
);
const PaymentVerificationPage = lazyRoute(() =>
  routeLoaders.paymentVerification().then((m) => ({ default: m.PaymentVerificationPage }))
);
const PaymentFailedPage = lazyRoute(() =>
  routeLoaders.paymentFailed().then((m) => ({ default: m.PaymentFailedPage }))
);
const ShippingPage = lazyRoute(() => routeLoaders.shipping().then((m) => ({ default: m.ShippingPage })));
const AdminDashboardPage = lazyRoute(() =>
  routeLoaders.admin().then((m) => ({ default: m.AdminDashboardPage }))
);
const AdminShippingPage = lazyRoute(() =>
  routeLoaders.adminShipping().then((m) => ({ default: m.AdminShippingPage }))
);
const LoginPage = lazyRoute(() => routeLoaders.auth().then((m) => ({ default: m.LoginPage })));
const SignupPage = lazyRoute(() => routeLoaders.auth().then((m) => ({ default: m.SignupPage })));
const ForgotPasswordPage = lazyRoute(() =>
  routeLoaders.auth().then((m) => ({ default: m.ForgotPasswordPage }))
);
const ResetPasswordPage = lazyRoute(() =>
  routeLoaders.auth().then((m) => ({ default: m.ResetPasswordPage }))
);
const AuthActionPage = lazyRoute(() =>
  routeLoaders.auth().then((m) => ({ default: m.AuthActionPage }))
);
const AccountPage = lazyRoute(() => routeLoaders.account().then((m) => ({ default: m.AccountPage })));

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
    return <RouteSkeleton route={route} />;
  }

  if (blockUntilVerified && verifiedRouteKey !== routeKey) {
    return <RouteSkeleton route={route} />;
  }

  return <>{children}</>;
}

function DaymarkShell() {
  const { route, search, navigate, freeShippingLabel, productMap, toastMessage } = useCart();

  useEffect(() => {
    void testConnection();
    const timer = window.setTimeout(clearChunkReloadFlag, 3000);
    const cancelPrefetch = scheduleIdlePrefetch();
    return () => {
      window.clearTimeout(timer);
      cancelPrefetch();
    };
  }, []);

  // Ensure Firebase email action links work even if they land on `/` or another route (e.g. from Gmail mobile app)
  useEffect(() => {
    if (!search) return;
    const params = new URLSearchParams(search);
    const mode = params.get("mode") || "";
    const oobCode = params.get("oobCode") || "";
    if (!mode || !oobCode) return;

    if (mode === "resetPassword" && route !== "/reset-password" && route !== "/auth/action") {
      navigate(`/reset-password${search}`, { replace: true });
      return;
    }
    if (
      (mode === "verifyEmail" || mode === "verifyAndChangeEmail" || mode === "recoverEmail") &&
      route !== "/auth/action"
    ) {
      navigate(`/auth/action${search}`, { replace: true });
    }
  }, [route, search, navigate]);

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
      case "/payment-recovery":
        document.title = "Confirming Your Order | DAYMARK";
        break;
      case "/payment-verification":
        document.title = "Verifying Your Payment | DAYMARK";
        break;
      case "/payment-failed":
        document.title = "Payment Failed | DAYMARK";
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
      {showStoreChrome && <Header />}
      <Suspense fallback={<RouteSkeleton route={route} />}>
        <div key={route} className="dm-route-stage">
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
          {route === "/payment-recovery" && (
            <RequireAuth blockUntilVerified>
              <PaymentRecoveryPage />
            </RequireAuth>
          )}
          {route === "/payment-verification" && (
            <RequireAuth blockUntilVerified>
              <PaymentVerificationPage />
            </RequireAuth>
          )}
          {route === "/payment-failed" && (
            <RequireAuth blockUntilVerified>
              <PaymentFailedPage />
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
        </div>
      </Suspense>
      {showStoreChrome && <Footer />}
      {showStoreChrome && <CartDrawer />}
      <PaymentRecoveryModal />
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
