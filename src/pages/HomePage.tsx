import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowRightIcon } from "../components/Icons";
import { ProductCard } from "../components/ProductCard";
import { ResilientImage } from "../components/ResilientImage";
import { CustomerReviewsSection } from "../components/CustomerReviewsSection";
import { NewsletterSection } from "../components/NewsletterSection";

export function HomePage() {
  const { isAdmin } = useAuth();
  const { navigate, products, siteContent, freeShippingLabel, catalogLoaded } = useCart();
  useRevealObserver("home");

  return (
    <main id="home">
      {/* Hero */}
      <section className="hero">
        <div className="dm-container">
          <div className="dm-grid-2">
            <div className="hero-copy">
              <p className="eyebrow fade-up">{siteContent.heroEyebrow}</p>
              <h1 className="display-hero fade-up delay-1">
                {siteContent.heroTitleLine1}
                {siteContent.heroTitleLine2 ? (
                  <>
                    <br />
                    {siteContent.heroTitleLine2}
                  </>
                ) : null}
              </h1>
              <p className="hero-lead fade-up delay-2">{siteContent.heroLead}</p>
              <div className="hero-actions fade-up delay-3">
                <a
                  href="/shop"
                  className="btn-pill"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/shop");
                  }}
                >
                  Shop now
                  <ArrowRightIcon />
                </a>
                <a
                  href="/approach"
                  className="back-link hero-secondary-link whitespace-nowrap shrink-0"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/approach");
                  }}
                >
                  Our approach
                  <ArrowRightIcon />
                </a>
              </div>
            </div>

            <div className="hero-media-col">
              <div className="hero-float">
                <div className="hero-image-wrap fade-in">
                  <ResilientImage
                    src={siteContent.heroImage}
                    fallbackSrc="/images/hero-coffee.svg"
                    width={680}
                    height={492}
                    loading="eager"
                    fetchPriority="high"
                    alt="DAYMARK coffee bag beside a cup of espresso on a sunlit table"
                    className="hero-image"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Feature Bar */}
      <section className="feature-bar reveal" aria-label="Brand benefits">
        <div className="dm-container">
          <ul className="feature-list">
            <li>
              <a
                href="/approach#roasting"
                className="feature-link"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/approach#roasting");
                }}
              >
                <span className="feature-num">01</span> / Small-batch roasted
              </a>
            </li>
            <li>
              <a
                href="/approach#sourcing"
                className="feature-link"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/approach#sourcing");
                }}
              >
                <span className="feature-num">02</span> / Responsibly sourced
              </a>
            </li>
            <li>
              <a
                href="/pages/shipping"
                className="feature-link"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/pages/shipping");
                }}
              >
                <span className="feature-num">03</span> / Free shipping {freeShippingLabel}
              </a>
            </li>
          </ul>
        </div>
      </section>

      {/* Products */}
      <section className="lineup" id="products">
        <div className="dm-container">
          <div className="section-head reveal">
            <div>
              <p className="eyebrow eyebrow-muted">The Daymark Lineup</p>
              <h2 className="section-title">Meet your new regular.</h2>
            </div>
            <a
              href="/shop"
              className="view-all"
              onClick={(e) => {
                e.preventDefault();
                navigate("/shop");
              }}
            >
              View all coffee
              <ArrowRightIcon />
            </a>
          </div>

          {!catalogLoaded ? (
            <div className="dm-grid-4" aria-busy="true" aria-label="Loading featured coffees">
              {[0, 1, 2, 3].map((slot) => (
                <div className="shop-skeleton-card" key={slot}>
                  <div className="shop-skeleton-visual" />
                  <div className="shop-skeleton-line is-short" />
                  <div className="shop-skeleton-line is-title" />
                  <div className="shop-skeleton-line" />
                </div>
              ))}
            </div>
          ) : products.length > 0 ? (
            <div className="dm-grid-4">
              {(() => {
                const chosenIds = siteContent.featuredProductIds || [];
                const featured =
                  chosenIds.length > 0
                    ? chosenIds
                        .map((id) => products.find((p) => p.id === id))
                        .filter((p): p is NonNullable<typeof p> => Boolean(p))
                        .slice(0, 4)
                    : [];
                const display = featured.length > 0 ? featured : products.slice(0, 4);
                return display.map((product, index) => (
                  <ProductCard key={product.id} product={product} index={index} />
                ));
              })()}
            </div>
          ) : (
            <div className="shop-empty-state">
              <p className="bag-empty-title">
                {isAdmin
                  ? "No coffees published in Firestore yet."
                  : "Fresh coffees are being roasted."}
              </p>
              <p className="bag-empty-text">
                {isAdmin
                  ? "Open the Admin Dashboard to add coffees or seed the 8-product starter lineup."
                  : "Our next small-batch Monday–Thursday roast lineup will appear here shortly."}
              </p>
              {isAdmin ? (
                <a
                  href="/admin"
                  className="btn-pill btn-pill-outline"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/admin");
                  }}
                >
                  Open Admin Dashboard
                  <ArrowRightIcon />
                </a>
              ) : (
                <a
                  href="/shop"
                  className="btn-pill btn-pill-outline"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/shop");
                  }}
                >
                  Visit shop
                  <ArrowRightIcon />
                </a>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Our Approach */}
      <section className="approach" id="approach">
        <div className="dm-container">
          <div className="dm-grid-2">
            <div className="reveal">
              <div className="approach-image-wrap">
                <ResilientImage
                  src={siteContent.approachImage}
                  fallbackSrc="/images/brewing.svg"
                  width={600}
                  height={326}
                  alt="Pour-over coffee being brewed with a gooseneck kettle in warm sunlight"
                  className="approach-image"
                  loading="lazy"
                />
              </div>
            </div>

            <div className="lg:pl-6 reveal" style={{ "--reveal-delay": ".12s" } as React.CSSProperties}>
              <p className="eyebrow eyebrow-muted">{siteContent.approachEyebrow}</p>
              <h2 className="section-title section-title-lg">
                {siteContent.approachTitleLine1}
                {siteContent.approachTitleLine2 ? (
                  <>
                    <br />
                    {siteContent.approachTitleLine2}
                  </>
                ) : null}
              </h2>
              <p className="approach-text">{siteContent.approachText}</p>
              <div className="approach-cta-row">
                <a
                  href="#products"
                  className="btn-pill"
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById("products")?.scrollIntoView({ behavior: "smooth" });
                  }}
                >
                  Find your coffee
                  <ArrowRightIcon />
                </a>
                <a
                  href="/approach"
                  className="back-link whitespace-nowrap shrink-0"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/approach");
                  }}
                >
                  Read our approach
                  <ArrowRightIcon />
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Customer Reviews */}
      <CustomerReviewsSection />

      {/* Newsletter */}
      <NewsletterSection />
    </main>
  );
}
