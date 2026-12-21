import { useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { formatPrice, ROAST_LABELS } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowLeftIcon, ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";
import { ProductCard } from "../components/ProductCard";
import { PincodeChecker } from "../components/PincodeChecker";

export function ProductPage() {
  const { search, navigate, addToCart, products, productMap, siteContent, cart } = useCart();
  const { user, authReady, isVerified } = useAuth();
  const params = new URLSearchParams(search);
  const productId = params.get("id") || "";
  const product = productMap.get(productId);

  const outOfStock = !product || !product.isAvailable || product.stock <= 0;
  const inBagQty = product ? cart[product.id] || 0 : 0;
  const remainingToAdd = outOfStock
    ? 0
    : Math.max(0, Math.min(99, product.stock) - inBagQty);
  const maxInBag = !outOfStock && remainingToAdd === 0;

  const [qty, setQty] = useState(1);
  const [addState, setAddState] = useState<"idle" | "adding" | "added">("idle");
  const [selectedImage, setSelectedImage] = useState("");
  const addingLockRef = useRef(false);
  const addDelayTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setQty(1);
    setAddState("idle");
    addingLockRef.current = false;
    setSelectedImage(product?.image || "");
    if (addDelayTimerRef.current) window.clearTimeout(addDelayTimerRef.current);
    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
  }, [productId, product?.image]);

  useEffect(() => {
    if (remainingToAdd <= 0) {
      setQty(1);
      return;
    }
    setQty((q) => Math.max(1, Math.min(q, remainingToAdd)));
  }, [remainingToAdd]);

  useEffect(() => {
    return () => {
      if (addDelayTimerRef.current) window.clearTimeout(addDelayTimerRef.current);
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  useRevealObserver(`product-${productId}-${products.length}`);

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

  const maxQty = remainingToAdd;
  const relatedProducts = products.filter((p) => p.id !== product.id).slice(0, 3);
  const galleryImages = [product.image, ...(product.additionalImages || [])].filter(
    (img, idx, arr) => Boolean(img) && arr.indexOf(img) === idx
  );
  const activeImage = selectedImage && galleryImages.includes(selectedImage)
    ? selectedImage
    : product.image;
  const originLabel = product.origin || product.category;

  const handleAdd = () => {
    if (outOfStock || maxInBag || addingLockRef.current) return;
    // Redirect guests/unverified users immediately without artificial delay
    if (!authReady || !user || !isVerified) {
      addToCart(product.id, qty, `${qty} × ${product.name} added to bag.`);
      return;
    }

    addingLockRef.current = true;
    setAddState("adding");
    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);

    addDelayTimerRef.current = window.setTimeout(() => {
      const didAdd = addToCart(
        product.id,
        qty,
        `${qty} × ${product.name} added to bag.`,
        { openDrawer: true }
      );
      addingLockRef.current = false;
      if (!didAdd) {
        setAddState("idle");
        return;
      }
      setAddState("added");
      resetTimerRef.current = window.setTimeout(() => setAddState("idle"), 2000);
    }, 260);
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
                  src={activeImage}
                  fallbackSrc={product.fallbackImage}
                  width={309}
                  height={260}
                  loading="eager"
                  fetchPriority="high"
                  alt={`DAYMARK ${product.name} ${originLabel} coffee bag`}
                />
                {outOfStock && <span className="product-stock-pill">Sold out</span>}
              </div>

              {galleryImages.length > 1 && (
                <div className="detail-gallery" role="group" aria-label="Product gallery">
                  {galleryImages.map((imgUrl, idx) => {
                    const isSelected = activeImage === imgUrl;
                    return (
                      <button
                        key={`${imgUrl}-${idx}`}
                        type="button"
                        className={`detail-gallery-thumb${isSelected ? " is-active" : ""}`}
                        style={{ background: product.bg }}
                        aria-label={`View photo ${idx + 1} of ${product.name}`}
                        aria-pressed={isSelected}
                        onClick={() => setSelectedImage(imgUrl)}
                      >
                        <ResilientImage
                          src={imgUrl}
                          fallbackSrc={product.fallbackImage}
                          width={84}
                          height={72}
                          loading="lazy"
                          alt=""
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="detail-info reveal" style={{ "--reveal-delay": ".12s" } as React.CSSProperties}>
              <p className="eyebrow eyebrow-muted">
                {product.category}
                {originLabel && originLabel !== product.category ? ` · ${originLabel}` : ""}
              </p>
              <h1 className="detail-title">{product.name}</h1>
              <p className="detail-price tabular-nums">{formatPrice(product.price)}</p>
              <p className="detail-notes">{product.notes}</p>
              <p className="detail-description">{product.description}</p>

              <dl className="detail-meta">
                <div>
                  <dt>Origin</dt>
                  <dd>{originLabel}</dd>
                </div>
                <div>
                  <dt>Roast</dt>
                  <dd>{ROAST_LABELS[product.roast]}</dd>
                </div>
                <div>
                  <dt>Size</dt>
                  <dd>{product.weight}</dd>
                </div>
                <div>
                  <dt>Availability</dt>
                  <dd>
                    {outOfStock ? (
                      <span className="ck-item-stock-warn">Out of stock</span>
                    ) : product.stock <= 5 ? (
                      <span>
                        Only {product.stock} bag{product.stock === 1 ? "" : "s"} left
                        {inBagQty > 0 ? ` (${inBagQty} in bag)` : ""}
                      </span>
                    ) : (
                      <span>
                        {product.stock} bags available
                        {inBagQty > 0 ? ` (${inBagQty} in bag)` : ""}
                      </span>
                    )}
                  </dd>
                </div>
              </dl>

              <div className="detail-actions">
                <div className="qty qty-lg" role="group" aria-label="Quantity">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    disabled={qty <= 1 || outOfStock || maxInBag}
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                  >
                    &minus;
                  </button>
                  <output aria-live="polite" className="tabular-nums">
                    {outOfStock || maxInBag ? 0 : qty}
                  </output>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    disabled={qty >= maxQty || outOfStock || maxInBag}
                    onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  disabled={outOfStock || maxInBag || addState === "adding"}
                  aria-busy={addState === "adding"}
                  className={`btn-pill detail-add${addState === "adding" ? " is-adding" : ""}${
                    addState === "added" ? " is-added" : ""
                  }`}
                  onClick={handleAdd}
                >
                  {addState === "adding" ? (
                    <>
                      <Loader2 size={17} className="dm-btn-spin" aria-hidden="true" />
                      <span className="btn-label">Adding…</span>
                    </>
                  ) : addState === "added" ? (
                    <>
                      <Check size={17} strokeWidth={2.8} aria-hidden="true" />
                      <span className="btn-label">Added to Bag</span>
                    </>
                  ) : (
                    <>
                      <span className="btn-label">
                        {outOfStock
                          ? "Sold out"
                          : maxInBag
                            ? "Max stock in bag"
                            : "Add to Bag"}
                      </span>
                      {!outOfStock && !maxInBag && <ArrowRightIcon />}
                    </>
                  )}
                </button>
              </div>

              <aside className="roast-note roast-note-inline">
                <span className="roast-label">Brewing note</span>
                <span className="roast-text">{product.brewTip}</span>
              </aside>

              <aside className="roast-note roast-note-inline">
                <span className="roast-label">Roasted to order</span>
                <span className="roast-text">{siteContent.roastScheduleNote}</span>
              </aside>

              <PincodeChecker
                compact
                items={[{ id: product.id, qty: outOfStock ? 1 : qty }]}
                heading="Check delivery PIN code & shipping"
              />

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
