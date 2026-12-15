import { useMemo, useState } from "react";
import { Star } from "lucide-react";
import { CUSTOMER_REVIEWS, PRODUCTS } from "../data/products";
import { useCart } from "../context/CartContext";
import { ArrowRightIcon } from "./Icons";

export function CustomerReviewsSection() {
  const { navigate } = useCart();
  const [selectedProduct, setSelectedProduct] = useState<string>("all");

  const visibleReviews = useMemo(() => {
    if (selectedProduct === "all") return CUSTOMER_REVIEWS;
    return CUSTOMER_REVIEWS.filter((r) => r.productId === selectedProduct);
  }, [selectedProduct]);

  return (
    <section className="reviews-section" id="reviews" aria-labelledby="reviewsTitle">
      <div className="dm-container">
        <div className="reviews-head reveal">
          <div>
            <p className="eyebrow eyebrow-muted">Customer Reviews</p>
            <h2 className="section-title" id="reviewsTitle">
              Loved by daily drinkers.
            </h2>
          </div>

          <div className="reviews-summary-meta">
            <div className="reviews-stars" aria-label="Rated 5 out of 5 across customer reviews">
              {Array.from({ length: 5 }).map((_, i) => (
                <Star key={i} size={16} fill="#FDC244" color="#26231B" strokeWidth={1.6} />
              ))}
            </div>
            <span className="reviews-avg tabular-nums">
              5.0 / 5 average · {CUSTOMER_REVIEWS.length} verified roast reviews
            </span>
          </div>
        </div>

        <div className="reviews-filter-bar reveal" role="group" aria-label="Filter reviews by coffee">
          <button
            type="button"
            className={`filter-chip whitespace-nowrap shrink-0${selectedProduct === "all" ? " is-active" : ""}`}
            aria-pressed={selectedProduct === "all"}
            onClick={() => setSelectedProduct("all")}
          >
            All coffees
          </button>
          {PRODUCTS.map((product) => {
            const active = selectedProduct === product.id;
            return (
              <button
                key={product.id}
                type="button"
                className={`filter-chip whitespace-nowrap shrink-0${active ? " is-active" : ""}`}
                aria-pressed={active}
                onClick={() => setSelectedProduct(product.id)}
              >
                {product.name}
              </button>
            );
          })}
        </div>

        <div className="reviews-grid">
          {visibleReviews.map((review, idx) => (
            <article
              key={review.id}
              className="review-card reveal"
              style={{ "--reveal-delay": `${(idx % 3) * 0.08}s` } as React.CSSProperties}
            >
              <div className="review-card-top">
                <div className="reviews-stars" aria-label={`${review.rating} out of 5 stars`}>
                  {Array.from({ length: review.rating }).map((_, i) => (
                    <Star key={i} size={14} fill="#FDC244" color="#26231B" strokeWidth={1.6} />
                  ))}
                </div>
                <span className="review-meta-line">{review.brewMethod}</span>
              </div>

              <h3 className="review-title">{review.title}</h3>
              <p className="review-quote">&ldquo;{review.quote}&rdquo;</p>

              <footer className="review-footer">
                <div>
                  <span className="review-author">{review.author}</span>
                  <span className="review-origin">
                    {review.city} · {review.productName}
                  </span>
                </div>
                <a
                  href={`/product?id=${review.productId}`}
                  className="review-product-link whitespace-nowrap shrink-0"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(`/product?id=${review.productId}`);
                  }}
                >
                  View roast
                  <ArrowRightIcon />
                </a>
              </footer>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
