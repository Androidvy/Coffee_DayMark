import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import { FREE_SHIPPING_LABEL } from "../data/products";
import { useCart } from "../context/CartContext";
import { BagIcon, BrandSunIcon } from "./Icons";

export function Header() {
  const { route, navigate, itemCount, openDrawer, bumpKey } = useCart();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const isShopActive = route === "/shop" || route === "/product";
  const isApproachActive = route === "/approach";
  const isBagActive = route === "/cart";

  const go = (to: string) => {
    setMenuOpen(false);
    navigate(to);
  };

  return (
    <>
      <div className="announcement-bar">
        <a
          href="/pages/shipping"
          className="announcement-link"
          onClick={(e) => {
            e.preventDefault();
            go("/pages/shipping");
          }}
        >
          FREE SHIPPING ON ORDERS {FREE_SHIPPING_LABEL} · ROASTED MONDAY–THURSDAY
        </a>
      </div>

      <header className={`site-header${scrolled ? " is-scrolled" : ""}`}>
        <nav className="dm-container dm-nav" aria-label="Main navigation">
          <a
            className="brand-logo whitespace-nowrap shrink-0"
            href={route === "/" ? "#home" : "/"}
            aria-label="DAYMARK home"
            onClick={(e) => {
              e.preventDefault();
              go(route === "/" ? "/#home" : "/");
            }}
          >
            <BrandSunIcon />
            DAYMARK
          </a>

          <div className="dm-nav-mobile-actions">
            <button
              key={`mobile-${bumpKey}`}
              className={`bag-link bag-link-mobile${bumpKey > 0 ? " bump" : ""}${isBagActive ? " is-current" : ""}`}
              type="button"
              aria-label={`Open shopping bag, ${itemCount} items`}
              onClick={() => {
                setMenuOpen(false);
                openDrawer();
              }}
            >
              <BagIcon />
              <span className="tabular-nums">({itemCount})</span>
            </button>

            <button
              className="dm-nav-toggle"
              type="button"
              aria-expanded={menuOpen}
              aria-controls="mainNav"
              aria-label={menuOpen ? "Close navigation" : "Open navigation"}
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? <X size={24} strokeWidth={2} /> : <Menu size={24} strokeWidth={2} />}
            </button>
          </div>

          <div className={`dm-nav-collapse${menuOpen ? " is-open" : ""}`} id="mainNav">
            <ul className="dm-nav-links">
              <li>
                <a
                  className={`nav-link-custom whitespace-nowrap shrink-0${isShopActive ? " is-current" : ""}`}
                  href="/shop"
                  aria-current={isShopActive ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    go("/shop");
                  }}
                >
                  Shop coffee
                </a>
              </li>
              <li>
                <a
                  className={`nav-link-custom whitespace-nowrap shrink-0${isApproachActive ? " is-current" : ""}`}
                  href="/approach"
                  aria-current={isApproachActive ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    go("/approach");
                  }}
                >
                  Our approach
                </a>
              </li>
            </ul>

            <button
              key={bumpKey}
              className={`bag-link bag-link-desktop whitespace-nowrap shrink-0${bumpKey > 0 ? " bump" : ""}${isBagActive ? " is-current" : ""}`}
              type="button"
              aria-label="Open shopping bag"
              aria-current={isBagActive ? "page" : undefined}
              onClick={() => {
                setMenuOpen(false);
                openDrawer();
              }}
            >
              <BagIcon />
              <span className="tabular-nums">Bag ({itemCount})</span>
            </button>
          </div>
        </nav>
      </header>
    </>
  );
}
