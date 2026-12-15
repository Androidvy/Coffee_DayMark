import { useEffect, useRef, useState } from "react";
import { formatPrice, PRODUCT_MAP, PRODUCTS, ROAST_LABELS } from "../data/products";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowLeftIcon, ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";
import { ProductCard } from "../components/ProductCard";

export function ProductPage() {
  const { search, navigate, addToCart } = useCart();
  const params = new URLSearchParams(search);
  const productId = params.get("id") || "";
  const product = PRODUCT_MAP.get(productId);

  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setQty(1);
    setAdded(false);
  }, [productId]);

  useRevealObserver(`product-${productId}`);

  if (!product) {
    return (
      <main id="productDetail">
        <section className="detail-wrap">
          <div className="dm-container">
            <nav className="breadcrumb-dm" aria-label="Breadcrumb">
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
              <a
                href="/shop"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/shop");
                }}
              >
                Shop coffee
              </a>
            </nav>
            <h1 className="detail-title">We couldn&apos;t find that coffee.</h1>
            <p className="detail-notes">It may have been removed, or the link is incorrect.</p>
            <a
              href="/shop"
              className="btn-pill"
              onClick={(e) => {
                e.preventDefault();
                navigate("/shop");
              }}
            >
              Shop all coffee
              <ArrowRightIcon />
            </a>
          </div>
        </section>
      </main>
    );
  }

  const relatedProducts = PRODUCTS.filter((p) => p.id !== product.id);

  const handleAdd = () => {
    addToCart(product.id, qty, `${qty} × ${product.name} added to bag.`);
    setAdded(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setAdded(false), 1400);
  };

  return (
    <main id="productDetail">
      <section className="detail-hero">
        <div className="dm-container">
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
            <a
              href="/shop"
              onClick={(e) => {
                e.preventDefault();
                navigate("/shop");
              }}
            >
              Shop coffee
            </a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{product.name}</span>
          </nav>
        </div>
      </section>

      <section className="detail-wrap">
        <div className="dm-container">
          <div className="detail-grid">
            <div className="reveal">
              <div className="detail-visual" style={{ background: product.bg }}>
                <ResilientImage
                  src={product.image}
                  fallbackSrc={product.fallbackImage}
                  width={309}
                  height={260}
                  alt={`DAYMARK ${product.name} ${product.category} coffee bag`}
                />
              </div>
            </div>

            <div className="detail-info reveal" style={{ "--reveal-delay": ".12s" } as React.CSSProperties}>
              <p className="eyebrow eyebrow-muted">{product.category}</p>
              <h1 className="detail-title">{product.name}</h1>
              <p className="detail-price tabular-nums">{formatPrice(product.price)}</p>
              <p className="detail-notes">{product.notes}</p>
              <p className="detail-description">{product.description}</p>

              <dl className="detail-meta">
                <div>
                  <dt>Roast</dt>
                  <dd>{ROAST_LABELS[product.roast]}</dd>
                </div>
                <div>
                  <dt>Size</dt>
                  <dd>{product.weight}</dd>
                </div>
                <div>
                  <dt>Format</dt>
                  <dd>Whole bean</dd>
                </div>
              </dl>

              <div className="detail-actions">
                <div className="qty qty-lg" role="group" aria-label="Quantity">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    disabled={qty <= 1}
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                  >
                    &minus;
                  </button>
                  <output aria-live="polite" className="tabular-nums">
                    {qty}
                  </output>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    disabled={qty >= 99}
                    onClick={() => setQty((q) => Math.min(99, q + 1))}
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  className={`btn-pill detail-add${added ? " is-added" : ""}`}
                  onClick={handleAdd}
                >
                  <span className="btn-label">{added ? "Added to bag" : "Add to bag"}</span>
                  <ArrowRightIcon />
                </button>
              </div>

              <aside className="roast-note roast-note-inline">
                <span className="roast-label">Brewing note</span>
                <span className="roast-text">{product.brewTip}</span>
              </aside>

              <aside className="roast-note roast-note-inline">
                <span className="roast-label">Roasted to order</span>
                <span className="roast-text">
                  We roast Monday–Thursday and ship at peak freshness.
                </span>
              </aside>

              <a
                href="/shop"
                className="back-link"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/shop");
                }}
              >
                <ArrowLeftIcon />
                Back to all coffee
              </a>
            </div>
          </div>
        </div>
      </section>

      <section className="related-section" aria-labelledby="relatedTitle">
        <div className="dm-container">
          <div className="section-head reveal">
            <div>
              <p className="eyebrow eyebrow-muted">Explore More</p>
              <h2 className="section-title" id="relatedTitle">
                More from the lineup.
              </h2>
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

          <div className="dm-grid-3">
            {relatedProducts.map((item, idx) => (
              <ProductCard key={item.id} product={item} index={idx} />
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
