import { useEffect } from "react";
import { CheckCircle2, X } from "lucide-react";
import { formatPrice, formatWeightGrams, isFreeShipping } from "../data/products";
import { useCart } from "../context/CartContext";
import { ArrowRightIcon } from "./Icons";
import { ResilientImage } from "./ResilientImage";

export function CartDrawer() {
  const {
    route,
    drawerOpen,
    closeDrawer,
    cartLines,
    itemCount,
    lastAddedId,
    subtotal,
    grossProductWeightGrams,
    freeShippingThreshold,
    freeShippingLabel,
    shippingLabel,
    setQty,
    removeItem,
    navigate,
    hasStockIssues,
    stockIssues,
  } = useCart();

  useEffect(() => {
    if (!drawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen, closeDrawer]);

  const empty = cartLines.length === 0;
  const remainingForFreeShipping = Math.max(0, freeShippingThreshold - subtotal);
  const freeShippingUnlocked = isFreeShipping(subtotal, freeShippingThreshold);
  const progressPercent =
    freeShippingThreshold > 0
      ? Math.min(100, Math.round((subtotal / freeShippingThreshold) * 100))
      : 100;
  const justAddedLine = lastAddedId
    ? cartLines.find((line) => line.product.id === lastAddedId) ?? null
    : null;

  return (
    <>
      <div
        className={`cart-backdrop${drawerOpen ? " is-open" : ""}`}
        aria-hidden={!drawerOpen}
        onClick={closeDrawer}
      />

      <aside
        className={`cart-drawer${drawerOpen ? " is-open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cartDrawerTitle"
        aria-hidden={!drawerOpen}
      >
        <div className="cart-sheet-handle" aria-hidden="true" />

        <div className="cart-header">
          <div className="cart-header-title-wrap">
            <h2 className="drawer-title" id="cartDrawerTitle">
              Your bag
            </h2>
            {!empty && (
              <span className="cart-header-count tabular-nums">
                ({itemCount})
              </span>
            )}
          </div>
          <button
            type="button"
            className="drawer-close"
            aria-label="Close bag"
            onClick={closeDrawer}
          >
            <X size={20} />
          </button>
        </div>

        {justAddedLine && drawerOpen && (
          <div className="cart-added-banner" role="status" aria-live="polite">
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>
              <strong>{justAddedLine.product.name}</strong> added to your bag
            </span>
          </div>
        )}

        {!empty && (
          <div className="cart-shipping-meter" aria-live="polite">
            <p className="cart-shipping-text">
              {freeShippingUnlocked ? (
                <>
                  <strong>Free shipping unlocked</strong> ({freeShippingLabel})
                </>
              ) : (
                <>
                  Add <strong className="tabular-nums">{formatPrice(remainingForFreeShipping)}</strong> more for free shipping
                </>
              )}
            </p>
            <div className="cart-shipping-track" aria-hidden="true">
              <div
                className={`cart-shipping-fill${freeShippingUnlocked ? " is-unlocked" : ""}`}
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPercent / 100))})` }}
              />
            </div>
          </div>
        )}

        <div className="cart-body">
          {!empty ? (
            <ul className="cart-items">
              {cartLines.map(({ product, qty }, idx) => {
                const productUrl = `/product?id=${product.id}`;
                const isJustAdded = product.id === lastAddedId;
                const isOutOfStock = !product.isAvailable || product.stock <= 0;
                const atStockLimit = isOutOfStock || qty >= Math.min(99, product.stock);
                const overStock = !isOutOfStock && qty > product.stock;
                return (
                  <li
                    className={`cart-line${isJustAdded ? " is-just-added" : ""}`}
                    key={product.id}
                    style={{ "--line-idx": Math.min(idx, 6) } as React.CSSProperties}
                  >
                    <a
                      className="cart-thumb"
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
                        alt={product.name}
                        width={78}
                        height={78}
                        loading="lazy"
                      />
                      <span className="ck-qty-v2 tabular-nums" aria-hidden="true">
                        {qty}
                      </span>
                    </a>
                    <div>
                      <h3 className="cart-name">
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
                      <p className="cart-notes tabular-nums">
                        {formatPrice(product.price)} · {product.category}
                      </p>
                      {(isOutOfStock || overStock || qty === product.stock || product.stock <= 5) && (
                        <p
                          className={
                            isOutOfStock || overStock
                              ? "ck-item-stock-warn mt-1"
                              : "cart-notes mt-1"
                          }
                        >
                          {isOutOfStock
                            ? "Out of stock — remove to checkout"
                            : overStock
                              ? `Only ${product.stock} left in stock`
                              : qty === product.stock
                                ? `Max available (${product.stock})`
                                : `Only ${product.stock} left`}
                        </p>
                      )}
                      <div className="qty" role="group" aria-label={`Quantity for ${product.name}`}>
                        <button
                          type="button"
                          aria-label="Decrease quantity"
                          onClick={() => setQty(product.id, qty - 1)}
                        >
                          &minus;
                        </button>
                        <output aria-live="polite" className="tabular-nums">
                          {qty}
                        </output>
                        <button
                          type="button"
                          aria-label={
                            atStockLimit
                              ? `Maximum available stock of ${product.name} reached`
                              : "Increase quantity"
                          }
                          disabled={atStockLimit}
                          onClick={() => setQty(product.id, qty + 1)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <div className="cart-line-right">
                      <span className="cart-line-total tabular-nums">
                        {formatPrice(product.price * qty)}
                      </span>
                      <button
                        type="button"
                        className="remove-btn"
                        onClick={() => removeItem(product.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="cart-empty">
              <p className="cart-empty-title">Your bag is empty.</p>
              <p className="cart-empty-text">Find a coffee you love and it will show up here.</p>
              <a
                href={route === "/" ? "#products" : "/shop"}
                className="btn-pill btn-pill-outline"
                onClick={(e) => {
                  e.preventDefault();
                  closeDrawer();
                  navigate(route === "/" ? "/#products" : "/shop");
                }}
              >
                Shop coffee
              </a>
            </div>
          )}

          <div className="cart-summary">
            <div className="summary-row">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatPrice(subtotal)}</span>
            </div>
            {!empty && (
              <div className="summary-row">
                <span>Product weight</span>
                <span className="tabular-nums">{formatWeightGrams(grossProductWeightGrams)}</span>
              </div>
            )}
            <div className="summary-row">
              <span>Shipping</span>
              <span>{shippingLabel}</span>
            </div>
            <div className="summary-row summary-total">
              <span>Estimated subtotal</span>
              <span className="tabular-nums">{formatPrice(subtotal)}</span>
            </div>

            {hasStockIssues && !empty && (
              <p className="ck-item-stock-warn mt-3" role="alert">
                {stockIssues[0]}
              </p>
            )}

            <button
              type="button"
              className="btn-pill btn-pill-dark w-full justify-center mt-3"
              disabled={empty || hasStockIssues}
              onClick={() => navigate("/checkout")}
            >
              Checkout
              <ArrowRightIcon />
            </button>

            <div className="cart-footer-secondary-row">
              <button
                type="button"
                className="btn-pill btn-pill-outline cart-secondary-btn whitespace-nowrap shrink-0"
                onClick={closeDrawer}
              >
                Continue shopping
              </button>
              <a
                href="/cart"
                className="btn-pill btn-pill-outline cart-secondary-btn whitespace-nowrap shrink-0"
                onClick={(e) => {
                  e.preventDefault();
                  navigate("/cart");
                }}
              >
                View bag
              </a>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
