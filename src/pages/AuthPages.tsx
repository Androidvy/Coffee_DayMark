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
  const { user, authReady, isAdmin, loginWithEmail, loginWithGoogle } = useAuth();
  useRevealObserver("login");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const requestedRedirect = new URLSearchParams(search).get("redirect") || "";
  const safeAdminRedirect =
    requestedRedirect === "/admin" || requestedRedirect === "/admin/shipping"
      ? requestedRedirect
      : "";

  useEffect(() => {
    if (!authReady || !user) return;
    if (safeAdminRedirect && isAdmin) {
      navigate(safeAdminRedirect);
      return;
    }
    navigate("/account");
  }, [authReady, user, isAdmin, safeAdminRedirect, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError("Enter both your email address and password.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await loginWithEmail(email, password);
      showToast("Signed in to DAYMARK.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setLoading(true);
    try {
      await loginWithGoogle();
      showToast("Signed in with Google.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthSplitFrame
      id="loginPage"
      topActionLabel="Back to shop"
      topActionHref="/shop"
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
      <p className="auth-card-sub">Enter your details below to access your account.</p>

      {error && (
        <div className="ck-alert is-error mb-4" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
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
          href="/signup"
          onClick={(e) => {
            e.preventDefault();
            navigate("/signup");
          }}
        >
          Create an account
        </a>
      </p>
    </AuthSplitFrame>
  );
}

export function SignupPage() {
  const { navigate, showToast, freeShippingLabel } = useCart();
  const { user, signupWithEmail, loginWithGoogle } = useAuth();
  useRevealObserver("signup");

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [preference, setPreference] = useState<"whole-bean" | "ground">("whole-bean");
  const [agreedTerms, setAgreedTerms] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (user) {
      navigate("/account");
    }
  }, [user, navigate]);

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
    setLoading(true);
    try {
      await signupWithEmail(displayName, email, password, preference);
      showToast("Account created! Verification email sent.");
      navigate("/account");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create account.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setLoading(true);
    try {
      try {
        window.localStorage.setItem("daymark-coffee-pref", preference);
      } catch {
        /* storage unavailable */
      }
      await loginWithGoogle();
      showToast("Account ready with Google.");
      navigate("/account");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-up failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthSplitFrame
      id="signupPage"
      topActionLabel="Sign in"
      topActionHref="/login"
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
      <p className="auth-card-sub">Save your grind preferences and manage deliveries effortlessly.</p>

      {error && (
        <div className="ck-alert is-error mb-4" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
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

export function ForgotPasswordPage() {
  const { navigate, showToast } = useCart();
  const { requestPasswordReset } = useAuth();
  useRevealObserver("forgot-password");

  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await requestPasswordReset(email);
      setSent(true);
      showToast("Password reset email sent.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send password reset email.");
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
      <p className="auth-card-sub">We&apos;ll email a reset link right to your inbox.</p>

      {sent ? (
        <div className="ck-alert is-success" role="status">
          <CheckCircle2 size={18} aria-hidden="true" />
          <div>
            <strong>Reset email sent to {email}</strong>
            <p className="mt-1 mb-0">
              Follow the link in your inbox to set a new password, then return to sign in.
            </p>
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
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="auth-submit-btn mt-1" disabled={loading}>
              <span>{loading ? "Sending link…" : "Send reset link"}</span>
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
  const [newPass, setNewPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!urlCode) return;
    verifyResetCode(urlCode)
      .then((emailAddr) => setTargetEmail(emailAddr))
      .catch((err) => setError(err instanceof Error ? err.message : "Invalid reset link."));
  }, [urlCode, verifyResetCode]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!oobCode.trim()) {
      setError("Paste the reset code from your Firebase reset email or open the link directly.");
      return;
    }
    if (newPass.length < 6) {
      setError("New password must be at least 6 characters long.");
      return;
    }
    if (newPass !== confirmPass) {
      setError("Passwords do not match.");
      return;
    }

    setError(null);
    setLoading(true);
    try {
      await confirmNewPassword(oobCode.trim(), newPass);
      setDone(true);
      showToast("Password updated. You can now sign in.");
    } catch (err) {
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
        {targetEmail ? `Updating credentials for ${targetEmail}` : "Enter your new password below."}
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
