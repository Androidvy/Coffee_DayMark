import { formatPrice } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowRightIcon } from "../components/Icons";
import shippingHeroImg from "../assets/images/daymark_shipping_hero_1797301106847.webp";
import { ResilientImage } from "../components/ResilientImage";
import { PincodeChecker } from "../components/PincodeChecker";

export function ShippingPage() {
  const { isAdmin } = useAuth();
  const {
    navigate,
    subtotal,
    itemCount,
    shippingLabel,
    freeShippingThreshold,
    freeShippingLabel,
    shippingConfig,
  } = useCart();
  useRevealObserver("shipping");

  const shippingPoints = [
    {
      num: "01",
      title: `Free shipping ${freeShippingLabel}`,
      text: `Orders totaling ${formatPrice(freeShippingThreshold)} or more qualify for free standard shipping automatically.`,
    },
    {
      num: "02",
      title: "Roasted Monday–Thursday",
      text: "We roast Monday–Thursday and ship at peak freshness, so your coffee is roasted for your order.",
    },
    {
      num: "03",
      title: `Orders below ${formatPrice(freeShippingThreshold)}`,
      text: `Shipping is dynamically calculated from pickup PIN (${shippingConfig.pickupPincode}), destination PIN zone, actual & volumetric carton weight, and courier rates.`,
    },
    {
      num: "04",
      title: "Delivery across India",
      text: "Verify delivery serviceability, estimated transit days, and prepaid or COD availability using any 6-digit Indian PIN code.",
    },
  ];

  const remaining = Math.max(0, freeShippingThreshold - subtotal);
  const qualifies = subtotal >= freeShippingThreshold;

  return (
    <main id="shippingPage">
      {/* Editorial Hero */}
      <section className="approach-hero">
        <div className="dm-container">
          <div className="dm-grid-2">
            <div>
              <nav className="breadcrumb-dm fade-up" aria-label="Breadcrumb">
                <a
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/");
                  }}
                >
                  Home
                </a>
                <span aria-hidden="true">/</span>
                <span aria-current="page">Free shipping {freeShippingLabel}</span>
              </nav>
              <p className="eyebrow eyebrow-muted fade-up delay-1">
                03 / Free Shipping {freeShippingLabel}
              </p>
              <h1 className="approach-title fade-up delay-2">
                Roasted fresh.
                <br />
                Shipped simple.
              </h1>
              <p className="approach-text approach-text-lg fade-up delay-3">
                Free standard shipping on orders {freeShippingLabel}. We roast Monday–Thursday and
                ship at peak freshness from {shippingConfig.pickupCity} ({shippingConfig.pickupPincode}).
              </p>
              <div className="benefit-hero-actions fade-up delay-3">
                <a
                  href="/shop"
                  className="btn-pill"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/shop");
                  }}
                >
                  Shop coffee
                  <ArrowRightIcon />
                </a>
                <a
                  href="/cart"
                  className="back-link"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/cart");
                  }}
                >
                  View your bag
                  <ArrowRightIcon />
                </a>
              </div>
            </div>

            <div>
              <div className="photo-frame photo-hero fade-in" style={{ aspectRatio: "4 / 3" }}>
                <ResilientImage
                  src={shippingHeroImg}
                  fallbackSrc="/images/morning-ritual.svg"
                  width={800}
                  height={600}
                  loading="eager"
                  fetchPriority="high"
                  alt="DAYMARK coffee bags packed inside a natural kraft shipping box on a sunlit wooden counter"
                  referrerPolicy="no-referrer"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Shipping Facts */}
      <section className="approach-section approach-section-sand">
        <div className="dm-container">
          <div className="section-intro reveal">
            <p className="eyebrow eyebrow-muted">Shipping &amp; freshness</p>
            <h2 className="section-title">How shipping works.</h2>
            <p className="section-copy">
              Every bag is 12 oz (340 g) whole bean coffee, roasted to order rather than sitting on
              a shelf. Taxes are calculated at checkout.
            </p>
          </div>

          <ul className="dm-grid-4 principle-list">
            {shippingPoints.map((item, idx) => (
              <li
                key={item.num}
                className="reveal"
                style={{ "--reveal-delay": `${idx * 0.08}s` } as React.CSSProperties}
              >
                <div className="principle-col">
                  <span className="principle-num">{item.num}</span>
                  <h3 className="principle-title">{item.title}</h3>
                  <p className="principle-text">{item.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Live Bag Shipping Status */}
      <section className="approach-section">
        <div className="dm-container">
          <div className="dm-grid-2">
            <div className="reveal">
              <p className="eyebrow eyebrow-muted">Your current bag</p>
              <h2 className="section-title">Check your order shipping.</h2>
              <p className="section-copy">
                Combine any of our four small-batch coffees—First Light, Afterglow, Canopy, or
                Night Shift—to reach {formatPrice(freeShippingThreshold)} for free standard
                shipping.
              </p>
              <div className="mt-4">
                <PincodeChecker heading="Check delivery PIN code, weight & shipping rate" />
              </div>
            </div>

            <div className="reveal" style={{ "--reveal-delay": ".12s" } as React.CSSProperties}>
              <div className="shipping-checker">
                <p className="eyebrow eyebrow-muted" style={{ marginBottom: 0 }}>
                  Live Bag Summary
                </p>
                <h3 className="shipping-checker-title">
                  {itemCount === 0
                    ? "Your bag is currently empty."
                    : qualifies
                      ? "Your bag qualifies for free shipping."
                      : `Add ${formatPrice(remaining)} more for free shipping.`}
                </h3>
                <div className="summary-row">
                  <span>Items in bag</span>
                  <span>
                    {itemCount} item{itemCount === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="summary-row">
                  <span>Current subtotal</span>
                  <span>{formatPrice(subtotal)}</span>
                </div>
                <div className="summary-row summary-total">
                  <span>Shipping status</span>
                  <span>{shippingLabel}</span>
                </div>

                <div className="benefit-hero-actions" style={{ marginTop: "1.25rem" }}>
                  <a
                    href={itemCount > 0 ? "/cart" : "/shop"}
                    className="btn-pill btn-pill-dark"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(itemCount > 0 ? "/cart" : "/shop");
                    }}
                  >
                    {itemCount > 0 ? "Review bag" : "Shop all coffee"}
                    <ArrowRightIcon />
                  </a>
                  {isAdmin && (
                    <a
                      href="/admin/shipping"
                      className="back-link"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate("/admin/shipping");
                      }}
                    >
                      Shipping admin
                      <ArrowRightIcon />
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* CTA Band */}
      <section className="approach-invite">
        <div className="dm-container">
          <div className="approach-invite-grid reveal">
            <div>
              <p className="eyebrow eyebrow-muted">Roasted to order</p>
              <h2 className="invite-title">Start your morning ritual.</h2>
              <p className="invite-copy">
                Free shipping on orders {freeShippingLabel}, roasted Monday–Thursday.
              </p>
            </div>
            <div className="approach-invite-cta">
              <a
                href="/shop"
                className="btn-pill"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/shop");
                }}
              >
                Shop coffee
                <ArrowRightIcon />
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
