import { useCallback, useEffect, useRef, useState } from "react";
import splashCoffeeImg from "../assets/images/daymark_splash_coffee_1797213762741.jpg";
import { ResilientImage } from "./ResilientImage";

interface SplashScreenProps {
  onComplete: () => void;
}

export function SplashScreen({ onComplete }: SplashScreenProps) {
  const [leaving, setLeaving] = useState(false);
  const finishedRef = useRef(false);

  const dismiss = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setLeaving(true);
    window.setTimeout(() => {
      onComplete();
    }, 420);
  }, [onComplete]);

  useEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reduceMotion ? 700 : 1700;
    const timer = window.setTimeout(dismiss, duration);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKeyDown);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [dismiss]);

  return (
    <div
      className={`splash-screen${leaving ? " is-leaving" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="DAYMARK welcome screen"
    >
      <ResilientImage
        src={splashCoffeeImg}
        fallbackSrc="/images/hero-coffee.svg"
        alt="Freshly brewed specialty espresso in warm morning sunlight"
        className="splash-bg"
        loading="eager"
        fetchPriority="high"
        referrerPolicy="no-referrer"
      />
      <div className="splash-scrim" aria-hidden="true" />

      <div className="splash-content">
        <p className="splash-eyebrow">Small-Batch Specialty Coffee</p>

        <div className="splash-logo">
          <svg className="splash-sun" viewBox="0 0 32 20" aria-hidden="true">
            <path
              d="M2 18h28M8 15l3-4M16 11V4M24 15l-3-4M4 11l4 1M28 11l-4 1M10 9l2 2M22 9l-2 2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
          </svg>
          <span className="splash-wordmark">DAYMARK</span>
        </div>

        <p className="splash-tagline">Better days start here.</p>

        <div className="splash-loader" aria-label="Loading homepage">
          <div className="splash-track">
            <div className="splash-fill" />
          </div>
          <p className="splash-status">Roasting in small batches</p>
        </div>

        <button type="button" className="splash-skip" onClick={dismiss}>
          Enter store
        </button>
      </div>
    </div>
  );
}
