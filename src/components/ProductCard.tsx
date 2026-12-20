import { memo, useRef, useState } from "react";
import { formatPrice, ROAST_LABELS } from "../data/products";
import { useCart } from "../context/CartContext";
import type { CatalogProduct } from "../services/firebaseStore";
import { ResilientImage } from "./ResilientImage";
import { prefetchRoute } from "../utils/routePrefetch";

interface ProductCardProps {
  product: CatalogProduct;
  index: number;
  showDescription?: boolean;
}

export const ProductCard = memo(function ProductCard({ product, index, showDescription = false }: ProductCardProps) {
  const { navigate, addToCart } = useCart();
  const [added, setAdded] = useState(false);
  const timerRef = useRef<number | null>(null);

  const outOfStock = !product.isAvailable || product.stock <= 0;
  const originLabel = product.origin || product.category;
  const metaLine =
    originLabel.toLowerCase() === product.category.toLowerCase()
      ? `${product.category} · ${ROAST_LABELS[product.roast]}`
      : `${product.category} · ${originLabel} · ${ROAST_LABELS[product.roast]}`;

  const handleAdd = () => {
    if (outOfStock) return;
    const didAdd = addToCart(product.id);
    if (!didAdd) return;
    setAdded(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setAdded(false), 1200);
  };

  const productUrl = `/product?id=${product.id}`;

  return (
    <div className="reveal" style={{ "--reveal-delay": `${Math.min(index, 7) * 0.06}s` } as React.CSSProperties}>
      <article className="product-card" data-id={product.id}>
        <a
          className="product-visual"
          href={productUrl}
          style={{ background: product.bg }}
          aria-label={`View ${product.name}`}
          onMouseEnter={() => prefetchRoute("/product")}
          onFocus={() => prefetchRoute("/product")}
          onTouchStart={() => prefetchRoute("/product")}
          onClick={(e) => {
            e.preventDefault();
            navigate(productUrl);
          }}
        >
          <ResilientImage
            src={product.image}
            fallbackSrc={product.fallbackImage}
            width={309}
            height={260}
            loading="lazy"
            alt={`DAYMARK ${product.name} ${originLabel} coffee bag`}
          />
          {outOfStock && <span className="product-stock-pill">Sold out</span>}
        </a>
        <p className="product-meta">{metaLine}</p>
        <h3 className="product-name">
          <a
            href={productUrl}
            onMouseEnter={() => prefetchRoute("/product")}
            onFocus={() => prefetchRoute("/product")}
            onTouchStart={() => prefetchRoute("/product")}
            onClick={(e) => {
              e.preventDefault();
              navigate(productUrl);
            }}
          >
            {product.name}
          </a>
        </h3>
        <p className="product-notes">{product.notes}</p>
        {showDescription && product.description && (
          <p className="product-desc">{product.description}</p>
        )}
        <div className="product-footer">
          <div className="product-price-wrap">
            <span className="product-price tabular-nums">{formatPrice(product.price)}</span>
            <span className="product-weight">
              {outOfStock
                ? "Out of stock"
                : product.stock <= 5
                  ? `${product.weight} · ${product.stock} left`
                  : product.weight}
            </span>
          </div>
          <button
            className={`add-btn${added ? " is-added" : ""}`}
            type="button"
            disabled={outOfStock}
            aria-label={
              outOfStock
                ? `${product.name} is out of stock`
                : added
                  ? `${product.name} added to bag`
                  : `Add ${product.name} to bag`
            }
            onClick={handleAdd}
          >
            <span className={`add-btn-glyph${added ? " is-added" : ""}`} aria-hidden="true">
              {outOfStock ? "×" : added ? "✓" : "+"}
            </span>
          </button>
        </div>
      </article>
    </div>
  );
});
