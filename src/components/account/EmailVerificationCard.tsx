import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Mail,
  MapPin,
  Package,
  RefreshCw,
  Send,
  Truck,
} from "lucide-react";

const COOLDOWN_SECONDS = 60;

function getCooldownStorageKey(uid: string): string {
  return `dm_verify_resend_until_${uid}`;
}

function readRemainingCooldown(uid: string): number {
  try {
    const raw = window.sessionStorage.getItem(getCooldownStorageKey(uid));
    if (!raw) return 0;
    const until = Number(raw);
    if (!Number.isFinite(until)) return 0;
    return Math.max(0, Math.ceil((until - Date.now()) / 1000));
  } catch {
    return 0;
  }
}

function saveCooldownUntil(uid: string, seconds: number): void {
  try {
    window.sessionStorage.setItem(
      getCooldownStorageKey(uid),
      String(Date.now() + seconds * 1000)
    );
  } catch {
    /* sessionStorage unavailable */
  }
}

interface EmailVerificationCardProps {
  uid: string;
  email: string;
  onResend: () => Promise<void>;
  onRefreshStatus: () => Promise<boolean>;
  onGoogleSignIn: () => Promise<void>;
  onShowToast: (msg: string) => void;
}

export function EmailVerificationCard({
  uid,
  email,
  onResend,
  onRefreshStatus,
  onGoogleSignIn,
  onShowToast,
}: EmailVerificationCardProps) {
  const [sending, setSending] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number>(() => readRemainingCooldown(uid));
  const [checking, setChecking] = useState(false);
  const [checkNotice, setCheckNotice] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [sentAnimKey, setSentAnimKey] = useState(0);

  // Keep cooldown synchronized if uid changes
  useEffect(() => {
    const rem = readRemainingCooldown(uid);
    setCooldownSec(rem);
    if (rem > 0) setEmailSent(true);
  }, [uid]);

  // Countdown tick for resend cooldown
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

  const handleResend = async () => {
    if (sending || cooldownSec > 0) return;
    setSending(true);
    setSendError(null);
    setCheckNotice(null);
    try {
      await onResend();
      setEmailSent(true);
      setSentAnimKey((k) => k + 1);
      setCooldownSec(COOLDOWN_SECONDS);
      saveCooldownUntil(uid, COOLDOWN_SECONDS);
      onShowToast("Verification email sent.");
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "We couldn't send the verification email right now. Please try again.";
      setSendError(msg);
      onShowToast(msg);
    } finally {
      setSending(false);
    }
  };

  const handleRefresh = async () => {
    if (checking) return;
    setChecking(true);
    setCheckNotice(null);
    setSendError(null);
    try {
      const verified = await onRefreshStatus();
      if (!verified) {
        setCheckNotice(
          "Your email isn't verified yet. Click the link in your inbox (or check Spam/Promotions), then refresh again."
        );
        onShowToast("Still waiting for email verification.");
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Could not check verification status right now. Please try again.";
      setSendError(msg);
    } finally {
      setChecking(false);
    }
  };

  const handleGoogle = async () => {
    if (googleBusy) return;
    setGoogleBusy(true);
    setSendError(null);
    setCheckNotice(null);
    try {
      await onGoogleSignIn();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Google sign-in could not be completed. Please try again.";
      setSendError(msg);
      onShowToast(msg);
    } finally {
      setGoogleBusy(false);
    }
  };

  const visualState = sending ? "is-sending" : emailSent ? "is-sent" : "is-idle";

  return (
    <section
      className={`acct-verify-card ${visualState}`}
      aria-labelledby="acct-verify-heading"
    >
      <div className="acct-verify-grid">
        {/* Primary verification column */}
        <div className="acct-verify-main">
          <div className="acct-verify-top">
            <div
              key={emailSent ? `sent-${sentAnimKey}` : sending ? "sending" : "idle"}
              className={`acct-mail-stage ${visualState}`}
              aria-hidden="true"
            >
              <span className="acct-mail-halo" />
              <svg
                className="acct-mail-svg"
                viewBox="0 0 88 88"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                {/* Rising letter sheet (visible in sent state) */}
                <g className="acct-mail-letter">
                  <rect
                    x="22"
                    y="20"
                    width="44"
                    height="36"
                    rx="4"
                    fill="#FFFDF9"
                    stroke="#26231B"
                    strokeWidth="2"
                  />
                  <line
                    x1="31"
                    y1="30"
                    x2="57"
                    y2="30"
                    stroke="#1E352A"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                  <line
                    x1="31"
                    y1="37"
                    x2="50"
                    y2="37"
                    stroke="#C7BCA6"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <circle cx="55" cy="37" r="2.2" fill="#F9CB55" />
                </g>

                {/* Back flap */}
                <path
                  className="acct-mail-flap"
                  d="M16 38L44 19L72 38V62C72 64.7614 69.7614 67 67 67H21C18.2386 67 16 64.7614 16 62V38Z"
                  fill="#F3EBDA"
                  stroke="#26231B"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />

                {/* Envelope front pocket */}
                <path
                  d="M16 39L41.4 55.6C42.98 56.63 45.02 56.63 46.6 55.6L72 39V62C72 64.7614 69.7614 67 67 67H21C18.2386 67 16 64.7614 16 62V39Z"
                  fill="#FFFDF9"
                  stroke="#26231B"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />

                {/* Subtle bottom fold creases */}
                <path
                  d="M18 65L35 51.5"
                  stroke="#D8CEBA"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <path
                  d="M70 65L53 51.5"
                  stroke="#D8CEBA"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />

                {/* Top seal flap when idle/sending */}
                <path
                  className="acct-mail-topflap"
                  d="M16 38L41.6 53.5C43.08 54.4 44.92 54.4 46.4 53.5L72 38"
                  stroke="#26231B"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Golden coffee stamp accent */}
                <circle
                  className="acct-mail-stamp"
                  cx="44"
                  cy="52"
                  r="5.5"
                  fill="#F9CB55"
                  stroke="#26231B"
                  strokeWidth="1.75"
                />
              </svg>

              {/* Success checkmark seal in sent state */}
              {emailSent && !sending && (
                <span className="acct-mail-sent-badge">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      className="acct-draw-check"
                      d="M5.5 12.5L9.8 16.8L18.5 7.8"
                      stroke="currentColor"
                      strokeWidth="2.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              )}
            </div>

            <div className="acct-verify-status-row" aria-live="polite">
              {sending ? (
                <span className="acct-status-badge is-sending">
                  <Loader2 size={13} className="acct-spin" aria-hidden="true" />
                  <span>Sending email…</span>
                </span>
              ) : emailSent ? (
                <span className="acct-status-badge is-verified">
                  <CheckCircle2 size={13} aria-hidden="true" />
                  <span>Email sent · Awaiting verification</span>
                </span>
              ) : (
                <span className="acct-status-badge is-pending">
                  <Clock size={13} aria-hidden="true" />
                  <span>Verification pending</span>
                </span>
              )}
            </div>
          </div>

          <div
            key={emailSent ? `copy-sent-${sentAnimKey}` : "copy-idle"}
            className="acct-verify-copy"
          >
            <h2 id="acct-verify-heading" className="acct-verify-title">
              {emailSent
                ? "Verification email sent successfully!"
                : "Verify your email address"}
            </h2>
            <p className="acct-verify-desc">
              {emailSent ? (
                <>
                  We&apos;ve sent a verification link to{" "}
                  <strong className="acct-verify-email-strong">{email}</strong>. Please check
                  your inbox and verify your email address.
                </>
              ) : (
                <>
                  Confirm your email address to unlock your order history, live delivery
                  tracking, and saved addresses.
                </>
              )}
            </p>
          </div>

          {/* Clear email readout bar */}
          <div className="acct-verify-email-bar">
            <span className="acct-verify-email-icon" aria-hidden="true">
              <Mail size={16} />
            </span>
            <div className="acct-verify-email-meta">
              <span className="acct-verify-email-label">Verification link sent to</span>
              <span className="acct-verify-email-value">{email}</span>
            </div>
            {emailSent && (
              <span className="acct-verify-sent-tag">Sent</span>
            )}
          </div>

          {/* Inline feedback / real Firebase error */}
          {sendError && (
            <div className="acct-verify-alert is-error" role="alert">
              <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{sendError}</span>
            </div>
          )}

          {checkNotice && !sendError && (
            <div className="acct-verify-alert is-info" role="status">
              <Clock size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{checkNotice}</span>
            </div>
          )}

          {/* Action buttons */}
          <div className="acct-verify-actions">
            {emailSent ? (
              <>
                <a
                  href="https://mail.google.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="acct-btn acct-btn-primary acct-btn-lg whitespace-nowrap shrink-0"
                >
                  <Mail size={16} aria-hidden="true" />
                  <span>Open Gmail</span>
                  <ExternalLink size={14} aria-hidden="true" />
                </a>

                <button
                  type="button"
                  className="acct-btn acct-btn-outline acct-btn-lg whitespace-nowrap shrink-0"
                  disabled={checking}
                  onClick={() => void handleRefresh()}
                >
                  <RefreshCw
                    size={15}
                    className={checking ? "acct-spin" : undefined}
                    aria-hidden="true"
                  />
                  <span>{checking ? "Checking…" : "I've verified — Refresh"}</span>
                </button>

                <button
                  type="button"
                  className="acct-btn acct-btn-ghost acct-btn-lg whitespace-nowrap shrink-0"
                  disabled={sending || cooldownSec > 0}
                  onClick={() => void handleResend()}
                >
                  {sending ? (
                    <>
                      <Loader2 size={15} className="acct-spin" aria-hidden="true" />
                      <span>Sending…</span>
                    </>
                  ) : cooldownSec > 0 ? (
                    <span className="tabular-nums">Resend email ({cooldownSec}s)</span>
                  ) : (
                    <>
                      <Send size={14} aria-hidden="true" />
                      <span>Resend email</span>
                    </>
                  )}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="acct-btn acct-btn-primary acct-btn-lg whitespace-nowrap shrink-0"
                  disabled={sending || cooldownSec > 0}
                  onClick={() => void handleResend()}
                >
                  {sending ? (
                    <>
                      <Loader2 size={15} className="acct-spin" aria-hidden="true" />
                      <span>Sending email…</span>
                    </>
                  ) : cooldownSec > 0 ? (
                    <span className="tabular-nums">Resend email ({cooldownSec}s)</span>
                  ) : (
                    <>
                      <Send size={15} aria-hidden="true" />
                      <span>Resend email</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  className="acct-btn acct-btn-outline acct-btn-lg whitespace-nowrap shrink-0"
                  disabled={checking}
                  onClick={() => void handleRefresh()}
                >
                  <RefreshCw
                    size={15}
                    className={checking ? "acct-spin" : undefined}
                    aria-hidden="true"
                  />
                  <span>{checking ? "Checking…" : "I've verified — Refresh"}</span>
                </button>
              </>
            )}
          </div>

          {/* Instant Google verification divider */}
          <div className="acct-verify-divider" role="presentation">
            <span>or verify instantly</span>
          </div>

          <button
            type="button"
            className="acct-google-btn"
            disabled={googleBusy}
            onClick={() => void handleGoogle()}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46c-.28 1.5-1.12 2.77-2.39 3.62v3.01h3.87c2.26-2.08 3.58-5.15 3.58-8.84z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.87-3.01c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.27 14.28a7.17 7.17 0 0 1 0-4.56V6.61H1.27a12 12 0 0 0 0 10.78l4-3.11z"
              />
              <path
                fill="#EA4335"
                d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.61l4 3.11c.95-2.85 3.6-4.95 6.73-4.95z"
              />
            </svg>
            <span>{googleBusy ? "Connecting to Google…" : "Continue with Google"}</span>
          </button>
        </div>

        {/* Companion benefits column */}
        <aside className="acct-verify-aside" aria-label="Included with a verified account">
          <p className="acct-verify-aside-kicker">What unlocks next</p>
          <h3 className="acct-verify-aside-title">
            Your complete DAYMARK experience
          </h3>

          <ul className="acct-verify-perks">
            <li className="acct-verify-perk">
              <span className="acct-verify-perk-icon" aria-hidden="true">
                <Package size={18} />
              </span>
              <div>
                <p className="acct-verify-perk-title">Order history &amp; receipts</p>
                <p className="acct-verify-perk-desc">
                  Review every roast you&apos;ve ordered and keep payment details organized.
                </p>
              </div>
            </li>

            <li className="acct-verify-perk">
              <span className="acct-verify-perk-icon" aria-hidden="true">
                <Truck size={18} />
              </span>
              <div>
                <p className="acct-verify-perk-title">Live delivery tracking</p>
                <p className="acct-verify-perk-desc">
                  Follow each small-batch shipment from our roastery straight to your door.
                </p>
              </div>
            </li>

            <li className="acct-verify-perk">
              <span className="acct-verify-perk-icon" aria-hidden="true">
                <MapPin size={18} />
              </span>
              <div>
                <p className="acct-verify-perk-title">Saved addresses &amp; preferences</p>
                <p className="acct-verify-perk-desc">
                  Check out faster with saved delivery spots and your favorite grind.
                </p>
              </div>
            </li>
          </ul>

          <p className="acct-verify-tip">
            Can&apos;t find the email? Check your Spam or Promotions folder for a message from
            Firebase / DAYMARK. Verification updates automatically once you confirm.
          </p>
        </aside>
      </div>
    </section>
  );
}
