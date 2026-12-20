import { FormEvent, ReactNode, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Coffee,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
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
  const { user, authReady, isVerified, isAdmin, loginWithEmail, loginWithGoogle } = useAuth();
  useRevealObserver("login");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const queryParams = new URLSearchParams(search);
  const safeRedirect = sanitizeRedirectPath(queryParams.get("redirect"));
  const emailJustVerified = queryParams.get("verified") === "1";
  const sessionReason = queryParams.get("reason");
  const sessionNotice = getLoginNoticeFromReason(sessionReason);
  const pendingAction = peekPendingAuthAction();
  const hasPendingAction = Boolean(pendingAction);
  const signupHref = buildAuthRouteUrl("signup", safeRedirect || undefined);
  const createAccountHref = (() => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      return signupHref;
    }
    const separator = signupHref.includes("?") ? "&" : "?";
    return `${signupHref}${separator}email=${encodeURIComponent(trimmedEmail)}`;
  })();
  const showCreateAccountCta =
    errorCode === "auth/user-not-found" ||
    errorCode === "auth/invalid-credential" ||
    (!error && sessionReason === "deleted");
  const backHref = safeRedirect && !isAdminRoutePath(safeRedirect) && safeRedirect !== "/account" ? safeRedirect : "/shop";

  useEffect(() => {
    if (!authReady || !user) return;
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
  }, [authReady, user, isVerified, isAdmin, safeRedirect, hasPendingAction, emailJustVerified, navigate]);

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
      <h2 className="auth-card-title">Sign in</h2>
      <p className="auth-card-sub">
        {pendingAction?.productName
          ? `Sign in to add ${pendingAction.productName} to your bag and continue.`
          : "Enter your details below to access your account."}
      </p>

      {emailJustVerified && !error && !sessionNotice && (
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
                href="/forgot-password"
                className="auth-inline-link mb-1"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/forgot-password");
                }}
              >
                Forgot password?
              </a>
            </div>
            <div className="auth-pass-wrap">
              <input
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

export function ForgotPasswordPage() {
  const { search, navigate, showToast } = useCart();
  const { requestPasswordReset } = useAuth();
  useRevealObserver("forgot-password");

  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const safeRedirect = sanitizeRedirectPath(new URLSearchParams(search).get("redirect"));
  const signupHref = buildAuthRouteUrl("signup", safeRedirect || undefined);
  const createAccountHref = (() => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      return signupHref;
    }
    const separator = signupHref.includes("?") ? "&" : "?";
    return `${signupHref}${separator}email=${encodeURIComponent(trimmedEmail)}`;
  })();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("Enter a valid email address.");
      setErrorCode(null);
      return;
    }
    setError(null);
    setErrorCode(null);
    setLoading(true);
    try {
      await requestPasswordReset(trimmed);
      setSent(true);
      showToast("If an active account exists, a reset link has been sent.");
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
        We&apos;ll send a reset link if an active account exists for your email.
      </p>

      {sent ? (
        <div className="ck-alert is-info items-start" role="status">
          <CheckCircle2 size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex flex-col gap-2.5">
            <div>
              <strong>Check your inbox</strong>
              <p className="mt-1 mb-0">
                If an active account exists for <strong>{email.trim()}</strong>, a password reset
                link has been sent. Please check your spam folder if you don&apos;t see it shortly.
              </p>
              <p className="mt-2 mb-0 text-sm opacity-80">
                Didn&apos;t receive an email? Your account may have been deleted or created with
                Google Sign-In.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-0.5">
              <a
                href={createAccountHref}
                className="inline-flex items-center gap-1.5 w-fit rounded-md border border-[#1E3B2B]/25 bg-white px-3 py-1.5 text-sm font-semibold text-[#1E3B2B] hover:bg-[#f6f3ea] transition-colors"
                onClick={(e) => {
                  e.preventDefault();
                  navigate(createAccountHref);
                }}
              >
                <span>Create Account</span>
                <ArrowRight size={14} className="!mt-0" aria-hidden="true" />
              </a>
              <button
                type="button"
                className="auth-inline-link cursor-pointer"
                onClick={() => {
                  setSent(false);
                  setError(null);
                  setErrorCode(null);
                }}
              >
                Try another email
              </button>
            </div>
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

            <button type="submit" className="auth-submit-btn mt-1" disabled={loading}>
              <span>{loading ? "Checking account…" : "Send reset link"}</span>
              <ArrowRight size={16} aria-hidden="true" />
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

export function ResetPasswordPage() {
  const { search, navigate, showToast } = useCart();
  const { verifyResetCode, confirmNewPassword } = useAuth();
  useRevealObserver("reset-password");

  const params = new URLSearchParams(search);
  const urlCode = params.get("oobCode") || "";

  const [oobCode, setOobCode] = useState(urlCode);
  const [targetEmail, setTargetEmail] = useState<string | null>(null);
  const [codeStatus, setCodeStatus] = useState<"idle" | "checking" | "valid" | "invalid">(
    urlCode ? "checking" : "idle"
  );
  const [newPass, setNewPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!urlCode) return;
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
        setErrorCode(typeof code === "string" ? code : null);
        setError(err instanceof Error ? err.message : "This link is invalid or has expired. Please request a new email.");
        setCodeStatus("invalid");
      });
    return () => {
      cancelled = true;
    };
  }, [urlCode, verifyResetCode]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!oobCode.trim()) {
      setError("Paste the reset code from your Firebase reset email or open the link directly.");
      setErrorCode(null);
      return;
    }
    if (newPass.length < 6) {
      setError("New password must be at least 6 characters long.");
      setErrorCode(null);
      return;
    }
    if (newPass !== confirmPass) {
      setError("Passwords do not match.");
      setErrorCode(null);
      return;
    }

    setError(null);
    setErrorCode(null);
    setLoading(true);
    try {
      await confirmNewPassword(oobCode.trim(), newPass);
      setDone(true);
      showToast("Password updated. You can now sign in.");
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      setErrorCode(typeof code === "string" ? code : null);
      setError(err instanceof Error ? err.message : "Could not reset password.");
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
      headline="Set a new password."
      description="Choose a strong password for your DAYMARK coffee account."
      accentFooterLeftLabel="Account Security"
      accentFooterLeftValue="Protected by Firebase Auth"
      accentFooterRight={
        <span className="auth-cup-badge" aria-hidden="true">
          <KeyRound size={18} strokeWidth={1.9} />
        </span>
      }
      footerMode="links"
    >
      <h2 className="auth-card-title">Password reset</h2>
      <p className="auth-card-sub">
        {codeStatus === "checking"
          ? "Checking your reset link…"
          : targetEmail
            ? `Updating credentials for ${targetEmail}`
            : codeStatus === "invalid"
              ? "We couldn't verify this password reset link."
              : "Enter your new password below."}
      </p>

      {done ? (
        <div>
          <div className="ck-alert is-success mb-4" role="status">
            <CheckCircle2 size={18} aria-hidden="true" />
            <span>Your password has been updated successfully.</span>
          </div>
          <button
            type="button"
            className="auth-submit-btn"
            onClick={() => navigate("/login")}
          >
            <span>Sign in with new password</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      ) : codeStatus === "checking" ? (
        <div className="ck-alert is-info" role="status">
          <KeyRound size={18} className="shrink-0" aria-hidden="true" />
          <span>Validating your secure reset link…</span>
        </div>
      ) : codeStatus === "invalid" ? (
        <div>
          <div className="ck-alert is-error mb-5 items-start" role="alert">
            <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error || "This link is invalid or has expired. Please request a new email."}</span>
          </div>
          <div className="ck-fields">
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
              <button
                type="button"
                className="auth-submit-btn"
                onClick={() => navigate("/forgot-password")}
              >
                <span>Request a new reset link</span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="auth-social-btn"
              onClick={() => navigate("/login")}
            >
              <span>Back to sign in</span>
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="ck-alert is-error mb-4" role="alert">
              <AlertCircle size={18} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="ck-fields">
            {!urlCode && (
              <div>
                <label className="ck-label" htmlFor="resetCode">
                  Reset code (oobCode)
                </label>
                <input
                  id="resetCode"
                  type="text"
                  className="ck-input"
                  placeholder="Paste code from reset email"
                  value={oobCode}
                  onChange={(e) => setOobCode(e.target.value)}
                />
              </div>
            )}

            <div>
              <label className="ck-label" htmlFor="resetPass">
                New password
              </label>
              <input
                id="resetPass"
                type="password"
                autoComplete="new-password"
                className="ck-input"
                placeholder="At least 6 characters"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="ck-label" htmlFor="resetConfirm">
                Confirm new password
              </label>
              <input
                id="resetConfirm"
                type="password"
                autoComplete="new-password"
                className="ck-input"
                placeholder="Re-enter new password"
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="auth-submit-btn mt-1" disabled={loading}>
              <span>{loading ? "Updating password…" : "Save new password"}</span>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </form>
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

