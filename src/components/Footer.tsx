import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { BrandSunIcon } from "./Icons";

type InfoModalKey = "contact" | "privacy" | "terms" | null;

export function Footer() {
  const { route, navigate, products, siteContent, freeShippingLabel } = useCart();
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
              <p className="footer-tagline">{siteContent.footerTagline}</p>
            </div>

            <nav className="footer-nav-col" aria-label="Shop coffees">
              <p className="footer-col-heading">Shop</p>
              <ul className="footer-col-list">
                <li>
                  <a
                    href="/shop"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/shop");
                    }}
                  >
                    Shop all coffee
                  </a>
                </li>
                {products.map((product) => (
                  <li key={product.id}>
                    <a
                      href={`/product?id=${product.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(`/product?id=${product.id}`);
                      }}
                    >
                      {product.name}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>

            <nav className="footer-nav-col" aria-label="About Daymark">
              <p className="footer-col-heading">Craft &amp; Care</p>
              <ul className="footer-col-list">
                <li>
                  <a
                    href="/approach"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/approach");
                    }}
                  >
                    Our approach
                  </a>
                </li>
                <li>
                  <a
                    href="/approach#roasting"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/approach#roasting");
                    }}
                  >
                    Small-batch roasting
                  </a>
                </li>
                <li>
                  <a
                    href="/approach#sourcing"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/approach#sourcing");
                    }}
                  >
                    Responsibly sourced
                  </a>
                </li>
                <li>
                  <a
                    href="/pages/shipping"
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

            <nav className="footer-nav-col" aria-label="Account & Support">
              <p className="footer-col-heading">Account &amp; Support</p>
              <ul className="footer-col-list">
                <li>
                  <a
                    href={user ? "/account" : "/login"}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(user ? "/account" : "/login");
                    }}
                  >
                    {user ? "My account & orders" : "Sign in / Register"}
                  </a>
                </li>
                <li>
                  <a
                    href="/cart"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/cart");
                    }}
                  >
                    Shopping bag
                  </a>
                </li>
                <li>
                  <button type="button" onClick={() => setModalKey("contact")}>
                    Contact
                  </button>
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
              </ul>
            </nav>
          </div>

          <hr className="footer-divider" />

          <div className="footer-legal">
            <span>&copy; {currentYear} Daymark Coffee. All rights reserved.</span>
            <span>
              <button type="button" onClick={() => setModalKey("privacy")}>
                Privacy
              </button>
              <span className="mx-1"> / </span>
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
