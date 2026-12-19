import { FormEvent, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { subscribeNewsletterFirestore } from "../services/firebaseStore";
import { buildAuthRouteUrl } from "../utils/authRedirect";
import { ArrowRightIcon } from "./Icons";

const NEWSLETTER_KEY = "daymark-newsletter-email";

export function NewsletterSection() {
  const { showToast, navigate } = useCart();
  const { user, isVerified, loginWithGoogle } = useAuth();
  const [email, setEmail] = useState("");
  const [savedEmail, setSavedEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user?.email && !email) {
      setEmail(user.email);
    }
  }, [user?.email, email]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(NEWSLETTER_KEY);
      if (stored) setSavedEmail(stored);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = email.trim();
    if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      setError("Enter a valid email address.");
      showToast("Enter a valid email address.");
      return;
    }

    if (!user || !isVerified) {
      setError("Please sign in with Google or a verified DAYMARK account to save your roast list subscription.");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      await subscribeNewsletterFirestore(user.uid, cleaned);
      try {
        window.localStorage.setItem(NEWSLETTER_KEY, cleaned);
      } catch {
        /* storage unavailable */
      }
      setSavedEmail(cleaned);
      setEmail("");
      showToast("You are subscribed to DAYMARK roast notes.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save subscription.";
      setError(msg);
      showToast(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSubscribe = async () => {
    try {
      const signedIn = await loginWithGoogle();
      const targetEmail = (email.trim() || signedIn.email || "").trim();
      if (signedIn.uid && targetEmail) {
        await subscribeNewsletterFirestore(signedIn.uid, targetEmail);
        setSavedEmail(targetEmail);
        setError(null);
        showToast("Subscribed to DAYMARK roast notes.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    }
  };

  const handleReset = () => {
    try {
      window.localStorage.removeItem(NEWSLETTER_KEY);
    } catch {
      /* storage unavailable */
    }
    setSavedEmail(null);
    setError(null);
    showToast("Email preference updated.");
  };

  return (
    <section className="newsletter-section" id="newsletter" aria-labelledby="newsletterTitle">
      <div className="dm-container">
        <div className="newsletter-box reveal">
          <div>
            <p className="eyebrow eyebrow-muted">Newsletter</p>
            <h2 className="newsletter-title" id="newsletterTitle">
              Fresh roasts, straight to your inbox.
            </h2>
            <p className="newsletter-copy">
              Receive Monday–Thursday roast alerts, harvest dispatches, and simple pour-over recipes. No noise, unsubscribe anytime.
            </p>
          </div>

          <div className="newsletter-form-wrap">
            {savedEmail ? (
              <div className="newsletter-success" role="status" aria-live="polite">
                <p className="newsletter-success-title">You&apos;re on the roast list.</p>
                <p className="newsletter-success-text">
                  Confirmed for <strong>{savedEmail}</strong>. Look out for our next Monday–Thursday roast dispatch.
                </p>
                <button type="button" className="newsletter-change-btn" onClick={handleReset}>
                  Use another email
                </button>
              </div>
            ) : (
              <form className="newsletter-form" onSubmit={handleSubmit} noValidate>
                <label className="sr-only" htmlFor="newsletterEmail">
                  Email address
                </label>
                <div className="newsletter-input-row">
                  <input
                    id="newsletterEmail"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? "newsletterError" : undefined}
                    className={`ck-input newsletter-input${error ? " is-invalid" : ""}`}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                  />
                  <button
                    type="submit"
                    className="btn-pill btn-pill-dark newsletter-submit whitespace-nowrap shrink-0"
                    disabled={submitting}
                  >
                    {submitting ? "Saving…" : "Subscribe"}
                    <ArrowRightIcon />
                  </button>
                </div>
                {error && (
                  <div id="newsletterError" className="ck-error" role="alert">
                    <p className="mb-1">{error}</p>
                    {!user && (
                      <div className="flex flex-wrap gap-3 mt-1">
                        <button
                          type="button"
                          className="newsletter-change-btn"
                          onClick={handleGoogleSubscribe}
                        >
                          Continue with Google &amp; subscribe
                        </button>
                        <button
                          type="button"
                          className="newsletter-change-btn"
                          onClick={() =>
                            navigate(
                              buildAuthRouteUrl(
                                "login",
                                `${window.location.pathname}${window.location.search}#newsletter`
                              )
                            )
                          }
                        >
                          Sign in
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
