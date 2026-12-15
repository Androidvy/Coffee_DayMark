import { useRef, useState } from "react";
import { formatPrice, Product, ROAST_LABELS } from "../data/products";
import { useCart } from "../context/CartContext";
import { ResilientImage } from "./ResilientImage";

interface ProductCardProps {
  product: Product;
  index: number;
}

export function ProductCard({ product, index }: ProductCardProps) {
  const { navigate, addToCart } = useCart();
  const [added, setAdded] = useState(false);
  const timerRef = useRef<number | null>(null);

  const handleAdd = () => {
    addToCart(product.id);
    setAdded(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setAdded(false), 1200);
  };

  const productUrl = `/product?id=${product.id}`;

  return (
    <div className="reveal" style={{ "--reveal-delay": `${index * 0.08}s` } as React.CSSProperties}>
      <article className="product-card" data-id={product.id}>
        <a
          className="product-visual"
          href={productUrl}
          style={{ background: product.bg }}
          aria-label={`View ${product.name}`}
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
            alt={`DAYMARK ${product.name} ${product.category} coffee bag`}
          />
        </a>
        <p className="product-meta">
          {product.category} · {ROAST_LABELS[product.roast]}
        </p>
        <h3 className="product-name">
          <a
            href={productUrl}
            onClick={(e) => {
              e.preventDefault();
              navigate(productUrl);
            }}
          >
            {product.name}
          </a>
        </h3>
        <p className="product-notes">{product.notes}</p>
        <div className="product-footer">
          <div className="product-price-wrap">
            <span className="product-price tabular-nums">{formatPrice(product.price)}</span>
            <span className="product-weight">{product.weight}</span>
          </div>
          <button
            className={`add-btn${added ? " is-added" : ""}`}
            type="button"
            aria-label={added ? `${product.name} added to bag` : `Add ${product.name} to bag`}
            onClick={handleAdd}
          >
            {added ? "✓" : "+"}
          </button>
        </div>
      </article>
    </div>
  );
}
