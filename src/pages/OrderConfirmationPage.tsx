import { formatPrice, formatWeightGrams } from "../data/products";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";

export function OrderConfirmationPage() {
  const { lastOrder, navigate, productMap, siteContent } = useCart();

  const items =
    lastOrder && Array.isArray(lastOrder.items)
      ? lastOrder.items
          .map((item) => {
            const product = productMap.get(item.id);
            const qty = Math.max(1, Math.floor(Number(item.qty)) || 1);
            return {
              id: item.id,
              name: product?.name || item.name,
              price: product?.price ?? item.unitPrice,
              bg: product?.bg || "#F9CB55",
              image: product?.image || "/images/first-light.svg",
              fallbackImage: product?.fallbackImage || "/images/first-light.svg",
              qty,
            };
          })
      : [];

  const hasOrder = Boolean(lastOrder && items.length > 0);
  useRevealObserver(`order-${hasOrder}`);

  const subtotal =
    lastOrder?.productSubtotal ??
    items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const discountAmount = lastOrder?.discountAmount ?? 0;
  const shippingCharge = lastOrder?.shippingCharge ?? 0;
  const codFee = lastOrder?.codFee ?? 0;
  const finalTotal = lastOrder?.finalTotal ?? Math.max(0, subtotal - discountAmount + shippingCharge + codFee);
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
              Confirmation recorded for {lastOrder.email}.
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
                    {items.map((item) => {
                      const productUrl = `/product?id=${item.id}`;
                      return (
                        <li className="oc-item" key={item.id}>
                          <a
                            className="oc-thumb"
                            href={productUrl}
                            style={{ background: item.bg }}
                            aria-label={`View ${item.name}`}
                            onClick={(e) => {
                              e.preventDefault();
                              navigate(productUrl);
                            }}
                          >
                            <ResilientImage
                              src={item.image}
                              fallbackSrc={item.fallbackImage}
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
                              {item.name}
                            </a>
                            <span className="oc-item-notes">
                              {item.qty} &times; {formatPrice(item.price)}
                            </span>
                          </div>
                          <span className="oc-item-total tabular-nums">
                            {formatPrice(item.price * item.qty)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div className="oc-card reveal mt-4">
                  <h2 className="oc-card-title">Delivery &amp; shipping details</h2>
                  <address className="oc-address">
                    {addressLines.map((line, i) => (
                      <span key={i}>{line}</span>
                    ))}
                  </address>
                  {lastOrder && (
                    <div className="oc-shipping-meta">
                      <p>
                        <strong>Courier:</strong> {lastOrder.courierName}
                      </p>
                      <p>
                        <strong>Zone:</strong> {lastOrder.zoneLabel}
                      </p>
                      <p>
                        <strong>Estimated delivery:</strong> {lastOrder.estimatedDeliveryLabel}
                      </p>
                      <p>
                        <strong>Chargeable package weight:</strong>{" "}
                        {formatWeightGrams(lastOrder.weightBreakdown.chargeableWeightGrams)} (Actual:{" "}
                        {formatWeightGrams(lastOrder.weightBreakdown.actualWeightGrams)} / Volumetric:{" "}
                        {formatWeightGrams(lastOrder.weightBreakdown.volumetricWeightGrams)})
                      </p>
                      <p>
                        <strong>Payment:</strong>{" "}
                        {lastOrder.paymentMethod === "cod" ? "Cash on Delivery (COD)" : "Prepaid"} ·{" "}
                        <strong>Status:</strong> {lastOrder.deliveryStatus}
                      </p>
                    </div>
                  )}
                </div>

                <aside className="roast-note roast-note-inline mt-4 reveal" aria-label="Roasting schedule">
                  <span className="roast-label">Roasted to order</span>
                  <span className="roast-text">{siteContent.roastScheduleNote}</span>
                </aside>
              </div>

              <div>
                <aside className="bag-summary reveal" aria-label="Order summary">
                  <div className="ck-summary-head">
                    <h2 className="bag-summary-title">Order total</h2>
                    <span className="bag-count tabular-nums">
                      {count} item{count === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="summary-row">
                    <span>Product Subtotal</span>
                    <span className="tabular-nums">{formatPrice(subtotal)}</span>
                  </div>
                  <div className="summary-row">
                    <span>
                      Discount{lastOrder?.discountCode ? ` (${lastOrder.discountCode})` : ""}
                    </span>
                    <span className="tabular-nums">
                      {discountAmount > 0 ? `−${formatPrice(discountAmount)}` : formatPrice(0)}
                    </span>
                  </div>
                  <div className="summary-row">
                    <span>Shipping Charge</span>
                    <span className="tabular-nums">
                      {lastOrder?.rateSource === "free_shipping"
                        ? "FREE SHIPPING"
                        : formatPrice(shippingCharge)}
                    </span>
                  </div>
                  <div className="summary-row">
                    <span>COD Fee</span>
                    <span className="tabular-nums">{formatPrice(codFee)}</span>
                  </div>
                  <div className="summary-row summary-total">
                    <span>Final Order Total</span>
                    <span className="tabular-nums">{formatPrice(finalTotal)}</span>
                  </div>

                  <div className="oc-actions oc-actions-stack">
                    <a
                      href="/account"
                      className="btn-pill btn-pill-dark w-full justify-center"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate("/account");
                      }}
                    >
                      Track in My Account
                      <ArrowRightIcon />
                    </a>
                    <a
                      href="/shop"
                      className="btn-pill btn-pill-outline w-full justify-center"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate("/shop");
                      }}
                    >
                      Continue shopping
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
