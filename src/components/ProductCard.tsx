import { memo, useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { formatPrice, ROAST_LABELS } from "../data/products";
import { useAuth } from "../context/AuthContext";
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
  const { navigate, addToCart, cart } = useCart();
  const { user, authReady, isVerified } = useAuth();
  const [addState, setAddState] = useState<"idle" | "adding" | "added">("idle");
  const addingLockRef = useRef(false);
  const addDelayTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (addDelayTimerRef.current) window.clearTimeout(addDelayTimerRef.current);
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  const outOfStock = !product.isAvailable || product.stock <= 0;
  const inBagQty = cart[product.id] || 0;
  const maxInBag = !outOfStock && inBagQty >= Math.min(99, product.stock);
  const originLabel = product.origin || product.category;
  const metaLine =
    originLabel.toLowerCase() === product.category.toLowerCase()
      ? `${product.category} · ${ROAST_LABELS[product.roast]}`
      : `${product.category} · ${originLabel} · ${ROAST_LABELS[product.roast]}`;

  const handleAdd = () => {
    if (outOfStock || maxInBag || addingLockRef.current) return;
    // Redirect guests/unverified users immediately without artificial delay
    if (!authReady || !user || !isVerified) {
      addToCart(product.id);
      return;
    }

    addingLockRef.current = true;
    setAddState("adding");
    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);

    addDelayTimerRef.current = window.setTimeout(() => {
      const didAdd = addToCart(product.id, 1, undefined, { openDrawer: true });
      addingLockRef.current = false;
      if (!didAdd) {
        setAddState("idle");
        return;
      }
      setAddState("added");
      resetTimerRef.current = window.setTimeout(() => setAddState("idle"), 1800);
    }, 240);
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
          {outOfStock ? (
            <span className="product-stock-pill">Sold out</span>
          ) : (
            inBagQty > 0 && (
              <span className="product-qty-badge tabular-nums" aria-label={`${inBagQty} in your bag`}>
                <Check size={12} strokeWidth={2.8} aria-hidden="true" />
                {inBagQty} in bag
              </span>
            )
          )}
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
                : maxInBag
                  ? `Max in bag (${product.stock})`
                  : product.stock <= 5
                    ? `${product.weight} · ${product.stock} left`
                    : product.weight}
            </span>
          </div>
          <button
            className={`add-btn${addState === "adding" ? " is-adding" : ""}${
              addState === "added" || maxInBag ? " is-added" : ""
            }`}
            type="button"
            disabled={outOfStock || maxInBag || addState === "adding"}
            aria-busy={addState === "adding"}
            aria-label={
              outOfStock
                ? `${product.name} is out of stock`
                : maxInBag
                  ? `Maximum available stock of ${product.name} is in your bag`
                  : addState === "adding"
                    ? `Adding ${product.name} to bag`
                    : addState === "added"
                      ? `${product.name} added to bag`
                      : `Add ${product.name} to bag`
            }
            onClick={handleAdd}
          >
            <span
              className={`add-btn-glyph${addState === "added" || maxInBag ? " is-added" : ""}`}
              aria-hidden="true"
            >
              {outOfStock ? (
                "×"
              ) : addState === "adding" ? (
                <Loader2 size={17} className="dm-btn-spin" />
              ) : addState === "added" || maxInBag ? (
                <Check size={17} strokeWidth={2.8} />
              ) : (
                "+"
              )}
            </span>
          </button>
        </div>
      </article>
    </div>
  );
});
