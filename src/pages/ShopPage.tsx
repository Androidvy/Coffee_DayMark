import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { RoastType } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import {
  seedInitialCatalogToFirestore,
  subscribeFilteredShopProducts,
  type CatalogProduct,
} from "../services/firebaseStore";
import { ProductCard } from "../components/ProductCard";

type FilterValue = "all" | RoastType;
type SortValue = "featured" | "price-asc" | "price-desc" | "name-asc";

const ROAST_FILTERS: { label: string; value: FilterValue }[] = [
  { label: "All coffee", value: "all" },
  { label: "Light", value: "light" },
  { label: "Medium", value: "medium" },
  { label: "Decaf", value: "decaf" },
];

export function ShopPage() {
  const {
    navigate,
    origins,
    siteContent,
    products: allCatalogProducts,
    catalogLoaded,
    catalogError,
    showToast,
  } = useCart();
  const { isAdmin } = useAuth();

  const [filter, setFilter] = useState<FilterValue>("all");
  const [originFilter, setOriginFilter] = useState<string>("all");
  const [sort, setSort] = useState<SortValue>("featured");
  const [queryText, setQueryText] = useState("");

  const [firestoreProducts, setFirestoreProducts] = useState<CatalogProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [seeding, setSeeding] = useState(false);

  const activeOrigins = useMemo(() => {
    const active = origins.filter((o) => o.active);
    const seen = new Set(active.map((o) => o.name.toLowerCase()));
    // Include any origin present on live Firestore products even if admin created custom origin text
    const extras = allCatalogProducts
      .map((p) => p.origin || p.category)
      .filter((name) => {
        if (!name) return false;
        const lower = name.toLowerCase();
        if (seen.has(lower)) return false;
        seen.add(lower);
        return true;
      })
      .map((name, idx) => ({
        id: `extra-${idx}`,
        name,
        description: "",
        active: true,
        sortOrder: 100 + idx,
      }));
    return [...active, ...extras];
  }, [origins, allCatalogProducts]);

  // Reuse the shared CartContext catalog listener when unfiltered to avoid a duplicate Firestore onSnapshot.
  // Only open a dedicated filtered query when the user chooses a roast or origin filter.
  const isUnfiltered = filter === "all" && originFilter === "all";

  useEffect(() => {
    if (isUnfiltered) {
      setFirestoreProducts(allCatalogProducts);
      setLoading(!catalogLoaded);
      setErrorMsg(catalogError);
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    const unsubscribe = subscribeFilteredShopProducts(
      {
        roast: filter,
        origin: originFilter,
        category: "all",
      },
      (items) => {
        setFirestoreProducts(items);
        setLoading(false);
        setErrorMsg(null);
      },
      (err) => {
        setErrorMsg(err.message || "Could not load products from Firebase Firestore.");
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [isUnfiltered, filter, originFilter, retryToken, allCatalogProducts, catalogLoaded, catalogError]);

  // Apply origin fallback for pre-migration docs missing `origin`, combine search & sort
  const visibleProducts = useMemo(() => {
    let source = isUnfiltered ? allCatalogProducts : firestoreProducts;

    // If querying origin directly returned 0 only because legacy docs lacked `origin` field
    if (
      originFilter !== "all" &&
      filter === "all" &&
      source.length === 0 &&
      allCatalogProducts.length > 0
    ) {
      source = allCatalogProducts.filter(
        (p) => (p.origin || p.category).toLowerCase() === originFilter.toLowerCase()
      );
    }

    const q = queryText.trim().toLowerCase();
    const filtered = source.filter((p) => {
      const originVal = (p.origin || p.category || "").toLowerCase();
      const matchesRoast = filter === "all" || p.roast === filter;
      const matchesOrigin =
        originFilter === "all" || originVal === originFilter.toLowerCase();
      const matchesQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        originVal.includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q);
      return matchesRoast && matchesOrigin && matchesQuery;
    });

    return [...filtered].sort((a, b) => {
      switch (sort) {
        case "price-asc":
          return a.price - b.price;
        case "price-desc":
          return b.price - a.price;
        case "name-asc":
          return a.name.localeCompare(b.name);
        default:
          return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      }
    });
  }, [isUnfiltered, firestoreProducts, allCatalogProducts, filter, originFilter, sort, queryText]);

  useRevealObserver(
    `${filter}-${originFilter}-${sort}-${queryText}-${visibleProducts.length}-${loading}`
  );

  const resetFilters = useCallback(() => {
    setFilter("all");
    setOriginFilter("all");
    setSort("featured");
    setQueryText("");
  }, []);

  const handleSeedFromShop = async () => {
    setSeeding(true);
    try {
      const res = await seedInitialCatalogToFirestore({ uploadImagesToStorage: true });
      showToast(
        `Seeded ${res.productsSeeded} coffees to Firestore (${res.storageUploaded} images uploaded to Storage).`
      );
      setRetryToken((n) => n + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not seed starter coffees.");
    } finally {
      setSeeding(false);
    }
  };

  const totalAvailableCount = allCatalogProducts.length || visibleProducts.length;
  const hasActiveFilters = filter !== "all" || originFilter !== "all" || queryText.trim().length > 0;

  return (
    <main id="shop">
      {/* Page title band */}
      <section className="shop-hero">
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
            <span aria-current="page">Shop coffee</span>
          </nav>
          <h1 className="shop-title fade-up delay-1">Find your daily brew.</h1>
          <p className="shop-lead fade-up delay-2">
            {loading && totalAvailableCount === 0
              ? "Loading fresh small-batch coffees from our roastery..."
              : `${totalAvailableCount} distinct coffee${totalAvailableCount === 1 ? "" : "s"}, all roasted fresh and packed for your morning ritual.`}
          </p>
        </div>
      </section>

      {/* Filters, search, count and sort */}
      <section className="shop-controls">
        <div className="dm-container">
          <div className="filter-bar shop-filter-row reveal">
            <div className="filter-chips" role="group" aria-label="Filter by roast">
              {ROAST_FILTERS.map((item) => {
                const active = filter === item.value;
                return (
                  <button
                    key={item.value}
                    className={`filter-chip whitespace-nowrap shrink-0${active ? " is-active" : ""}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(item.value)}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="shop-search-wrap">
              <Search size={16} className="shop-search-icon" aria-hidden="true" />
              <label className="sr-only" htmlFor="shopSearch">
                Search coffees by name, origin, or flavor notes
              </label>
              <input
                id="shopSearch"
                type="search"
                value={queryText}
                placeholder="Search name, origin, or notes..."
                className="shop-search-input"
                onChange={(e) => setQueryText(e.target.value)}
              />
              {queryText && (
                <button
                  type="button"
                  className="shop-search-clear"
                  aria-label="Clear search"
                  onClick={() => setQueryText("")}
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          {activeOrigins.length > 0 && (
            <div className="filter-chips mt-3 reveal" role="group" aria-label="Filter by coffee origin">
              <button
                type="button"
                className={`filter-chip whitespace-nowrap shrink-0${originFilter === "all" ? " is-active" : ""}`}
                aria-pressed={originFilter === "all"}
                onClick={() => setOriginFilter("all")}
              >
                All origins
              </button>
              {activeOrigins.map((origin) => (
                <button
                  key={origin.id}
                  type="button"
                  className={`filter-chip whitespace-nowrap shrink-0${
                    originFilter.toLowerCase() === origin.name.toLowerCase() ? " is-active" : ""
                  }`}
                  aria-pressed={originFilter.toLowerCase() === origin.name.toLowerCase()}
                  onClick={() => setOriginFilter(origin.name)}
                >
                  {origin.name}
                </button>
              ))}
            </div>
          )}

          <div className="result-bar reveal">
            <p className="result-count tabular-nums" aria-live="polite">
              {loading
                ? "Fetching coffees from Firestore…"
                : `${visibleProducts.length} coffee${visibleProducts.length === 1 ? "" : "s"}`}
            </p>
            <div className="sort-wrap">
              <label className="sort-label" htmlFor="sortSelect">
                Sort:
              </label>
              <select
                className="sort-select"
                id="sortSelect"
                aria-label="Sort products"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortValue)}
              >
                <option value="featured">Featured</option>
                <option value="price-asc">Price: low to high</option>
                <option value="price-desc">Price: high to low</option>
                <option value="name-asc">Name: A to Z</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      {/* Product grid */}
      <section className="shop-grid-section">
        <div className="dm-container">
          {errorMsg ? (
            <div className="shop-empty-state" role="alert">
              <div className="inline-flex items-center gap-2 mb-2 text-[#8f261d] font-bold">
                <AlertCircle size={18} aria-hidden="true" />
                <span>Unable to load coffees</span>
              </div>
              <p className="bag-empty-text">{errorMsg}</p>
              <button
                type="button"
                className="btn-pill btn-pill-outline"
                onClick={() => setRetryToken((n) => n + 1)}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>Try again</span>
              </button>
            </div>
          ) : loading ? (
            <div className="dm-grid-4" aria-busy="true" aria-label="Loading coffees">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((slot) => (
                <div className="shop-skeleton-card" key={slot}>
                  <div className="shop-skeleton-visual" />
                  <div className="shop-skeleton-line is-short" />
                  <div className="shop-skeleton-line is-title" />
                  <div className="shop-skeleton-line" />
                  <div className="shop-skeleton-line is-half" />
                </div>
              ))}
            </div>
          ) : visibleProducts.length > 0 ? (
            <div className="dm-grid-4" id="productGrid">
              {visibleProducts.map((product, index) => (
                <ProductCard key={product.id} product={product} index={index} showDescription />
              ))}
            </div>
          ) : hasActiveFilters ? (
            <div className="shop-empty-state reveal">
              <p className="bag-empty-title">
                No coffees matched {queryText.trim() ? `“${queryText.trim()}”` : "those filters"}.
              </p>
              <p className="bag-empty-text">
                Try searching a coffee name, origin (Colombia, Ethiopia, House Blend), or tasting note, or reset filters.
              </p>
              <button type="button" className="btn-pill btn-pill-outline" onClick={resetFilters}>
                Reset filters
              </button>
            </div>
          ) : (
            <div className="shop-empty-state reveal">
              <p className="bag-empty-title">
                {isAdmin ? "Your Firestore coffee catalog is empty." : "Fresh coffees are being roasted."}
              </p>
              <p className="bag-empty-text">
                {isAdmin
                  ? "Add coffees in the Admin Dashboard or seed the 8-coffee DAYMARK starter lineup to begin selling."
                  : "Check back shortly for our latest small-batch releases."}
              </p>
              {isAdmin && (
                <div className="flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    className="btn-pill btn-pill-dark"
                    disabled={seeding}
                    onClick={handleSeedFromShop}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    <span>{seeding ? "Seeding 8 coffees…" : "Seed 8 starter coffees"}</span>
                  </button>
                  <a
                    href="/admin"
                    className="btn-pill btn-pill-outline"
                    onClick={(e) => {
                      e.preventDefault();
                      navigate("/admin");
                    }}
                  >
                    Open Admin Dashboard
                  </a>
                </div>
              )}
            </div>
          )}

          <aside className="roast-note reveal" aria-label="Roasting schedule">
            <span className="roast-label">Roasted to order</span>
            <span className="roast-text">{siteContent.roastScheduleNote}</span>
          </aside>
        </div>
      </section>
    </main>
  );
}
