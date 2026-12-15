import { FREE_SHIPPING_LABEL, PRODUCTS } from "../data/products";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowRightIcon } from "../components/Icons";
import { ProductCard } from "../components/ProductCard";
import { ResilientImage } from "../components/ResilientImage";
import { CustomerReviewsSection } from "../components/CustomerReviewsSection";
import { NewsletterSection } from "../components/NewsletterSection";

export function HomePage() {
  const { navigate } = useCart();
  useRevealObserver("home");

  return (
    <main id="home">
      {/* Hero */}
      <section className="hero">
        <div className="dm-container">
          <div className="dm-grid-2">
            <div className="hero-copy">
              <p className="eyebrow fade-up">01 / The Morning Collection</p>
              <h1 className="display-hero fade-up delay-1">
                Better days
                <br />
                start here.
              </h1>
              <p className="hero-lead fade-up delay-2">
                Specialty coffee for the small ritual
                <br className="hidden md:inline" /> that makes a big difference.
              </p>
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

            <div>
              <div className="hero-image-wrap fade-in">
                <ResilientImage
                  src="/assets/aistudio/Morning_coffee_campaign_55f4ca95.png"
                  fallbackSrc="/images/hero-coffee.svg"
                  width={680}
                  height={492}
                  alt="DAYMARK coffee bag beside a cup of espresso on a sunlit table"
                  className="hero-image"
                />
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
                <span className="feature-num">03</span> / Free shipping {FREE_SHIPPING_LABEL}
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

          <div className="dm-grid-4">
            {PRODUCTS.map((product, index) => (
              <ProductCard key={product.id} product={product} index={index} />
            ))}
          </div>
        </div>
      </section>

      {/* Our Approach */}
      <section className="approach" id="approach">
        <div className="dm-container">
          <div className="dm-grid-2">
            <div className="reveal">
              <div className="approach-image-wrap">
                <ResilientImage
                  src="/assets/aistudio/Slow_morning_pour-over_e76b8985.png"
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
              <p className="eyebrow eyebrow-muted">Our Approach</p>
              <h2 className="section-title section-title-lg">
                Good coffee,
                <br />
                no guesswork.
              </h2>
              <p className="approach-text">
                We source for sweetness, roast in small batches, and put everything you need to know
                right on the bag.
              </p>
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
