import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { PRODUCTS, RoastType } from "../data/products";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import { ProductCard } from "../components/ProductCard";

type FilterValue = "all" | RoastType;
type SortValue = "featured" | "price-asc" | "price-desc" | "name-asc";

const FILTERS: { label: string; value: FilterValue }[] = [
  { label: "All coffee", value: "all" },
  { label: "Light", value: "light" },
  { label: "Medium", value: "medium" },
  { label: "Decaf", value: "decaf" },
];

export function ShopPage() {
  const { navigate } = useCart();
  const [filter, setFilter] = useState<FilterValue>("all");
  const [sort, setSort] = useState<SortValue>("featured");
  const [query, setQuery] = useState("");

  const visibleProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = PRODUCTS.filter((p) => {
      const matchesRoast = filter === "all" || p.roast === filter;
      const matchesQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q);
      return matchesRoast && matchesQuery;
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
          return PRODUCTS.indexOf(a) - PRODUCTS.indexOf(b);
      }
    });
  }, [filter, sort, query]);

  useRevealObserver(`${filter}-${sort}-${query}`);

  const resetFilters = () => {
    setFilter("all");
    setSort("featured");
    setQuery("");
  };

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
            Four distinct coffees, all roasted fresh and packed for your morning ritual.
          </p>
        </div>
      </section>

      {/* Filters, search, count and sort */}
      <section className="shop-controls">
        <div className="dm-container">
          <div className="filter-bar shop-filter-row reveal">
            <div className="filter-chips" role="group" aria-label="Filter by roast">
              {FILTERS.map((item) => {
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
                value={query}
                placeholder="Search flavor notes or origin..."
                className="shop-search-input"
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="shop-search-clear"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          <div className="result-bar reveal">
            <p className="result-count tabular-nums" aria-live="polite">
              {visibleProducts.length} coffee{visibleProducts.length === 1 ? "" : "s"}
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
          {visibleProducts.length > 0 ? (
            <div className="dm-grid-4" id="productGrid">
              {visibleProducts.map((product, index) => (
                <ProductCard key={product.id} product={product} index={index} />
              ))}
            </div>
          ) : (
            <div className="shop-empty-state reveal">
              <p className="bag-empty-title">No coffees matched &ldquo;{query.trim()}&rdquo;.</p>
              <p className="bag-empty-text">
                Try another tasting note (like chocolate, cherry, or peach) or reset your filters.
              </p>
              <button type="button" className="btn-pill btn-pill-outline" onClick={resetFilters}>
                Reset filters
              </button>
            </div>
          )}

          <aside className="roast-note reveal" aria-label="Roasting schedule">
            <span className="roast-label">Roasted to order</span>
            <span className="roast-text">
              We roast Monday–Thursday and ship at peak freshness.
            </span>
          </aside>
        </div>
      </section>
    </main>
  );
}
