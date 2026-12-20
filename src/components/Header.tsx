import { useEffect, useState } from "react";
import { Menu, ShieldCheck, UserRound, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { ArrowRightIcon, BagIcon, BrandSunIcon } from "./Icons";
import { prefetchRoute } from "../utils/routePrefetch";

export function Header() {
  const { route, navigate, itemCount, openDrawer, bumpKey, siteContent } = useCart();
  const { user, isAdmin, profile } = useAuth();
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
    const prevOverflow = document.body.style.overflow;
    if (window.innerWidth < 992) {
      document.body.style.overflow = "hidden";
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    const onResize = () => {
      if (window.innerWidth >= 992) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [menuOpen]);

  const isShopActive = route === "/shop" || route === "/product";
  const isApproachActive = route === "/approach";
  const isBagActive = route === "/cart";
  const isAccountActive =
    route === "/account" ||
    route === "/login" ||
    route === "/signup" ||
    route === "/forgot-password" ||
    route === "/reset-password";
  const isAdminActive = route === "/admin" || route === "/admin/shipping";

  const accountLabel = user
    ? profile?.displayName?.split(" ")[0] || user.displayName?.split(" ")[0] || "Account"
    : "Sign in";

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
          onMouseEnter={() => prefetchRoute("/pages/shipping")}
          onFocus={() => prefetchRoute("/pages/shipping")}
          onTouchStart={() => prefetchRoute("/pages/shipping")}
          onClick={(e) => {
            e.preventDefault();
            go("/pages/shipping");
          }}
        >
          {siteContent.announcementText}
        </a>
      </div>

      {menuOpen && (
        <div
          className="dm-nav-backdrop"
          aria-hidden="true"
          onClick={() => setMenuOpen(false)}
        />
      )}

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
            <a
              href={user ? "/account" : "/login"}
              className={`bag-link whitespace-nowrap shrink-0${isAccountActive ? " is-current" : ""}`}
              aria-label={user ? "Customer account" : "Sign in"}
              onMouseEnter={() => prefetchRoute(user ? "/account" : "/login")}
              onFocus={() => prefetchRoute(user ? "/account" : "/login")}
              onTouchStart={() => prefetchRoute(user ? "/account" : "/login")}
              onClick={(e) => {
                e.preventDefault();
                go(user ? "/account" : "/login");
              }}
            >
              <UserRound size={17} strokeWidth={1.9} aria-hidden="true" />
            </a>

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
              <span
                key={`mc-${itemCount}-${bumpKey}`}
                className={`tabular-nums bag-count-label${bumpKey > 0 ? " is-popping" : ""}`}
              >
                ({itemCount})
              </span>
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
                  onMouseEnter={() => prefetchRoute("/shop")}
                  onFocus={() => prefetchRoute("/shop")}
                  onTouchStart={() => prefetchRoute("/shop")}
                  onClick={(e) => {
                    e.preventDefault();
                    go("/shop");
                  }}
                >
                  <span>Shop coffee</span>
                  <span className="nav-mobile-chevron" aria-hidden="true">
                    <ArrowRightIcon />
                  </span>
                </a>
              </li>
              <li>
                <a
                  className={`nav-link-custom whitespace-nowrap shrink-0${isApproachActive ? " is-current" : ""}`}
                  href="/approach"
                  aria-current={isApproachActive ? "page" : undefined}
                  onMouseEnter={() => prefetchRoute("/approach")}
                  onFocus={() => prefetchRoute("/approach")}
                  onTouchStart={() => prefetchRoute("/approach")}
                  onClick={(e) => {
                    e.preventDefault();
                    go("/approach");
                  }}
                >
                  <span>Our approach</span>
                  <span className="nav-mobile-chevron" aria-hidden="true">
                    <ArrowRightIcon />
                  </span>
                </a>
              </li>
            </ul>

            <div className="dm-nav-mobile-footer">
              <div className="dm-mobile-account-actions">
                <a
                  href={user ? "/account" : "/login"}
                  className="btn-pill btn-pill-outline w-full justify-center"
                  onClick={(e) => {
                    e.preventDefault();
                    go(user ? "/account" : "/login");
                  }}
                >
                  <UserRound size={16} aria-hidden="true" />
                  <span>{user ? "My account" : "Sign in"}</span>
                </a>
                {isAdmin && (
                  <a
                    href="/admin"
                    className="btn-pill btn-pill-outline w-full justify-center"
                    onClick={(e) => {
                      e.preventDefault();
                      go("/admin");
                    }}
                  >
                    <ShieldCheck size={16} aria-hidden="true" />
                    <span>Admin dashboard</span>
                  </a>
                )}
              </div>
              <button
                type="button"
                className="btn-pill btn-pill-dark w-full justify-center mt-2"
                onClick={() => {
                  setMenuOpen(false);
                  openDrawer();
                }}
              >
                <BagIcon />
                <span className="tabular-nums">Open bag ({itemCount})</span>
              </button>
            </div>

            <div className="dm-nav-desktop-actions">
              {isAdmin && (
                <a
                  href="/admin"
                  className={`bag-link whitespace-nowrap shrink-0${isAdminActive ? " is-current" : ""}`}
                  aria-current={isAdminActive ? "page" : undefined}
                  onMouseEnter={() => prefetchRoute("/admin")}
                  onFocus={() => prefetchRoute("/admin")}
                  onTouchStart={() => prefetchRoute("/admin")}
                  onClick={(e) => {
                    e.preventDefault();
                    go("/admin");
                  }}
                >
                  <ShieldCheck size={16} strokeWidth={1.9} aria-hidden="true" />
                  <span>Admin</span>
                </a>
              )}

              <a
                href={user ? "/account" : "/login"}
                className={`bag-link whitespace-nowrap shrink-0${isAccountActive ? " is-current" : ""}`}
                aria-current={isAccountActive ? "page" : undefined}
                onMouseEnter={() => prefetchRoute(user ? "/account" : "/login")}
                onFocus={() => prefetchRoute(user ? "/account" : "/login")}
                onTouchStart={() => prefetchRoute(user ? "/account" : "/login")}
                onClick={(e) => {
                  e.preventDefault();
                  go(user ? "/account" : "/login");
                }}
              >
                <UserRound size={16} strokeWidth={1.9} aria-hidden="true" />
                <span>{accountLabel}</span>
              </a>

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
                <span className="tabular-nums bag-count-label">
                  Bag (
                  <span
                    key={`dc-${itemCount}-${bumpKey}`}
                    className={`bag-count-num${bumpKey > 0 ? " is-popping" : ""}`}
                  >
                    {itemCount}
                  </span>
                  )
                </span>
              </button>
            </div>
          </div>
        </nav>
      </header>
    </>
  );
}
