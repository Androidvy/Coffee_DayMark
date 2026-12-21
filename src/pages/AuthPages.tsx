import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import {
  buildAuthRouteUrl,
  isAdminRoutePath,
  peekPendingAuthAction,
  sanitizeRedirectPath,
} from "../utils/authRedirect";
import { getLoginNoticeFromReason } from "../utils/authSession";
import {
  clearActivePendingResetSession,
  extractResetSyncParams,
  readActivePendingResetSession,
  subscribeToPasswordResetSession,
  updatePasswordResetSessionStatus,
  type ActivePendingResetSession,
  type CreatedResetSession,
} from "../services/passwordResetSync";

export function GoogleGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.72-2.45 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.05 21.18 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.02A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.39.38-2.02V6.84H1.03A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.03 5.16l4-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.82 1.03 6.84l4 3.14C6.01 6.94 8.76 4.75 12 4.75Z"
      />
    </svg>
  );
}

interface AuthFrameProps {
  id: string;
  topActionLabel: string;
  topActionHref: string;
  showBackArrow?: boolean;
  eyebrow: string;
  headline: string;
  description: string;
  accentFooterLeftLabel: string;
  accentFooterLeftValue?: string;
  accentFooterRight?: ReactNode;
  footerMode?: "links" | "compact";
  children: ReactNode;
}

export function AuthSplitFrame({
  id,
  topActionLabel,
  topActionHref,
  showBackArrow = true,
  eyebrow,
  headline,
  description,
  accentFooterLeftLabel,
  accentFooterLeftValue,
  accentFooterRight,
  footerMode = "links",
  children,
}: AuthFrameProps) {
  const { navigate } = useCart();

  return (
    <div className="auth-page" id={id}>
      <header className="auth-topbar">
        <div className="dm-container auth-topbar-inner">
          <a
            href="/"
            className="auth-wordmark"
            onClick={(e) => {
              e.preventDefault();
              navigate("/");
            }}
          >
            DAYMARK
          </a>

          <a
            href={topActionHref}
            className="auth-top-link"
            onClick={(e) => {
              e.preventDefault();
              navigate(topActionHref);
            }}
          >
            {showBackArrow && <ArrowLeft size={15} aria-hidden="true" />}
            <span>{topActionLabel}</span>
          </a>
        </div>
      </header>

      <main className="auth-main">
        <div className="dm-container">
          <div className="auth-split">
            <section className="auth-accent-card fade-up" aria-label={eyebrow}>
              <div>
                <p className="auth-accent-eyebrow">{eyebrow}</p>
                <h1 className="auth-accent-title">{headline}</h1>
                <p className="auth-accent-copy">{description}</p>
              </div>

              <div className="auth-accent-foot">
                <div>
                  <span className="auth-accent-foot-label">{accentFooterLeftLabel}</span>
                  {accentFooterLeftValue && (
                    <span className="auth-accent-foot-value">{accentFooterLeftValue}</span>
                  )}
                </div>
                {accentFooterRight && <div className="auth-accent-foot-right">{accentFooterRight}</div>}
              </div>
            </section>

            <section className="auth-form-card fade-up delay-1">{children}</section>
          </div>
        </div>
      </main>

      <footer className="auth-footer">
        <div className="dm-container auth-footer-inner">
          {footerMode === "compact" ? (
            <>
              <div className="auth-footer-brand">
                <strong>DAYMARK</strong>
                <span>Specialty coffee, roasted to order.</span>
              </div>
              <p className="auth-footer-copy mb-0">&copy; 2026 DAYMARK Coffee Roasters.</p>
            </>
          ) : (
            <>
              <div className="auth-footer-brand">
                <strong>DAYMARK</strong>
                <span>&copy; 2026 DAYMARK Coffee Roasters</span>
              </div>
              <nav className="auth-footer-links" aria-label="Store links">
                <a
                  href="/approach"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/approach");
                  }}
                >
                  Our approach
                </a>
                <a
                  href="/pages/shipping"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/pages/shipping");
                  }}
                >
                  Shipping
                </a>
                <a
                  href="/shop"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/shop");
                  }}
                >
                  Shop
                </a>
              </nav>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}

export function LoginPage() {
  const { search, navigate, showToast } = useCart();
  const {
    user,
    authReady,
    isVerified,
    isAdmin,
    loginWithEmail,
    loginWithGoogle,
    forceInvalidateSession,
  } = useAuth();
  useRevealObserver("login");

  const queryParams = new URLSearchParams(search);
  const safeRedirect = sanitizeRedirectPath(queryParams.get("redirect"));
  const emailJustVerified = queryParams.get("verified") === "1";
  const passwordJustReset = queryParams.get("reset") === "1";
  const fromAppReset = queryParams.get("from") === "app";
  const prefillResetEmail = queryParams.get("email") || "";
  const sessionReason = queryParams.get("reason");
  const sessionNotice = getLoginNoticeFromReason(sessionReason);
  const pendingAction = peekPendingAuthAction();
  const hasPendingAction = Boolean(pendingAction);

  const [email, setEmail] = useState(() =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(prefillResetEmail.trim()) ? prefillResetEmail.trim() : ""
  );
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showResetSuccessHero, setShowResetSuccessHero] = useState(
    () => passwordJustReset && !fromAppReset
  );
  const [resetBannerVisible, setResetBannerVisible] = useState(passwordJustReset);
  const awaitingFreshSignInRef = useRef(passwordJustReset);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const mobileSyncNotifiedRef = useRef(false);
  const resetSyncParamsRef = useRef(extractResetSyncParams(search));

  const signupHref = buildAuthRouteUrl("signup", safeRedirect || undefined);
  const createAccountHref = (() => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      return signupHref;
    }
    const separator = signupHref.includes("?") ? "&" : "?";
    return `${signupHref}${separator}email=${encodeURIComponent(trimmedEmail)}`;
  })();
  const forgotPasswordHref = (() => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      return "/forgot-password";
    }
    return `/forgot-password?email=${encodeURIComponent(trimmedEmail)}`;
  })();
  const showCreateAccountCta =
    errorCode === "auth/user-not-found" ||
    errorCode === "auth/invalid-credential" ||
    (!error && sessionReason === "deleted");

  useEffect(() => {
    if (prefillResetEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(prefillResetEmail.trim())) {
      setEmail((prev) => prev || prefillResetEmail.trim());
    }
  }, [prefillResetEmail]);

  // Capture any one-time cross-device sync params on mobile redirect, notify the
  // waiting desktop browser via Firestore, and scrub the secret token from the URL bar.
  useEffect(() => {
    if (!passwordJustReset || fromAppReset) return;
    const syncParams = resetSyncParamsRef.current || extractResetSyncParams(search);
    if (!syncParams) return;
    resetSyncParamsRef.current = syncParams;

    if (!mobileSyncNotifiedRef.current) {
      mobileSyncNotifiedRef.current = true;
      void updatePasswordResetSessionStatus({
        sessionId: syncParams.sessionId,
        syncKey: syncParams.syncKey,
        status: "completed",
        source: "hosted_redirect",
        email: prefillResetEmail || undefined,
      });
    }

    try {
      const cleanedParams = new URLSearchParams(window.location.search);
      if (cleanedParams.has("resetSession") || cleanedParams.has("resetToken")) {
        cleanedParams.delete("resetSession");
        cleanedParams.delete("resetToken");
        const nextQuery = cleanedParams.toString();
        const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
        window.history.replaceState({}, "", nextUrl);
      }
    } catch {
      /* history API unavailable */
    }
  }, [passwordJustReset, fromAppReset, search, prefillResetEmail]);

  // If this desktop tab already initiated a reset and navigated back to /login,
  // keep listening via Firestore so mobile completion still triggers the success animation here.
  useEffect(() => {
    if (passwordJustReset) {
      clearActivePendingResetSession();
      return;
    }
    const pending = readActivePendingResetSession();
    if (!pending) return;

    let heroTimer: number | undefined;
    let focusTimer: number | undefined;
    const unsubscribe = subscribeToPasswordResetSession(pending.sessionId, {
      onUpdate: (snapshot) => {
        if (snapshot.status === "completed") {
          clearActivePendingResetSession();
          awaitingFreshSignInRef.current = true;
          setEmail(pending.email);
          setResetBannerVisible(true);
          setShowResetSuccessHero(true);
          void forceInvalidateSession().catch(() => undefined);
          showToast("Your password has been successfully reset!");
          heroTimer = window.setTimeout(() => {
            setShowResetSuccessHero(false);
            focusTimer = window.setTimeout(() => passwordInputRef.current?.focus(), 60);
          }, 2600);
        } else if (snapshot.status === "expired" || snapshot.status === "invalid") {
          clearActivePendingResetSession();
        }
      },
    });
    return () => {
      if (heroTimer !== undefined) window.clearTimeout(heroTimer);
      if (focusTimer !== undefined) window.clearTimeout(focusTimer);
      unsubscribe();
    };
  }, [passwordJustReset, forceInvalidateSession, showToast]);

  // When redirected directly from Firebase's hosted password reset page (e.g. via Gmail mobile app)
  // or auto-synced from mobile, clear any stale session so Login stays visible and show the
  // animated green checkmark for 2.6s.
  useEffect(() => {
    if (!passwordJustReset) return;
    awaitingFreshSignInRef.current = true;
    setResetBannerVisible(true);

    if (!fromAppReset) {
      setShowResetSuccessHero(true);
      void forceInvalidateSession().catch(() => undefined);
      const timer = window.setTimeout(() => {
        setShowResetSuccessHero(false);
        window.setTimeout(() => passwordInputRef.current?.focus(), 60);
      }, 2600);
      return () => window.clearTimeout(timer);
    }

    const focusTimer = window.setTimeout(() => passwordInputRef.current?.focus(), 80);
    return () => window.clearTimeout(focusTimer);
  }, [passwordJustReset, fromAppReset, forceInvalidateSession]);

  const backHref = safeRedirect && !isAdminRoutePath(safeRedirect) && safeRedirect !== "/account" ? safeRedirect : "/shop";

  useEffect(() => {
    if (!authReady || !user) return;
    if (showResetSuccessHero || awaitingFreshSignInRef.current) return;
    if (safeRedirect) {
      if (isAdminRoutePath(safeRedirect)) {
        navigate(isAdmin ? safeRedirect : "/account", { replace: true });
        return;
      }
      if (!isVerified && (hasPendingAction || safeRedirect === "/checkout" || safeRedirect === "/cart")) {
        navigate("/account", { replace: true });
        return;
      }
      navigate(safeRedirect, { replace: true });
      return;
    }
    navigate(emailJustVerified ? "/account?verified=1" : "/account", { replace: true });
  }, [
    authReady,
    user,
    isVerified,
    isAdmin,
    safeRedirect,
    hasPendingAction,
    emailJustVerified,
    showResetSuccessHero,
    navigate,
  ]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError("Enter both your email address and password.");
      setErrorCode(null);
      return;
    }
    setError(null);
    setErrorCode(null);
    setLoading(true);
    try {
      awaitingFreshSignInRef.current = false;
      await loginWithEmail(email, password);
      showToast("Signed in to DAYMARK.");
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      setErrorCode(typeof code === "string" ? code : null);
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setErrorCode(null);
    setLoading(true);
    try {
      awaitingFreshSignInRef.current = false;
      await loginWithGoogle();
      showToast("Signed in with Google.");
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      setErrorCode(typeof code === "string" ? code : null);
      setError(err instanceof Error ? err.message : "Google sign-in failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthSplitFrame
      id="loginPage"
      topActionLabel={backHref === "/shop" ? "Back to shop" : "Back"}
      topActionHref={backHref}
      eyebrow="01 / Account Access"
      headline="Welcome back."
      description="Sign in to manage your morning ritual, track orders, and update your coffee schedule."
      accentFooterLeftLabel="Small-Batch Roastery"
      accentFooterLeftValue="Freshly roasted every Monday–Thursday"
      accentFooterRight={
        <span className="auth-cup-badge" aria-hidden="true">
          <Coffee size={18} strokeWidth={1.9} />
        </span>
      }
      footerMode="links"
    >
      {showResetSuccessHero ? (
        <div className="pw-success-hero" role="status" aria-live="polite">
          <div className="pw-success-ring" aria-hidden="true">
            <svg viewBox="0 0 64 64" className="pw-success-svg">
              <circle cx="32" cy="32" r="28" className="pw-success-circle" />
              <path d="M20 33.5L28 41.5L45 24" className="pw-success-check" />
            </svg>
          </div>
          <h2 className="auth-card-title text-center">Password reset complete</h2>
          <p className="pw-success-headline">
            Your password has been successfully reset!
          </p>
          <p className="pw-success-sub">
            {email ? (
              <>
                Sign in to <strong>{email}</strong> with your new password in just a moment.
              </>
            ) : (
              "You can now sign in with your new password."
            )}
          </p>
          <div className="pw-redirect-track" aria-hidden="true">
            <div className="pw-redirect-fill" style={{ animationDuration: "2.6s" }} />
          </div>
          <button
            type="button"
            className="auth-submit-btn mt-3"
            onClick={() => {
              setShowResetSuccessHero(false);
              window.setTimeout(() => passwordInputRef.current?.focus(), 60);
            }}
          >
            <span>Sign in now</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <>
          <h2 className="auth-card-title">Sign in</h2>
          <p className="auth-card-sub">
            {pendingAction?.productName
              ? `Sign in to add ${pendingAction.productName} to your bag and continue.`
              : "Enter your details below to access your account."}
          </p>

          {resetBannerVisible && !error && !sessionNotice && (
            <div className="ck-alert is-success mb-4 items-start" role="status">
              <CheckCircle2 size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Your password has been successfully reset! Sign in below with your new password.
              </span>
            </div>
          )}

          {emailJustVerified && !resetBannerVisible && !error && !sessionNotice && (
            <div className="ck-alert is-success mb-4 items-start" role="status">
              <CheckCircle2 size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Your email address has been verified. Welcome to DAYMARK—sign in below to start shopping.
              </span>
            </div>
          )}

          {(error || sessionNotice) && (
            <div className="ck-alert is-error mb-4 items-start" role="alert">
              <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex flex-col gap-2.5">
                <span>{error || sessionNotice}</span>
                {showCreateAccountCta && (
                  <a
                    href={createAccountHref}
                    className="inline-flex items-center gap-1.5 w-fit rounded-md border border-[#8c281a]/30 bg-white/90 px-3 py-1.5 text-sm font-semibold text-[#8c281a] hover:bg-white transition-colors"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(createAccountHref);
                    }}
                  >
                    <span>Create Account</span>
                    <ArrowRight size={14} className="!mt-0" aria-hidden="true" />
                  </a>
                )}
                {errorCode === "auth/network-request-failed" && (
                  <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
                    <button
                      type="button"
                      className="underline underline-offset-2 cursor-pointer"
                      disabled={loading}
                      onClick={() => void handleGoogle()}
                    >
                      Try Continue with Google
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate>
            <div className="ck-fields">
              <div>
                <label className="ck-label" htmlFor="loginEmail">
                  Email address
                </label>
                <input
                  id="loginEmail"
                  type="email"
                  autoComplete="email"
                  className="ck-input"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="ck-label" htmlFor="loginPassword">
                    Password
                  </label>
                  <a
                    href={forgotPasswordHref}
                    className="auth-inline-link mb-1"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(forgotPasswordHref);
                    }}
                  >
                    Forgot password?
                  </a>
                </div>
                <div className="auth-pass-wrap">
                  <input
                    ref={passwordInputRef}
                    id="loginPassword"
                    type={showPass ? "text" : "password"}
                    autoComplete="current-password"
                    className="ck-input"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="auth-pass-toggle"
                    aria-label={showPass ? "Hide password" : "Show password"}
                    onClick={() => setShowPass((v) => !v)}
                  >
                    {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <button type="submit" className="auth-submit-btn mt-2" disabled={loading}>
                <span>{loading ? "Signing in…" : "Sign in"}</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          </form>
        </>
      )}

      <div className="auth-divider">
        <span>or</span>
      </div>

      <button
        type="button"
        className="auth-social-btn"
        disabled={loading}
        onClick={handleGoogle}
      >
        <GoogleGlyph />
        <span>Continue with Google</span>
      </button>

      <p className="auth-switch">
        New to DAYMARK?{" "}
        <a
          href={signupHref}
          onClick={(e) => {
            e.preventDefault();
            navigate(signupHref);
          }}
        >
          Create an account
        </a>
      </p>
    </AuthSplitFrame>
  );
}

export function SignupPage() {
  const { search, navigate, showToast, freeShippingLabel } = useCart();
  const { user, authReady, isVerified, isAdmin, signupWithEmail, loginWithGoogle } = useAuth();
  useRevealObserver("signup");

  const signupParams = new URLSearchParams(search);
  const prefilledEmail = signupParams.get("email") || "";
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState(() =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(prefilledEmail.trim()) ? prefilledEmail.trim() : ""
  );
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [preference, setPreference] = useState<"whole-bean" | "ground">("whole-bean");
  const [agreedTerms, setAgreedTerms] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const safeRedirect = sanitizeRedirectPath(signupParams.get("redirect"));
  const pendingAction = peekPendingAuthAction();
  const hasPendingAction = Boolean(pendingAction);
  const loginHref = buildAuthRouteUrl("login", safeRedirect || undefined);

  useEffect(() => {
    if (!authReady || !user) return;
    if (safeRedirect) {
      if (isAdminRoutePath(safeRedirect)) {
        navigate(isAdmin ? safeRedirect : "/account", { replace: true });
        return;
      }
      // For brand-new unverified email accounts, send them to /account to verify while
      // preserving any pending add-to-cart action until email verification completes.
      if (!isVerified && (hasPendingAction || safeRedirect === "/checkout" || safeRedirect === "/cart")) {
        navigate("/account", { replace: true });
        return;
      }
      navigate(safeRedirect, { replace: true });
      return;
    }
    navigate("/account", { replace: true });
  }, [authReady, user, isVerified, isAdmin, safeRedirect, hasPendingAction, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setError("Please enter your full name.");
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 8 || !/\d/.test(password)) {
      setError("Password must be at least 8 characters and include 1 number.");
      return;
    }
    if (!agreedTerms) {
      setError("Please accept the store policies to create your account.");
      return;
    }

    setError(null);
    setErrorCode(null);
    setLoading(true);
    try {
      await signupWithEmail(displayName, email, password, preference);
      showToast("Account created! Verification email sent.");
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      setErrorCode(typeof code === "string" ? code : null);
      setError(err instanceof Error ? err.message : "Could not create account.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setErrorCode(null);
    setLoading(true);
    try {
      try {
        window.localStorage.setItem("daymark-coffee-pref", preference);
      } catch {
        /* storage unavailable */
      }
      await loginWithGoogle();
      showToast("Account ready with Google.");
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      setErrorCode(typeof code === "string" ? code : null);
      setError(err instanceof Error ? err.message : "Google sign-up failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthSplitFrame
      id="signupPage"
      topActionLabel="Sign in"
      topActionHref={loginHref}
      showBackArrow={false}
      eyebrow="01 / Create Account"
      headline="Start your morning."
      description="Small-batch coffee, roasted to order and delivered to your door."
      accentFooterLeftLabel="Roasted Weekly"
      accentFooterRight={
        <span className="auth-accent-foot-value">Free shipping over {freeShippingLabel}</span>
      }
      footerMode="compact"
    >
      <h2 className="auth-card-title">Create your account</h2>
      <p className="auth-card-sub">
        {pendingAction?.productName
          ? `Create an account to add ${pendingAction.productName} to your bag and continue.`
          : "Save your grind preferences and manage deliveries effortlessly."}
      </p>

      {error && (
        <div className="ck-alert is-error mb-4" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <div className="flex flex-col gap-2">
            <span>{error}</span>
            {errorCode === "auth/network-request-failed" && (
              <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
                <button
                  type="button"
                  className="underline underline-offset-2 cursor-pointer"
                  disabled={loading}
                  onClick={() => void handleGoogle()}
                >
                  Try Continue with Google
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate>
        <div className="ck-fields">
          <div>
            <label className="ck-label" htmlFor="signName">
              Full name
            </label>
            <input
              id="signName"
              type="text"
              autoComplete="name"
              className="ck-input"
              placeholder="Ananya Deshmukh"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="ck-label" htmlFor="signEmail">
              Email address
            </label>
            <input
              id="signEmail"
              type="email"
              autoComplete="email"
              className="ck-input"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label className="ck-label" htmlFor="signPass">
                Password
              </label>
              <span className="auth-hint mb-1">8+ chars &amp; 1 number</span>
            </div>
            <div className="auth-pass-wrap">
              <input
                id="signPass"
                type={showPass ? "text" : "password"}
                autoComplete="new-password"
                className="ck-input"
                placeholder="Create a password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="auth-pass-toggle"
                aria-label={showPass ? "Hide password" : "Show password"}
                onClick={() => setShowPass((v) => !v)}
              >
                {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="ck-label">Coffee preference</span>
              <span className="auth-hint mb-1">Optional</span>
            </div>
            <div className="auth-pref-grid" role="group" aria-label="Coffee grind preference">
              <button
                type="button"
                className={`auth-pref-btn${preference === "whole-bean" ? " is-selected" : ""}`}
                aria-pressed={preference === "whole-bean"}
                onClick={() => setPreference("whole-bean")}
              >
                {preference === "whole-bean" && <Check size={15} aria-hidden="true" />}
                <span>Whole bean</span>
              </button>
              <button
                type="button"
                className={`auth-pref-btn${preference === "ground" ? " is-selected" : ""}`}
                aria-pressed={preference === "ground"}
                onClick={() => setPreference("ground")}
              >
                {preference === "ground" && <Check size={15} aria-hidden="true" />}
                <span>Ground</span>
              </button>
            </div>
          </div>

          <label className="auth-terms-check">
            <input
              type="checkbox"
              checked={agreedTerms}
              onChange={(e) => setAgreedTerms(e.target.checked)}
            />
            <span>
              I agree to the{" "}
              <a
                href="/pages/shipping"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/pages/shipping");
                }}
              >
                Shipping Policy
              </a>{" "}
              and{" "}
              <a
                href="/approach"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/approach");
                }}
              >
                Roastery Standards
              </a>
              .
            </span>
          </label>

          <button type="submit" className="auth-submit-btn mt-1" disabled={loading}>
            <span>{loading ? "Creating account…" : "Create account"}</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </form>

      <div className="auth-divider">
        <span>or</span>
      </div>

      <button
        type="button"
        className="auth-social-btn"
        disabled={loading}
        onClick={handleGoogle}
      >
        <GoogleGlyph />
        <span>Continue with Google</span>
      </button>

      <p className="auth-switch">
        Already have an account?{" "}
        <a
          href={loginHref}
          onClick={(e) => {
            e.preventDefault();
            navigate(loginHref);
          }}
        >
          Sign in
        </a>
      </p>
    </AuthSplitFrame>
  );
}

const RESET_COOLDOWN_KEY = "dm_pw_reset_resend_until";
const RESET_COOLDOWN_SECONDS = 60;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readResetCooldown(): number {
  try {
    const until = Number(window.sessionStorage.getItem(RESET_COOLDOWN_KEY) || 0);
    if (!Number.isFinite(until)) return 0;
    return Math.max(0, Math.ceil((until - Date.now()) / 1000));
  } catch {
    return 0;
  }
}

function saveResetCooldown(seconds: number): void {
  try {
    window.sessionStorage.setItem(RESET_COOLDOWN_KEY, String(Date.now() + seconds * 1000));
  } catch {
    /* sessionStorage unavailable */
  }
}

function getPasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3;
  label: string;
} {
  if (!password) return { score: 0, label: "" };
  let pts = 0;
  if (password.length >= 6) pts += 1;
  if (password.length >= 8 && /\d/.test(password)) pts += 1;
  if (password.length >= 10 && /[A-Z]/.test(password) && /[^A-Za-z0-9]/.test(password)) pts += 1;
  if (pts <= 1) return { score: 1, label: password.length < 6 ? "Too short" : "Weak" };
  if (pts === 2) return { score: 2, label: "Good" };
  return { score: 3, label: "Strong" };
}

function InlineResetResendPanel({
  initialEmail = "",
  buttonLabel = "Send new reset link",
  onSent,
}: {
  initialEmail?: string;
  buttonLabel?: string;
  onSent?: (email: string, session: CreatedResetSession | null) => void;
}) {
  const { requestPasswordReset } = useAuth();
  const { showToast } = useCart();

  const [email, setEmail] = useState(() => (EMAIL_RE.test(initialEmail.trim()) ? initialEmail.trim() : ""));
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number>(() => readResetCooldown());

  useEffect(() => {
    if (initialEmail && EMAIL_RE.test(initialEmail.trim())) {
      setEmail((prev) => prev || initialEmail.trim());
    }
  }, [initialEmail]);

  const cooldownActive = cooldownSec > 0;
  useEffect(() => {
    if (!cooldownActive) return;
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownActive]);

  const handleResend = async (e: FormEvent) => {
    e.preventDefault();
    if (sending || cooldownSec > 0) return;
    const trimmed = email.trim();
    if (!trimmed || !EMAIL_RE.test(trimmed)) {
      setSendError("Enter a valid registered email address.");
      return;
    }
    setSending(true);
    setSendError(null);
    try {
      const session = await requestPasswordReset(trimmed);
      setSentTo(trimmed);
      setCooldownSec(RESET_COOLDOWN_SECONDS);
      saveResetCooldown(RESET_COOLDOWN_SECONDS);
      showToast("Password reset email sent!");
      onSent?.(trimmed, session);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Could not send a new reset email right now.";
      setSendError(msg);
      showToast(msg);
    } finally {
      setSending(false);
    }
  };

  if (sentTo) {
    return (
      <div className="pw-sent-hero" role="status" aria-live="polite">
        <div className="pw-sent-badge" aria-hidden="true">
          <Mail size={22} strokeWidth={2} />
          <span className="pw-sent-badge-check">
            <Check size={12} strokeWidth={3} />
          </span>
        </div>
        <h3 className="pw-sent-title">Reset email sent!</h3>
        <p className="pw-sent-copy">
          We sent a fresh password reset link to <strong>{sentTo}</strong>. Open the link from your
          inbox (or spam folder) to set a new password.
        </p>
        <div className="pw-sent-actions">
          <a
            href="https://mail.google.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="auth-submit-btn pw-open-mail-btn"
          >
            <span>Open Gmail</span>
            <ExternalLink size={15} aria-hidden="true" />
          </a>
          <button
            type="button"
            className="auth-social-btn"
            disabled={sending || cooldownSec > 0}
            onClick={(e) => void handleResend(e)}
          >
            {sending ? (
              <Loader2 size={15} className="dm-btn-spin" aria-hidden="true" />
            ) : cooldownSec > 0 ? (
              <Clock size={15} aria-hidden="true" />
            ) : (
              <Send size={15} aria-hidden="true" />
            )}
            <span>
              {sending
                ? "Sending…"
                : cooldownSec > 0
                  ? `Resend in ${cooldownSec}s`
                  : "Resend reset email"}
            </span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="pw-resend-box" onSubmit={handleResend} noValidate>
      <p className="pw-resend-heading">Request a new reset link</p>
      {sendError && (
        <div className="ck-alert is-error mb-3 items-start" role="alert">
          <AlertCircle size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{sendError}</span>
        </div>
      )}
      <div className="ck-fields">
        <div>
          <label className="ck-label" htmlFor="resendResetEmail">
            Registered email address
          </label>
          <input
            id="resendResetEmail"
            type="email"
            autoComplete="email"
            className="ck-input"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (sendError) setSendError(null);
            }}
            required
          />
        </div>
        <button
          type="submit"
          className="auth-submit-btn"
          disabled={sending || cooldownSec > 0}
        >
          {sending ? (
            <>
              <Loader2 size={16} className="dm-btn-spin" aria-hidden="true" />
              <span>Sending reset link…</span>
            </>
          ) : cooldownSec > 0 ? (
            <>
              <Clock size={16} aria-hidden="true" />
              <span>Try again in {cooldownSec}s</span>
            </>
          ) : (
            <>
              <span>{buttonLabel}</span>
              <ArrowRight size={16} aria-hidden="true" />
            </>
          )}
        </button>
      </div>
    </form>
  );
}

export function ForgotPasswordPage() {
  const { search, navigate, showToast } = useCart();
  const { requestPasswordReset, forceInvalidateSession } = useAuth();
  useRevealObserver("forgot-password");

  const params = new URLSearchParams(search);
  const prefilledEmail = params.get("email") || "";
  const restoredPendingRef = useRef<ActivePendingResetSession | null>(readActivePendingResetSession());

  const [email, setEmail] = useState(() => {
    if (EMAIL_RE.test(prefilledEmail.trim())) return prefilledEmail.trim();
    return restoredPendingRef.current?.email || "";
  });
  const [sent, setSent] = useState(() => Boolean(restoredPendingRef.current));
  const [sentAnimKey, setSentAnimKey] = useState(0);
  const [cooldownSec, setCooldownSec] = useState<number>(() => readResetCooldown());
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeSyncSession, setActiveSyncSession] = useState<ActivePendingResetSession | null>(
    () => restoredPendingRef.current
  );
  const [syncState, setSyncState] = useState<"idle" | "waiting" | "expired" | "invalid" | "offline">(
    () => (restoredPendingRef.current ? "waiting" : "idle")
  );
  const syncRedirectedRef = useRef(false);

  const safeRedirect = sanitizeRedirectPath(params.get("redirect"));
  const signupHref = buildAuthRouteUrl("signup", safeRedirect || undefined);
  const createAccountHref = (() => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !EMAIL_RE.test(trimmedEmail)) {
      return signupHref;
    }
    const separator = signupHref.includes("?") ? "&" : "?";
    return `${signupHref}${separator}email=${encodeURIComponent(trimmedEmail)}`;
  })();

  const cooldownActive = cooldownSec > 0;
  useEffect(() => {
    if (!cooldownActive) return;
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownActive]);

  // Real-time cross-device listener: when the user completes (or hits an expired/invalid)
  // reset link in Gmail on mobile, automatically update this open desktop tab.
  useEffect(() => {
    if (!activeSyncSession) return;
    syncRedirectedRef.current = false;
    setSyncState("waiting");

    const remainingMs = activeSyncSession.expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      clearActivePendingResetSession();
      setActiveSyncSession(null);
      setSyncState("expired");
      setCooldownSec(0);
      return;
    }

    const expiryTimer = window.setTimeout(() => {
      clearActivePendingResetSession();
      setActiveSyncSession(null);
      setSyncState("expired");
      setCooldownSec(0);
    }, remainingMs);

    const unsubscribe = subscribeToPasswordResetSession(activeSyncSession.sessionId, {
      onUpdate: (snapshot) => {
        if (snapshot.status === "completed") {
          if (syncRedirectedRef.current) return;
          syncRedirectedRef.current = true;
          clearActivePendingResetSession();
          setActiveSyncSession(null);
          const target = `/login?reset=1&sync=1&email=${encodeURIComponent(activeSyncSession.email)}`;
          void forceInvalidateSession().catch(() => undefined);
          showToast("Your password has been successfully reset!");
          navigate(target, { replace: true });
          return;
        }
        if (snapshot.status === "expired") {
          clearActivePendingResetSession();
          setActiveSyncSession(null);
          setSyncState("expired");
          setCooldownSec(0);
          return;
        }
        if (snapshot.status === "invalid") {
          clearActivePendingResetSession();
          setActiveSyncSession(null);
          setSyncState("invalid");
          setCooldownSec(0);
        }
      },
      onError: () => {
        setSyncState("offline");
      },
    });

    return () => {
      window.clearTimeout(expiryTimer);
      unsubscribe();
    };
  }, [activeSyncSession, forceInvalidateSession, navigate, showToast]);

  const sendReset = async (targetEmail: string) => {
    if (loading || cooldownSec > 0) return;
    setError(null);
    setErrorCode(null);
    setLoading(true);
    try {
      const session = await requestPasswordReset(targetEmail);
      const normalized = targetEmail.trim().toLowerCase();
      setSent(true);
      setSentAnimKey((k) => k + 1);
      setCooldownSec(RESET_COOLDOWN_SECONDS);
      saveResetCooldown(RESET_COOLDOWN_SECONDS);
      if (session) {
        setActiveSyncSession({
          sessionId: session.sessionId,
          email: normalized,
          expiresAtMs: session.expiresAtMs,
        });
        setSyncState("waiting");
      } else {
        setActiveSyncSession(null);
        setSyncState("idle");
      }
      showToast("Password reset email sent. Check your inbox.");
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      const normalizedCode = typeof code === "string" ? code : null;
      setErrorCode(normalizedCode);
      if (normalizedCode === "auth/user-not-found") {
        setError(
          "Your account was not found. Please create a new account to continue with DAYMARK."
        );
        showToast("Account not found.");
      } else {
        setError(err instanceof Error ? err.message : "Could not send password reset email.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !EMAIL_RE.test(trimmed)) {
      setError("Enter a valid email address.");
      setErrorCode(null);
      return;
    }
    await sendReset(trimmed);
  };

  return (
    <AuthSplitFrame
      id="forgotPasswordPage"
      topActionLabel="Back to sign in"
      topActionHref="/login"
      eyebrow="01 / Account Recovery"
      headline="Reset access."
      description="Enter your registered DAYMARK email and we will send a secure link to update your password."
      accentFooterLeftLabel="Roastery Support"
      accentFooterLeftValue="Quick email verification link"
      accentFooterRight={
        <span className="auth-cup-badge" aria-hidden="true">
          <Mail size={18} strokeWidth={1.9} />
        </span>
      }
      footerMode="links"
    >
      <h2 className="auth-card-title">Forgot password</h2>
      <p className="auth-card-sub">
        We&apos;ll send a secure reset link to your registered email address.
      </p>

      {sent ? (
        <div key={sentAnimKey} className="pw-sent-hero" role="status" aria-live="polite">
          <div className="pw-sent-badge" aria-hidden="true">
            <Mail size={24} strokeWidth={2} />
            <span className="pw-sent-badge-check">
              <Check size={12} strokeWidth={3} />
            </span>
          </div>
          <h3 className="pw-sent-title">
            {syncState === "expired"
              ? "Reset link expired"
              : syncState === "invalid"
                ? "Reset link unavailable"
                : "Check your inbox"}
          </h3>
          <p className="pw-sent-copy">
            {syncState === "expired" ? (
              <>
                Your previous password reset link for <strong>{email.trim()}</strong> has expired.
                Request a fresh link below to continue.
              </>
            ) : syncState === "invalid" ? (
              <>
                That reset link for <strong>{email.trim()}</strong> is invalid or has already been
                used. Send a fresh link below to reset your password.
              </>
            ) : (
              <>
                If an active account exists for <strong>{email.trim()}</strong>, we&apos;ve sent a
                password reset link. Open the link from your email on mobile or desktop—this page
                will update automatically once your password is reset.
              </>
            )}
          </p>

          {syncState === "waiting" && (
            <div className="pw-sync-status" role="status" aria-live="polite">
              <span className="pw-sync-dot" aria-hidden="true" />
              <span>Waiting for reset completion on any device…</span>
            </div>
          )}

          {(syncState === "expired" || syncState === "invalid") && (
            <div className="pw-sync-status is-expired" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>
                {syncState === "expired"
                  ? "Link expired — resend to try again"
                  : "Link invalid or already used — resend below"}
              </span>
            </div>
          )}

          {syncState === "offline" && (
            <p className="pw-sent-note">
              Real-time sync is temporarily unavailable, but your email link will still work.
            </p>
          )}

          {syncState === "waiting" && (
            <p className="pw-sent-note">
              Don&apos;t see it? Check your spam folder, or confirm your account wasn&apos;t created
              with Google Sign-In.
            </p>
          )}

          {error && (
            <div className="ck-alert is-error mt-3 items-start w-full text-left" role="alert">
              <AlertCircle size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="pw-sent-actions">
            <a
              href="https://mail.google.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="auth-submit-btn pw-open-mail-btn"
            >
              <span>Open Gmail</span>
              <ExternalLink size={15} aria-hidden="true" />
            </a>
            <button
              type="button"
              className="auth-social-btn"
              disabled={loading || cooldownSec > 0}
              onClick={() => void sendReset(email.trim())}
            >
              {loading ? (
                <Loader2 size={15} className="dm-btn-spin" aria-hidden="true" />
              ) : cooldownSec > 0 ? (
                <Clock size={15} aria-hidden="true" />
              ) : (
                <Send size={15} aria-hidden="true" />
              )}
              <span>
                {loading
                  ? "Sending…"
                  : cooldownSec > 0
                    ? `Resend in ${cooldownSec}s`
                    : syncState === "expired" || syncState === "invalid"
                      ? "Send new reset link"
                      : "Resend reset email"}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-3">
            <button
              type="button"
              className="auth-inline-link cursor-pointer"
              onClick={() => {
                clearActivePendingResetSession();
                setActiveSyncSession(null);
                setSyncState("idle");
                setSent(false);
                setError(null);
                setErrorCode(null);
              }}
            >
              Use a different email
            </button>
            <a
              href={createAccountHref}
              className="auth-inline-link"
              onClick={(e) => {
                e.preventDefault();
                navigate(createAccountHref);
              }}
            >
              Create Account
            </a>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="ck-alert is-error mb-4 items-start" role="alert">
              <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex flex-col gap-2.5">
                <span>{error}</span>
                {errorCode === "auth/user-not-found" && (
                  <a
                    href={createAccountHref}
                    className="inline-flex items-center gap-1.5 w-fit rounded-md border border-[#8c281a]/30 bg-white/90 px-3 py-1.5 text-sm font-semibold text-[#8c281a] hover:bg-white transition-colors"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(createAccountHref);
                    }}
                  >
                    <span>Create Account</span>
                    <ArrowRight size={14} className="!mt-0" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          )}

          <div className="ck-fields">
            <div>
              <label className="ck-label" htmlFor="forgotEmail">
                Email address
              </label>
              <input
                id="forgotEmail"
                type="email"
                autoComplete="email"
                className="ck-input"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) {
                    setError(null);
                    setErrorCode(null);
                  }
                }}
                required
              />
            </div>

            <button
              type="submit"
              className="auth-submit-btn mt-1"
              disabled={loading || cooldownSec > 0}
            >
              {loading ? (
                <>
                  <Loader2 size={16} className="dm-btn-spin" aria-hidden="true" />
                  <span>Sending reset link…</span>
                </>
              ) : cooldownSec > 0 ? (
                <>
                  <Clock size={16} aria-hidden="true" />
                  <span>Resend available in {cooldownSec}s</span>
                </>
              ) : (
                <>
                  <span>Send reset link</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </form>
      )}

      <p className="auth-switch">
        Remembered your password?{" "}
        <a
          href="/login"
          onClick={(e) => {
            e.preventDefault();
            navigate("/login");
          }}
        >
          Sign in
        </a>
      </p>
    </AuthSplitFrame>
  );
}

const REDIRECT_SECONDS = 3;

export function ResetPasswordPage() {
  const { search, navigate, showToast } = useCart();
  const { verifyResetCode, confirmNewPassword } = useAuth();
  useRevealObserver("reset-password");

  const params = new URLSearchParams(search);
  const urlCode = params.get("oobCode") || "";
  const emailHint = params.get("email") || "";
  const resetSyncParamsRef = useRef(extractResetSyncParams(search));

  const [oobCode, setOobCode] = useState(urlCode);
  const [targetEmail, setTargetEmail] = useState<string | null>(
    EMAIL_RE.test(emailHint.trim()) ? emailHint.trim() : null
  );
  const [codeStatus, setCodeStatus] = useState<"missing" | "checking" | "valid" | "invalid">(
    urlCode ? "checking" : "missing"
  );
  const [manualCodeOpen, setManualCodeOpen] = useState(false);

  const [newPass, setNewPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [touchedConfirm, setTouchedConfirm] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [redirectCountdown, setRedirectCountdown] = useState(REDIRECT_SECONDS);
  const [loading, setLoading] = useState(false);
  const verifiedOnceRef = useRef<string | null>(null);

  useEffect(() => {
    const nextSync = extractResetSyncParams(search);
    if (nextSync) resetSyncParamsRef.current = nextSync;
  }, [search]);

  useEffect(() => {
    setOobCode(urlCode);
    if (!urlCode) {
      setCodeStatus("missing");
      return;
    }
    if (verifiedOnceRef.current === urlCode) return;
    verifiedOnceRef.current = urlCode;

    let cancelled = false;
    setCodeStatus("checking");
    setError(null);
    setErrorCode(null);
    verifyResetCode(urlCode)
      .then((emailAddr) => {
        if (cancelled) return;
        setTargetEmail(emailAddr);
        setCodeStatus("valid");
      })
      .catch((err) => {
        if (cancelled) return;
        const code = (err as { code?: unknown })?.code;
        const normalizedCode = typeof code === "string" ? code : null;
        setErrorCode(normalizedCode);
        setError(
          err instanceof Error
            ? err.message
            : "This reset link is invalid, expired, or has already been used."
        );
        setCodeStatus("invalid");

        const syncParams = resetSyncParamsRef.current;
        if (
          syncParams &&
          (normalizedCode === "auth/expired-action-code" ||
            normalizedCode === "auth/invalid-action-code")
        ) {
          void updatePasswordResetSessionStatus({
            sessionId: syncParams.sessionId,
            syncKey: syncParams.syncKey,
            status: normalizedCode === "auth/expired-action-code" ? "expired" : "invalid",
            source: "in_app",
            email: emailHint || undefined,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [urlCode, verifyResetCode, emailHint]);

  // Smooth countdown & automatic redirect to Login after successful password update
  useEffect(() => {
    if (!done) return;
    setRedirectCountdown(REDIRECT_SECONDS);
    const loginTarget = targetEmail
      ? `/login?reset=1&from=app&email=${encodeURIComponent(targetEmail)}`
      : "/login?reset=1&from=app";

    const tick = window.setInterval(() => {
      setRedirectCountdown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    const redirectTimer = window.setTimeout(() => {
      navigate(loginTarget, { replace: true });
    }, REDIRECT_SECONDS * 1000);

    return () => {
      window.clearInterval(tick);
      window.clearTimeout(redirectTimer);
    };
  }, [done, targetEmail, navigate]);

  const strength = getPasswordStrength(newPass);
  const passwordsMatch = confirmPass.length > 0 && newPass === confirmPass;
  const passwordsMismatch = confirmPass.length > 0 && newPass !== confirmPass;
  const loginTarget = targetEmail
    ? `/login?reset=1&from=app&email=${encodeURIComponent(targetEmail)}`
    : "/login?reset=1&from=app";

  const handleManualVerify = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedCode = oobCode.trim();
    if (!trimmedCode) {
      setError("Enter the reset code from your password reset email.");
      return;
    }
    setError(null);
    setErrorCode(null);
    setCodeStatus("checking");
    try {
      const emailAddr = await verifyResetCode(trimmedCode);
      setTargetEmail(emailAddr);
      setCodeStatus("valid");
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      setErrorCode(typeof code === "string" ? code : null);
      setError(
        err instanceof Error
          ? err.message
          : "This reset code is invalid, expired, or has already been used."
      );
      setCodeStatus("invalid");
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const trimmedCode = oobCode.trim();
    if (!trimmedCode) {
      setError("This reset link is missing its security code. Request a new reset email below.");
      setErrorCode("auth/invalid-action-code");
      setCodeStatus("invalid");
      return;
    }
    if (!newPass) {
      setError("Please enter a new password.");
      setErrorCode(null);
      return;
    }
    if (newPass.length < 6) {
      setError("New password must be at least 6 characters long.");
      setErrorCode(null);
      return;
    }
    if (!confirmPass) {
      setTouchedConfirm(true);
      setError("Please confirm your new password.");
      setErrorCode(null);
      return;
    }
    if (newPass !== confirmPass) {
      setTouchedConfirm(true);
      setError("Passwords do not match. Please re-enter both fields.");
      setErrorCode(null);
      return;
    }

    setError(null);
    setErrorCode(null);
    setLoading(true);
    try {
      await confirmNewPassword(trimmedCode, newPass);
      const syncParams = resetSyncParamsRef.current;
      if (syncParams) {
        void updatePasswordResetSessionStatus({
          sessionId: syncParams.sessionId,
          syncKey: syncParams.syncKey,
          status: "completed",
          source: "in_app",
          email: targetEmail || emailHint || undefined,
        });
      }
      clearActivePendingResetSession();
      setDone(true);
      showToast("Your password has been successfully reset!");
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      const normalizedCode = typeof code === "string" ? code : null;
      setErrorCode(normalizedCode);
      setError(err instanceof Error ? err.message : "Could not update your password.");
      if (
        normalizedCode === "auth/expired-action-code" ||
        normalizedCode === "auth/invalid-action-code" ||
        normalizedCode === "auth/user-disabled" ||
        normalizedCode === "auth/user-not-found"
      ) {
        setCodeStatus("invalid");
        const syncParams = resetSyncParamsRef.current;
        if (
          syncParams &&
          (normalizedCode === "auth/expired-action-code" ||
            normalizedCode === "auth/invalid-action-code")
        ) {
          void updatePasswordResetSessionStatus({
            sessionId: syncParams.sessionId,
            syncKey: syncParams.syncKey,
            status: normalizedCode === "auth/expired-action-code" ? "expired" : "invalid",
            source: "in_app",
            email: targetEmail || emailHint || undefined,
          });
        }
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthSplitFrame
      id="resetPasswordPage"
      topActionLabel="Back to sign in"
      topActionHref="/login"
      eyebrow="01 / Security Update"
      headline={done ? "All updated." : "Set a new password."}
      description={
        done
          ? "Your DAYMARK account is secured with your new password and ready for sign in."
          : "Choose a strong password for your DAYMARK coffee account."
      }
      accentFooterLeftLabel="Account Security"
      accentFooterLeftValue="Protected by Firebase Auth"
      accentFooterRight={
        <span className="auth-cup-badge" aria-hidden="true">
          {done ? (
            <ShieldCheck size={18} strokeWidth={1.9} />
          ) : (
            <KeyRound size={18} strokeWidth={1.9} />
          )}
        </span>
      }
      footerMode="links"
    >
      {done ? (
        <div className="pw-success-hero" role="status" aria-live="polite">
          <div className="pw-success-ring" aria-hidden="true">
            <svg viewBox="0 0 64 64" className="pw-success-svg">
              <circle cx="32" cy="32" r="28" className="pw-success-circle" />
              <path d="M20 33.5L28 41.5L45 24" className="pw-success-check" />
            </svg>
          </div>
          <h2 className="auth-card-title text-center">Password reset complete</h2>
          <p className="pw-success-headline">
            Your password has been successfully reset!
          </p>
          <p className="pw-success-sub">
            {targetEmail ? (
              <>
                You can now sign in to <strong>{targetEmail}</strong> using your new password.
              </>
            ) : (
              "You can now sign in using your new password."
            )}
          </p>
          <div className="pw-redirect-track" aria-hidden="true">
            <div className="pw-redirect-fill" />
          </div>
          <p className="pw-redirect-label tabular-nums">
            Redirecting to Sign In in {redirectCountdown}s…
          </p>
          <button
            type="button"
            className="auth-submit-btn mt-2"
            onClick={() => navigate(loginTarget, { replace: true })}
          >
            <span>Sign in now</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <>
          <h2 className="auth-card-title">
            {codeStatus === "invalid"
              ? "Reset link unavailable"
              : codeStatus === "missing"
                ? "Reset your password"
                : "Update password"}
          </h2>
          <p className="auth-card-sub">
            {codeStatus === "checking"
              ? "Verifying your secure reset link…"
              : codeStatus === "valid" && targetEmail
                ? (
                  <>
                    Creating a new password for <strong>{targetEmail}</strong>.
                  </>
                )
                : codeStatus === "invalid"
                  ? "Request a fresh link below to finish resetting your password."
                  : "Open the link sent to your email, or request a new reset email below."}
          </p>

          {codeStatus === "checking" && (
            <div className="ck-alert is-info items-center" role="status">
              <Loader2 size={18} className="dm-btn-spin shrink-0" aria-hidden="true" />
              <span>Validating your secure reset link with Firebase…</span>
            </div>
          )}

          {codeStatus === "invalid" && (
            <div className="ck-fields">
              <div className="ck-alert is-error items-start" role="alert">
                <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <strong className="block mb-0.5">
                    {errorCode === "auth/expired-action-code"
                      ? "This reset link has expired"
                      : errorCode === "auth/user-disabled"
                        ? "Account disabled"
                        : errorCode === "auth/user-not-found"
                          ? "Account not found"
                          : "Invalid or already-used link"}
                  </strong>
                  <span>
                    {error ||
                      "This password reset link is invalid, expired, or has already been used."}
                  </span>
                </div>
              </div>

              {errorCode === "auth/user-not-found" ? (
                <button
                  type="button"
                  className="auth-submit-btn"
                  onClick={() => navigate("/signup")}
                >
                  <span>Create Account</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              ) : (
                <InlineResetResendPanel
                  initialEmail={targetEmail || emailHint}
                  buttonLabel="Send new reset link"
                  onSent={(resentEmail, session) => {
                    if (session) {
                      navigate(`/forgot-password?email=${encodeURIComponent(resentEmail)}`, {
                        replace: true,
                      });
                    }
                  }}
                />
              )}

              <button
                type="button"
                className="auth-social-btn"
                onClick={() => navigate("/login")}
              >
                <span>Back to sign in</span>
              </button>
            </div>
          )}

          {codeStatus === "missing" && (
            <div className="ck-fields">
              <InlineResetResendPanel
                initialEmail={emailHint}
                buttonLabel="Send reset link"
                onSent={(resentEmail, session) => {
                  if (session) {
                    navigate(`/forgot-password?email=${encodeURIComponent(resentEmail)}`, {
                      replace: true,
                    });
                  }
                }}
              />

              <button
                type="button"
                className="auth-inline-link cursor-pointer text-left w-fit"
                onClick={() => setManualCodeOpen((v) => !v)}
              >
                {manualCodeOpen ? "Hide manual reset code" : "Already have a reset code?"}
              </button>

              {manualCodeOpen && (
                <form className="pw-manual-box" onSubmit={handleManualVerify} noValidate>
                  {error && (
                    <div className="ck-alert is-error mb-3 items-start" role="alert">
                      <AlertCircle size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{error}</span>
                    </div>
                  )}
                  <label className="ck-label" htmlFor="resetCode">
                    Reset code from email link
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="resetCode"
                      type="text"
                      className="ck-input flex-1"
                      placeholder="Paste reset code"
                      value={oobCode}
                      onChange={(e) => setOobCode(e.target.value)}
                    />
                    <button type="submit" className="auth-social-btn sm:w-auto px-5">
                      Verify code
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {codeStatus === "valid" && (
            <form onSubmit={handleSubmit} noValidate>
              {error && (
                <div className="ck-alert is-error mb-4 items-start" role="alert">
                  <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="ck-fields">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="ck-label" htmlFor="resetPass">
                      New Password
                    </label>
                    {strength.label && (
                      <span
                        className={`pw-strength-label is-score-${strength.score}`}
                        aria-live="polite"
                      >
                        {strength.label}
                      </span>
                    )}
                  </div>
                  <div className="auth-pass-wrap">
                    <input
                      id="resetPass"
                      type={showNewPass ? "text" : "password"}
                      autoComplete="new-password"
                      className="ck-input"
                      placeholder="At least 6 characters"
                      value={newPass}
                      onChange={(e) => {
                        setNewPass(e.target.value);
                        if (error) setError(null);
                      }}
                      required
                    />
                    <button
                      type="button"
                      className="auth-pass-toggle"
                      aria-label={showNewPass ? "Hide new password" : "Show new password"}
                      onClick={() => setShowNewPass((v) => !v)}
                    >
                      {showNewPass ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  <div className="pw-strength-meter" aria-hidden="true">
                    {[1, 2, 3].map((seg) => (
                      <span
                        key={seg}
                        className={`pw-strength-bar${
                          strength.score >= seg ? ` is-filled is-score-${strength.score}` : ""
                        }`}
                      />
                    ))}
                  </div>
                  <p className="pw-helper-text">
                    Use at least 6 characters (8+ with a number recommended).
                  </p>
                </div>

                <div>
                  <label className="ck-label" htmlFor="resetConfirm">
                    Confirm New Password
                  </label>
                  <div className="auth-pass-wrap">
                    <input
                      id="resetConfirm"
                      type={showConfirmPass ? "text" : "password"}
                      autoComplete="new-password"
                      className={`ck-input${
                        touchedConfirm && passwordsMismatch ? " is-invalid" : ""
                      }`}
                      placeholder="Re-enter your new password"
                      value={confirmPass}
                      onChange={(e) => {
                        setConfirmPass(e.target.value);
                        if (error) setError(null);
                      }}
                      onBlur={() => setTouchedConfirm(true)}
                      aria-invalid={Boolean(touchedConfirm && passwordsMismatch)}
                      required
                    />
                    <button
                      type="button"
                      className="auth-pass-toggle"
                      aria-label={showConfirmPass ? "Hide confirm password" : "Show confirm password"}
                      onClick={() => setShowConfirmPass((v) => !v)}
                    >
                      {showConfirmPass ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {passwordsMatch && (
                    <p className="pw-match-hint is-match" aria-live="polite">
                      <Check size={14} strokeWidth={2.8} aria-hidden="true" />
                      <span>Passwords match</span>
                    </p>
                  )}
                  {passwordsMismatch && (
                    <p className="pw-match-hint is-mismatch" aria-live="polite">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>Passwords do not match</span>
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  className="auth-submit-btn mt-1"
                  disabled={loading}
                  aria-busy={loading}
                >
                  {loading ? (
                    <>
                      <Loader2 size={16} className="dm-btn-spin" aria-hidden="true" />
                      <span>Updating Password…</span>
                    </>
                  ) : (
                    <>
                      <span>Update Password</span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </AuthSplitFrame>
  );
}

export function AuthActionPage() {
  const { search, navigate, showToast } = useCart();
  const { user, verifyEmailActionCode } = useAuth();
  useRevealObserver("auth-action");

  const params = new URLSearchParams(search);
  const mode = params.get("mode") || "";
  const oobCode = params.get("oobCode") || "";

  const isApplyMode =
    mode === "verifyEmail" || mode === "verifyAndChangeEmail" || mode === "recoverEmail";

  const [status, setStatus] = useState<"verifying" | "verified" | "error">("verifying");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isApplyMode) return;
    if (!oobCode) {
      setStatus("error");
      setErrorMsg("This link is missing a required code. Please request a new email.");
      return;
    }

    let cancelled = false;
    void verifyEmailActionCode(oobCode)
      .then(() => {
        if (cancelled) return;
        setStatus("verified");
        showToast(
          mode === "recoverEmail"
            ? "Your email address has been restored."
            : "Email verified! Welcome to DAYMARK."
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus("error");
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "This link is invalid or has expired. Please request a new email."
        );
      });

    return () => {
      cancelled = true;
    };
  }, [isApplyMode, mode, oobCode, verifyEmailActionCode, showToast]);

  if (mode === "resetPassword") {
    return <ResetPasswordPage />;
  }

  if (isApplyMode) {
    const isRecovery = mode === "recoverEmail";
    const isEmailChange = mode === "verifyAndChangeEmail";
    return (
      <AuthSplitFrame
        id="verifyEmailActionPage"
        topActionLabel={user ? "My account" : "Sign in"}
        topActionHref={user ? "/account" : "/login"}
        eyebrow={isRecovery ? "01 / Account Recovery" : "01 / Email Verification"}
        headline={
          status === "verified"
            ? "You're all set."
            : isRecovery
              ? "Restoring email."
              : "Confirming email."
        }
        description="Welcome to DAYMARK specialty coffee—freshly roasted small-batch beans delivered to your door."
        accentFooterLeftLabel="Account Status"
        accentFooterLeftValue={
          status === "verified"
            ? isRecovery
              ? "Email restored"
              : "Email verified"
            : status === "error"
              ? "Action needed"
              : "Processing…"
        }
        accentFooterRight={
          <span className="auth-cup-badge" aria-hidden="true">
            <Mail size={18} strokeWidth={1.9} />
          </span>
        }
        footerMode="links"
      >
        {status === "verifying" && (
          <div>
            <h2 className="auth-card-title">
              {isRecovery ? "Restoring your email…" : "Verifying your email…"}
            </h2>
            <p className="auth-card-sub">
              Please wait a moment while we confirm your request with DAYMARK.
            </p>
            <div className="ck-alert is-info" role="status">
              <Coffee size={18} className="shrink-0" aria-hidden="true" />
              <span>Completing your request…</span>
            </div>
          </div>
        )}

        {status === "verified" && (
          <div>
            <h2 className="auth-card-title">
              {isRecovery ? "Email restored." : isEmailChange ? "Email updated." : "Email verified."}
            </h2>
            <p className="auth-card-sub">
              {isRecovery
                ? "Your previous email address has been restored. We recommend resetting your password right away."
                : "Thank you for confirming your email address. Your DAYMARK account is now active."}
            </p>
            <div className="ck-alert is-success mb-5 items-start" role="status">
              <CheckCircle2 size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {isRecovery
                  ? "Your email address has been restored successfully."
                  : "Your email address has been verified successfully. Welcome to DAYMARK!"}
              </span>
            </div>
            <div className="ck-fields">
              <button
                type="button"
                className="auth-submit-btn"
                onClick={() =>
                  navigate(
                    isRecovery ? "/forgot-password" : user ? "/account" : "/login?verified=1"
                  )
                }
              >
                <span>
                  {isRecovery
                    ? "Reset password"
                    : user
                      ? "Go to my account"
                      : "Sign in to DAYMARK"}
                </span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="auth-social-btn"
                onClick={() => navigate("/shop")}
              >
                <span>Shop all coffee</span>
              </button>
            </div>
          </div>
        )}

        {status === "error" && (
          <div>
            <h2 className="auth-card-title">Link expired or invalid</h2>
            <p className="auth-card-sub">
              We couldn&apos;t complete this request using this link.
            </p>
            <div className="ck-alert is-error mb-4 items-start" role="alert">
              <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
            <p className="text-sm text-[#6B6558] mb-5">
              If you already opened this link once (or your email app pre-scanned it), try signing in
              below—your email may already be verified.
            </p>
            <div className="ck-fields">
              <button
                type="button"
                className="auth-submit-btn"
                onClick={() => navigate(user ? "/account" : "/login")}
              >
                <span>{user ? "Go to my account" : "Go to sign in"}</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </AuthSplitFrame>
    );
  }

  return (
    <AuthSplitFrame
      id="authActionFallbackPage"
      topActionLabel="Back to home"
      topActionHref="/"
      eyebrow="01 / Account Access"
      headline="DAYMARK account."
      description="This page handles email verification and password reset links sent from DAYMARK."
      accentFooterLeftLabel="Account Security"
      accentFooterLeftValue="Protected by Firebase Auth"
      accentFooterRight={
        <span className="auth-cup-badge" aria-hidden="true">
          <Mail size={18} strokeWidth={1.9} />
        </span>
      }
      footerMode="links"
    >
      <h2 className="auth-card-title">Email action handler ready</h2>
      <p className="auth-card-sub">
        Open the verification or password reset link directly from your inbox to continue. If you
        need a new link, sign in or request a password reset below.
      </p>
      <div className="ck-fields">
        <button
          type="button"
          className="auth-submit-btn"
          onClick={() => navigate("/login")}
        >
          <span>Go to sign in</span>
          <ArrowRight size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="auth-social-btn"
          onClick={() => navigate("/forgot-password")}
        >
          <span>Reset password</span>
        </button>
      </div>
    </AuthSplitFrame>
  );
}

