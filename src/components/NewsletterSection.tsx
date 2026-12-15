import { FormEvent, useEffect, useState } from "react";
import { useCart } from "../context/CartContext";
import { ArrowRightIcon } from "./Icons";

const NEWSLETTER_KEY = "daymark-newsletter-email";

export function NewsletterSection() {
  const { showToast } = useCart();
  const [email, setEmail] = useState("");
  const [savedEmail, setSavedEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(NEWSLETTER_KEY);
      if (stored) setSavedEmail(stored);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = email.trim();
    if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      setError("Enter a valid email address.");
      showToast("Enter a valid email address.");
      return;
    }

    setError(null);
    try {
      window.localStorage.setItem(NEWSLETTER_KEY, cleaned);
    } catch {
      /* storage unavailable */
    }
    setSavedEmail(cleaned);
    setEmail("");
    showToast("You are subscribed to DAYMARK roast notes.");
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
                  >
                    Subscribe
                    <ArrowRightIcon />
                  </button>
                </div>
                {error && (
                  <span id="newsletterError" className="ck-error" role="alert">
                    {error}
                  </span>
                )}
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
