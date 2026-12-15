import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { FREE_SHIPPING_LABEL, PRODUCTS } from "../data/products";
import { useCart } from "../context/CartContext";
import { BrandSunIcon } from "./Icons";

type InfoModalKey = "contact" | "privacy" | "terms" | null;

const INFO_CONTENT: Record<Exclude<InfoModalKey, null>, { title: string; paragraphs: string[] }> = {
  contact: {
    title: "Contact Daymark",
    paragraphs: [
      "We roast Monday–Thursday and ship at peak freshness.",
      "For roast and order inquiries, please reach out through our storefront channels or reply to your order confirmation email.",
    ],
  },
  privacy: {
    title: "Privacy",
    paragraphs: [
      "Your shopping bag, newsletter preferences, and demo order confirmation are stored locally in your browser so your selections stay intact while browsing.",
    ],
  },
  terms: {
    title: "Terms",
    paragraphs: [
      "All coffees are sold as 12 oz (340 g) whole bean bags roasted to order in small batches.",
      `Prices are listed in Indian Rupees (INR). Orders ${FREE_SHIPPING_LABEL} qualify for free standard shipping; applicable shipping and taxes are shown at checkout.`,
    ],
  },
};

export function Footer() {
  const { route, navigate } = useCart();
  const [modalKey, setModalKey] = useState<InfoModalKey>(null);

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
              <p className="footer-tagline">
                Small-batch coffee for better mornings. Roasted Monday–Thursday in 12 oz (340 g) whole bean bags.
              </p>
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
                {PRODUCTS.map((product) => (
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

            <nav className="footer-nav-col" aria-label="Support">
              <p className="footer-col-heading">Support</p>
              <ul className="footer-col-list">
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
                {INFO_CONTENT[modalKey].title}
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
              {INFO_CONTENT[modalKey].paragraphs.map((text, idx) => (
                <p key={idx}>{text}</p>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
