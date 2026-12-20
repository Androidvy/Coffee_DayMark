import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { BrandSunIcon } from "./Icons";
import { prefetchRoute } from "../utils/routePrefetch";

type InfoModalKey = "contact" | "privacy" | "terms" | null;

export function Footer() {
  const { route, navigate, siteContent, freeShippingLabel } = useCart();
  const { user } = useAuth();
  const [modalKey, setModalKey] = useState<InfoModalKey>(null);

  const infoContent: Record<Exclude<InfoModalKey, null>, { title: string; paragraphs: string[] }> = {
    contact: {
      title: "Contact Daymark",
      paragraphs: [
        siteContent.roastScheduleNote,
        "For roast and order inquiries, please reach out through your DAYMARK account orders panel or reply to your order confirmation email.",
      ],
    },
    privacy: {
      title: "Privacy",
      paragraphs: [
        "Your customer profile, saved addresses, and orders are securely stored in Google Cloud Firestore and restricted strictly to your authenticated account.",
      ],
    },
    terms: {
      title: "Terms",
      paragraphs: [
        "All coffees are sold as small-batch whole bean bags roasted to order.",
        `Prices are listed in Indian Rupees (INR). Orders ${freeShippingLabel} qualify for free standard shipping; dynamic zone and weight charges are shown at checkout.`,
      ],
    },
  };

  useEffect(() => {
    if (!modalKey) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalKey(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [modalKey]);

  const currentYear = new Date().getFullYear();

  return (
    <>
      <footer className="site-footer">
        <div className="dm-container">
          <div className="footer-grid">
            <div className="footer-brand-col">
              <a
                className="brand-logo brand-logo-light whitespace-nowrap"
                href={route === "/" ? "#home" : "/"}
                aria-label="DAYMARK home"
                onClick={(e) => {
                  e.preventDefault();
                  navigate(route === "/" ? "/#home" : "/");
                }}
              >
                <BrandSunIcon />
                DAYMARK
              </a>
              <p className="footer-tagline">Small-batch coffee for better mornings.</p>
            </div>

            <nav className="footer-nav-col" aria-label="Explore">
              <p className="footer-col-heading">Explore</p>
              <ul className="footer-col-list">
                <li>
                  <a
                    href="/shop"
                    onMouseEnter={() => prefetchRoute("/shop")}
                    onFocus={() => prefetchRoute("/shop")}
                    onTouchStart={() => prefetchRoute("/shop")}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/shop");
                    }}
                  >
                    Shop all coffee
                  </a>
                </li>
                <li>
                  <a
                    href="/approach"
                    onMouseEnter={() => prefetchRoute("/approach")}
                    onFocus={() => prefetchRoute("/approach")}
                    onTouchStart={() => prefetchRoute("/approach")}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/approach");
                    }}
                  >
                    Our approach
                  </a>
                </li>
                <li>
                  <button type="button" onClick={() => setModalKey("contact")}>
                    Contact
                  </button>
                </li>
              </ul>
            </nav>

            <nav className="footer-nav-col" aria-label="Support">
              <p className="footer-col-heading">Support</p>
              <ul className="footer-col-list">
                <li>
                  <a
                    href={user ? "/account" : "/login"}
                    onMouseEnter={() => prefetchRoute(user ? "/account" : "/login")}
                    onFocus={() => prefetchRoute(user ? "/account" : "/login")}
                    onTouchStart={() => prefetchRoute(user ? "/account" : "/login")}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(user ? "/account" : "/login");
                    }}
                  >
                    My account &amp; orders
                  </a>
                </li>
                <li>
                  <button type="button" onClick={() => setModalKey("privacy")}>
                    Privacy policy
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => setModalKey("terms")}>
                    Terms of use
                  </button>
                </li>
                <li>
                  <a
                    href="/pages/shipping"
                    onMouseEnter={() => prefetchRoute("/pages/shipping")}
                    onFocus={() => prefetchRoute("/pages/shipping")}
                    onTouchStart={() => prefetchRoute("/pages/shipping")}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/pages/shipping");
                    }}
                  >
                    Shipping &amp; returns
                  </a>
                </li>
              </ul>
            </nav>
          </div>

          <hr className="footer-divider" />

          <div className="footer-legal">
            <span>&copy; {currentYear} Daymark Coffee. All rights reserved.</span>
            <span className="footer-legal-links">
              <button type="button" onClick={() => setModalKey("privacy")}>
                Privacy
              </button>
              <span aria-hidden="true">/</span>
              <button type="button" onClick={() => setModalKey("terms")}>
                Terms
              </button>
            </span>
          </div>
        </div>
      </footer>

      {modalKey && (
        <div
          className="dm-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="infoModalTitle"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalKey(null);
          }}
        >
          <div className="dm-modal">
            <div className="dm-modal-head">
              <h2 className="dm-modal-title" id="infoModalTitle">
                {infoContent[modalKey].title}
              </h2>
              <button
                type="button"
                className="drawer-close"
                aria-label="Close dialog"
                onClick={() => setModalKey(null)}
              >
                <X size={20} />
              </button>
            </div>
            <div className="dm-modal-body">
              {infoContent[modalKey].paragraphs.map((text, idx) => (
                <p key={idx}>{text}</p>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
