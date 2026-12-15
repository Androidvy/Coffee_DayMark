import { formatPrice, isFreeShipping, PRODUCT_MAP, Product } from "../data/products";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";

export function OrderConfirmationPage() {
  const { lastOrder, navigate } = useCart();

  const items =
    lastOrder && Array.isArray(lastOrder.items)
      ? lastOrder.items
          .map((item) => {
            const product = PRODUCT_MAP.get(item.id);
            const qty = Math.max(1, Math.floor(Number(item.qty)) || 1);
            return product ? { product, qty } : null;
          })
          .filter((entry): entry is { product: Product; qty: number } => entry !== null)
      : [];

  const hasOrder = Boolean(lastOrder && items.length > 0);
  useRevealObserver(`order-${hasOrder}`);

  const subtotal = items.reduce((sum, { product, qty }) => sum + product.price * qty, 0);
  const count = items.reduce((sum, { qty }) => sum + qty, 0);

  const addr = lastOrder?.address;
  const addressLines = addr
    ? [
        [addr.firstName, addr.lastName].filter(Boolean).join(" "),
        addr.address,
        addr.apartment,
        [addr.city, addr.state, addr.postal].filter(Boolean).join(", "),
      ].filter((line): line is string => Boolean(line))
    : [];

  return (
    <main id="orderPage">
      <section className="oc-hero">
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
            <span aria-current="page">Order confirmation</span>
          </nav>
          <h1 className="oc-title fade-up delay-1">Thank you.</h1>
          <p className="oc-lead fade-up delay-2">
            {lastOrder?.orderNumber ? `Order ${lastOrder.orderNumber}` : "Order confirmation"}
          </p>
          {lastOrder?.email && (
            <p className="oc-lead oc-sub fade-up delay-3">
              We sent a confirmation to {lastOrder.email}.
            </p>
          )}
        </div>
      </section>

      {!hasOrder ? (
        <section className="oc-wrap">
          <div className="dm-container">
            <div className="oc-empty reveal">
              <p className="oc-empty-title">We don&apos;t have a recent order to show.</p>
              <p className="oc-empty-text">
                Once an order is placed, its confirmation appears here.
              </p>
              <div className="oc-actions">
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
                <a
                  href="/"
                  className="btn-pill btn-pill-outline"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/");
                  }}
                >
                  Back to home
                </a>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section className="oc-wrap">
          <div className="dm-container">
            <div className="ck-grid">
              <div>
                <div className="oc-card reveal">
                  <h2 className="oc-card-title">Your coffee</h2>
                  <ul className="oc-items">
                    {items.map(({ product, qty }) => {
                      const productUrl = `/product?id=${product.id}`;
                      return (
                        <li className="oc-item" key={product.id}>
                          <a
                            className="oc-thumb"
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
                              width={72}
                              height={72}
                              loading="lazy"
                            />
                          </a>
                          <div className="oc-item-info">
                            <a
                              className="oc-item-name"
                              href={productUrl}
                              onClick={(e) => {
                                e.preventDefault();
                                navigate(productUrl);
                              }}
                            >
                              {product.name}
                            </a>
                            <span className="oc-item-notes">
                              {qty} × {formatPrice(product.price)}
                            </span>
                          </div>
                          <span className="oc-item-total">{formatPrice(product.price * qty)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div className="oc-card reveal mt-4">
                  <h2 className="oc-card-title">Shipping to</h2>
                  <address className="oc-address">
                    {addressLines.map((line, i) => (
                      <span key={i}>{line}</span>
                    ))}
                  </address>
                </div>

                <aside className="roast-note roast-note-inline mt-4 reveal" aria-label="Roasting schedule">
                  <span className="roast-label">Roasted to order</span>
                  <span className="roast-text">
                    We roast Monday–Thursday and ship at peak freshness.
                  </span>
                </aside>
              </div>

              <div>
                <aside className="bag-summary reveal" aria-label="Order summary">
                  <div className="ck-summary-head">
                    <h2 className="bag-summary-title">Order total</h2>
                    <span className="bag-count">
                      {count} item{count === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="summary-row">
                    <span>Subtotal</span>
                    <span>{formatPrice(subtotal)}</span>
                  </div>
                  <div className="summary-row">
                    <span>Shipping</span>
                    <span>{isFreeShipping(subtotal) ? "Free" : "Calculated at checkout"}</span>
                  </div>
                  <div className="summary-row summary-total">
                    <span>Total</span>
                    <span>{formatPrice(subtotal)}</span>
                  </div>

                  <div className="oc-actions oc-actions-stack">
                    <a
                      href="/shop"
                      className="btn-pill btn-pill-dark w-full justify-center"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate("/shop");
                      }}
                    >
                      Continue shopping
                      <ArrowRightIcon />
                    </a>
                    <a
                      href="/"
                      className="back-link justify-center w-full"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate("/");
                      }}
                    >
                      Back to home
                    </a>
                  </div>
                </aside>
              </div>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
