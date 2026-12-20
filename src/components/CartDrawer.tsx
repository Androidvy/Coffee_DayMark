import { useEffect } from "react";
import { X } from "lucide-react";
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
    subtotal,
    grossProductWeightGrams,
    freeShippingThreshold,
    freeShippingLabel,
    shippingLabel,
    setQty,
    removeItem,
    navigate,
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
        <div className="cart-header">
          <h2 className="drawer-title" id="cartDrawerTitle">
            Your bag
          </h2>
          <button
            type="button"
            className="drawer-close"
            aria-label="Close cart"
            onClick={closeDrawer}
          >
            <X size={20} />
          </button>
        </div>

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
                className="cart-shipping-fill"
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
                return (
                  <li
                    className="cart-line"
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
                        alt=""
                        width={76}
                        height={76}
                        loading="lazy"
                      />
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
                          aria-label="Increase quantity"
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

            <button
              type="button"
              className="btn-pill btn-pill-dark w-full justify-center mt-3"
              disabled={empty}
              onClick={() => navigate("/checkout")}
            >
              Checkout
              <ArrowRightIcon />
            </button>

            <a
              href="/cart"
              className="back-link justify-center w-full mt-2"
              onClick={(e) => {
                e.preventDefault();
                navigate("/cart");
              }}
            >
              View full bag
            </a>
          </div>
        </div>
      </aside>
    </>
  );
}
