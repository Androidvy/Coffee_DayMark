import { formatPrice, formatWeightGrams, isFreeShipping } from "../data/products";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowLeftIcon, ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";
import { PincodeChecker } from "../components/PincodeChecker";

export function CartPage() {
  const {
    cartLines,
    itemCount,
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
  const empty = cartLines.length === 0;
  useRevealObserver(`cart-${cartLines.length}`);

  const remainingForFreeShipping = Math.max(0, freeShippingThreshold - subtotal);
  const freeShippingUnlocked = isFreeShipping(subtotal, freeShippingThreshold);
  const progressPercent =
    freeShippingThreshold > 0
      ? Math.min(100, Math.round((subtotal / freeShippingThreshold) * 100))
      : 100;

  return (
    <main id="bagPage">
      <section className="bag-hero">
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
            <span aria-current="page">Shopping bag</span>
          </nav>

          <div className="bag-hero-row fade-up delay-1">
            <h1 className="bag-title">Your bag.</h1>
            <p className="bag-count tabular-nums" aria-live="polite">
              {itemCount} item{itemCount === 1 ? "" : "s"}
            </p>
          </div>
        </div>
      </section>

      <section className="bag-wrap">
        <div className="dm-container">
          <div className="bag-grid">
            <div>
              {!empty ? (
                <ul className="bag-items">
                  {cartLines.map(({ product, qty }) => {
                    const productUrl = `/product?id=${product.id}`;
                    const isOutOfStock = !product.isAvailable || product.stock <= 0;
                    const atStockLimit = isOutOfStock || qty >= Math.min(99, product.stock);
                    const overStock = !isOutOfStock && qty > product.stock;
                    return (
                      <li className="bag-line" key={product.id}>
                        <a
                          className="bag-thumb"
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
                            width={108}
                            height={108}
                            loading="lazy"
                          />
                          <span className="ck-qty-v2 tabular-nums" aria-hidden="true">
                            {qty}
                          </span>
                        </a>

                        <div className="bag-info">
                          <h3 className="bag-name">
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
                          <p className="bag-notes">
                            {product.category} · {product.notes}
                          </p>
                          {(isOutOfStock || overStock || qty === product.stock || product.stock <= 5) && (
                            <p
                              className={
                                isOutOfStock || overStock
                                  ? "ck-item-stock-warn mt-1"
                                  : "bag-notes mt-1"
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
                          <div
                            className="qty qty-lg"
                            role="group"
                            aria-label={`Quantity for ${product.name}`}
                          >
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

                        <div className="bag-line-right">
                          <span className="bag-line-total tabular-nums">
                            {formatPrice(product.price * qty)}
                          </span>
                          <span className="bag-unit tabular-nums">
                            {formatPrice(product.price)} each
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
                <div className="bag-empty reveal">
                  <p className="bag-empty-title">Your bag is empty.</p>
                  <p className="bag-empty-text">Find a coffee you love and it will show up here.</p>
                  <a
                    href="/shop"
                    className="btn-pill btn-pill-outline"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/shop");
                    }}
                  >
                    Shop all coffee
                    <ArrowRightIcon />
                  </a>
                </div>
              )}

              <aside className="roast-note roast-note-inline mt-4 reveal" aria-label="Roasting schedule">
                <span className="roast-label">Roasted to order</span>
                <span className="roast-text">
                  We roast Monday–Thursday and ship at peak freshness.
                </span>
              </aside>
            </div>

            {!empty && (
              <div>
                <aside className="bag-summary reveal" aria-label="Order summary">
                  <h2 className="bag-summary-title">Order summary</h2>

                  <div className="cart-shipping-meter cart-shipping-meter-inline">
                    <p className="cart-shipping-text">
                      {freeShippingUnlocked ? (
                        <>
                          <strong>Free shipping unlocked</strong> ({freeShippingLabel})
                        </>
                      ) : (
                        <>
                          Add{" "}
                          <strong className="tabular-nums">
                            {formatPrice(remainingForFreeShipping)}
                          </strong>{" "}
                          more for free shipping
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

                  <div className="summary-row">
                    <span>Subtotal</span>
                    <span className="tabular-nums">{formatPrice(subtotal)}</span>
                  </div>
                  <div className="summary-row">
                    <span>Product weight</span>
                    <span className="tabular-nums">{formatWeightGrams(grossProductWeightGrams)}</span>
                  </div>
                  <div className="summary-row">
                    <span>Shipping</span>
                    <span>{shippingLabel}</span>
                  </div>
                  <div className="summary-row summary-total">
                    <span>Estimated subtotal</span>
                    <span className="tabular-nums">{formatPrice(subtotal)}</span>
                  </div>
                  <p className="bag-summary-note">
                    Free shipping on orders {freeShippingLabel}. Exact zone, volumetric weight, and
                    courier rates calculate with your 6-digit PIN below or at checkout.
                  </p>

                  <div className="mt-3">
                    <PincodeChecker compact heading="Estimate delivery & shipping" />
                  </div>
                  {hasStockIssues && (
                    <p className="ck-item-stock-warn mt-3" role="alert">
                      {stockIssues[0]}
                    </p>
                  )}
                  <button
                    type="button"
                    className="btn-pill btn-pill-dark w-full justify-center mt-3"
                    disabled={hasStockIssues}
                    onClick={() => navigate("/checkout")}
                  >
                    Checkout
                    <ArrowRightIcon />
                  </button>
                  <a
                    href="/shop"
                    className="back-link justify-center w-full mt-3"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/shop");
                    }}
                  >
                    <ArrowLeftIcon />
                    Continue shopping
                  </a>
                </aside>
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
