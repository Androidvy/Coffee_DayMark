import { FormEvent, useMemo, useState } from "react";
import { MessageSquarePlus, Star } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { submitCustomerReview } from "../services/firebaseStore";
import { buildAuthRouteUrl } from "../utils/authRedirect";
import { ArrowRightIcon } from "./Icons";

function formatReviewDate(iso?: string): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function CustomerReviewsSection() {
  const {
    navigate,
    products,
    reviews,
    reviewsLoaded,
    reviewsError,
    showToast,
  } = useCart();
  const { user, isVerified, profile } = useAuth();
  const [selectedProduct, setSelectedProduct] = useState<string>("all");
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reviewForm, setReviewForm] = useState({
    productId: "",
    rating: 5,
    city: "",
    brewMethod: "V60 Pour-over",
    title: "",
    quote: "",
  });

  const visibleReviews = useMemo(() => {
    if (selectedProduct === "all") return reviews;
    return reviews.filter((r) => r.productId === selectedProduct);
  }, [reviews, selectedProduct]);

  const avgRating = useMemo(() => {
    if (reviews.length === 0) return null;
    const sum = reviews.reduce((acc, r) => acc + r.rating, 0);
    return sum / reviews.length;
  }, [reviews]);

  const avgRatingLabel = avgRating === null ? null : avgRating.toFixed(1);
  const filledSummaryStars = avgRating === null ? 0 : Math.round(avgRating);

  const openReviewForm = () => {
    if (!user) {
      showToast("Sign in or create an account to write a review.");
      const returnTo = `${window.location.pathname}${window.location.search}#reviews`;
      navigate(buildAuthRouteUrl("login", returnTo));
      return;
    }
    if (!isVerified) {
      showToast("Verify your email in My Account to share a review.");
      navigate("/account");
      return;
    }
    setShowForm(true);
  };

  const handleReviewSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      const returnTo = `${window.location.pathname}${window.location.search}#reviews`;
      navigate(buildAuthRouteUrl("login", returnTo));
      return;
    }
    if (!isVerified) {
      navigate("/account");
      return;
    }
    const chosenId = reviewForm.productId || products[0]?.id || "first-light";
    const chosenProduct = products.find((p) => p.id === chosenId) || products[0];
    if (!reviewForm.title.trim() || !reviewForm.quote.trim() || !reviewForm.city.trim()) {
      showToast("Please complete city, headline, and tasting review.");
      return;
    }

    setSubmitting(true);
    try {
      await submitCustomerReview({
        userId: user.uid,
        author:
          profile?.displayName ||
          user.displayName ||
          user.email?.split("@")[0] ||
          "DAYMARK Customer",
        city: reviewForm.city.trim(),
        productId: chosenId,
        productName: chosenProduct?.name || "DAYMARK Coffee",
        rating: reviewForm.rating,
        title: reviewForm.title.trim(),
        quote: reviewForm.quote.trim(),
        brewMethod: reviewForm.brewMethod.trim() || "Pour-over",
      });
      setReviewForm({
        productId: "",
        rating: 5,
        city: "",
        brewMethod: "V60 Pour-over",
        title: "",
        quote: "",
      });
      setShowForm(false);
      showToast("Thank you — your review is now live.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not submit review.");
    } finally {
      setSubmitting(false);
    }
  };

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
            <div
              className="reviews-stars"
              aria-label={
                avgRatingLabel
                  ? `Rated ${avgRatingLabel} out of 5 across ${reviews.length} customer reviews`
                  : "No customer reviews yet"
              }
            >
              {Array.from({ length: 5 }).map((_, i) => (
                <Star
                  key={i}
                  size={16}
                  fill={i < filledSummaryStars ? "#FDC244" : "none"}
                  color="#26231B"
                  strokeWidth={1.6}
                />
              ))}
            </div>
            <span className="reviews-avg tabular-nums">
              {!reviewsLoaded
                ? "Loading reviews…"
                : avgRatingLabel
                  ? `${avgRatingLabel} / 5 average · ${reviews.length} customer review${
                      reviews.length === 1 ? "" : "s"
                    }`
                  : "No customer reviews yet"}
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
          {products.map((product) => {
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
          <button
            type="button"
            className="filter-chip whitespace-nowrap shrink-0"
            onClick={() => {
              if (showForm) {
                setShowForm(false);
                return;
              }
              openReviewForm();
            }}
          >
            <MessageSquarePlus size={14} className="inline mr-1" aria-hidden="true" />
            {showForm ? "Cancel review" : "Write a review"}
          </button>
        </div>

        {showForm && user && isVerified && (
          <form className="admin-card mb-6 reveal" onSubmit={handleReviewSubmit}>
            <h3 className="admin-card-title">Share your morning brew notes</h3>
            <div className="ck-fields ck-fields-2">
              <div>
                <label className="ck-label" htmlFor="revProduct">Coffee</label>
                <select
                  id="revProduct"
                  className="ck-input"
                  value={reviewForm.productId || products[0]?.id || ""}
                  onChange={(e) => setReviewForm((f) => ({ ...f, productId: e.target.value }))}
                >
                  {products.length > 0 ? (
                    products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))
                  ) : (
                    <option value="first-light">DAYMARK Coffee</option>
                  )}
                </select>
              </div>
              <div>
                <label className="ck-label" htmlFor="revRating">Rating</label>
                <select
                  id="revRating"
                  className="ck-input"
                  value={reviewForm.rating}
                  onChange={(e) => setReviewForm((f) => ({ ...f, rating: Number(e.target.value) }))}
                >
                  <option value={5}>5 Stars</option>
                  <option value={4}>4 Stars</option>
                  <option value={3}>3 Stars</option>
                  <option value={2}>2 Stars</option>
                  <option value={1}>1 Star</option>
                </select>
              </div>
              <div>
                <label className="ck-label" htmlFor="revCity">City</label>
                <input
                  id="revCity"
                  type="text"
                  className="ck-input"
                  placeholder="e.g. Bengaluru"
                  value={reviewForm.city}
                  onChange={(e) => setReviewForm((f) => ({ ...f, city: e.target.value }))}
                  required
                />
              </div>
              <div>
                <label className="ck-label" htmlFor="revMethod">Brew method</label>
                <input
                  id="revMethod"
                  type="text"
                  className="ck-input"
                  placeholder="V60 Pour-over / AeroPress"
                  value={reviewForm.brewMethod}
                  onChange={(e) => setReviewForm((f) => ({ ...f, brewMethod: e.target.value }))}
                />
              </div>
            </div>
            <div className="mt-3">
              <label className="ck-label" htmlFor="revTitle">Headline</label>
              <input
                id="revTitle"
                type="text"
                className="ck-input"
                placeholder="Summarize your cup"
                value={reviewForm.title}
                onChange={(e) => setReviewForm((f) => ({ ...f, title: e.target.value }))}
                required
              />
            </div>
            <div className="mt-3">
              <label className="ck-label" htmlFor="revQuote">Your review</label>
              <textarea
                id="revQuote"
                rows={3}
                className="ck-input"
                placeholder="Tell others how it brewed and tasted..."
                value={reviewForm.quote}
                onChange={(e) => setReviewForm((f) => ({ ...f, quote: e.target.value }))}
                required
              />
            </div>
            <div className="mt-3">
              <button type="submit" className="btn-pill btn-pill-dark" disabled={submitting}>
                {submitting ? "Publishing…" : "Publish review"}
                <ArrowRightIcon />
              </button>
            </div>
          </form>
        )}

        {reviewsError ? (
          <div className="shop-empty-state reveal" role="alert">
            <p className="bag-empty-title">Could not load customer reviews.</p>
            <p className="bag-empty-text">{reviewsError}</p>
          </div>
        ) : !reviewsLoaded ? (
          <div className="reviews-grid" aria-busy="true" aria-label="Loading customer reviews">
            {[0, 1, 2].map((slot) => (
              <div className="shop-skeleton-card" key={slot}>
                <div className="shop-skeleton-line is-short" />
                <div className="shop-skeleton-line is-title" />
                <div className="shop-skeleton-line" />
                <div className="shop-skeleton-line is-half" />
              </div>
            ))}
          </div>
        ) : visibleReviews.length === 0 ? (
          <div className="shop-empty-state reveal">
            <p className="bag-empty-title">
              {reviews.length === 0
                ? "No reviews yet."
                : "No reviews for this coffee yet."}
            </p>
            <p className="bag-empty-text">
              {reviews.length === 0
                ? "Be the first verified customer to share your tasting notes."
                : "Try another coffee filter or share your experience with this roast."}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              {selectedProduct !== "all" && (
                <button
                  type="button"
                  className="btn-pill btn-pill-outline"
                  onClick={() => setSelectedProduct("all")}
                >
                  Show all reviews
                </button>
              )}
              <button
                type="button"
                className="btn-pill btn-pill-dark"
                onClick={openReviewForm}
              >
                Write a review
                <ArrowRightIcon />
              </button>
            </div>
          </div>
        ) : (
          <div className="reviews-grid">
            {visibleReviews.map((review, idx) => {
              const dateLabel = formatReviewDate(review.createdAt);
              return (
                <article
                  key={review.id}
                  className="review-card reveal"
                  style={{ "--reveal-delay": `${(idx % 3) * 0.08}s` } as React.CSSProperties}
                >
                  <div className="review-card-top">
                    <div className="reviews-stars" aria-label={`${review.rating} out of 5 stars`}>
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star
                          key={i}
                          size={14}
                          fill={i < review.rating ? "#FDC244" : "none"}
                          color="#26231B"
                          strokeWidth={1.6}
                        />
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
                        {review.city ? `${review.city} · ` : ""}
                        {review.productName}
                        {dateLabel ? ` · ${dateLabel}` : ""}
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
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
