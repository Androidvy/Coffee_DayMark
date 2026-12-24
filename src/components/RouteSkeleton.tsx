interface RouteSkeletonProps {
  route?: string;
}

export function RouteSkeleton({ route = "/" }: RouteSkeletonProps) {
  const isShop = route === "/shop";
  const isProduct = route === "/product";
  const isAccount = route === "/account";
  const isAdmin = route === "/admin" || route === "/admin/shipping";
  const isAuth =
    route === "/login" ||
    route === "/signup" ||
    route === "/forgot-password" ||
    route === "/reset-password" ||
    route === "/auth/action";
  const isCartOrCheckout =
    route === "/cart" ||
    route === "/checkout" ||
    route === "/order-confirmation" ||
    route === "/payment-verification" ||
    route === "/payment-failed" ||
    route === "/payment-recovery";

  if (isAuth) {
    return (
      <main className="route-skel-auth" aria-busy="true" aria-label="Loading authentication page">
        <div className="route-skel-auth-card">
          <div className="route-skel-block is-brand" />
          <div className="route-skel-block is-heading" />
          <div className="route-skel-block is-line" />
          <div className="route-skel-block is-input" />
          <div className="route-skel-block is-input" />
          <div className="route-skel-block is-btn" />
        </div>
      </main>
    );
  }

  if (isAdmin) {
    return (
      <main className="route-skel-admin" aria-busy="true" aria-label="Loading admin dashboard">
        <aside className="route-skel-admin-side">
          <div className="route-skel-block is-brand-light" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div className="route-skel-block is-nav-item" key={i} />
          ))}
        </aside>
        <div className="route-skel-admin-main">
          <div className="route-skel-block is-heading" />
          <div className="route-skel-kpi-grid">
            {[0, 1, 2, 3, 4].map((i) => (
              <div className="route-skel-card" key={i}>
                <div className="route-skel-block is-short" />
                <div className="route-skel-block is-kpi" />
              </div>
            ))}
          </div>
          <div className="route-skel-panel" />
        </div>
      </main>
    );
  }

  if (isShop) {
    return (
      <main className="route-skel-page" aria-busy="true" aria-label="Loading shop">
        <section className="route-skel-shop-hero">
          <div className="dm-container">
            <div className="route-skel-block is-eyebrow-yellow" />
            <div className="route-skel-block is-hero-title-yellow" />
            <div className="route-skel-block is-lead-yellow" />
          </div>
        </section>
        <section className="route-skel-body">
          <div className="dm-container">
            <div className="route-skel-toolbar">
              <div className="route-skel-block is-chip" />
              <div className="route-skel-block is-chip" />
              <div className="route-skel-block is-chip" />
            </div>
            <div className="dm-grid-4">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((slot) => (
                <div className="shop-skeleton-card" key={slot}>
                  <div className="shop-skeleton-visual" />
                  <div className="shop-skeleton-line is-short" />
                  <div className="shop-skeleton-line is-title" />
                  <div className="shop-skeleton-line" />
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (isProduct) {
    return (
      <main className="route-skel-page" aria-busy="true" aria-label="Loading product">
        <section className="route-skel-body">
          <div className="dm-container">
            <div className="route-skel-block is-short" />
            <div className="route-skel-split">
              <div className="route-skel-product-media" />
              <div className="route-skel-stack">
                <div className="route-skel-block is-eyebrow" />
                <div className="route-skel-block is-heading" />
                <div className="route-skel-block is-line" />
                <div className="route-skel-block is-line" />
                <div className="route-skel-block is-btn" />
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (isAccount) {
    return (
      <main className="route-skel-page" aria-busy="true" aria-label="Loading account">
        <section className="route-skel-body">
          <div className="dm-container">
            <div className="route-skel-account-head">
              <div className="route-skel-avatar" />
              <div className="route-skel-stack is-tight">
                <div className="route-skel-block is-heading" />
                <div className="route-skel-block is-short" />
              </div>
            </div>
            <div className="route-skel-kpi-grid is-three">
              {[0, 1, 2].map((i) => (
                <div className="route-skel-card" key={i}>
                  <div className="route-skel-block is-short" />
                  <div className="route-skel-block is-kpi" />
                </div>
              ))}
            </div>
            <div className="route-skel-panel" />
          </div>
        </section>
      </main>
    );
  }

  if (isCartOrCheckout) {
    return (
      <main className="route-skel-page" aria-busy="true" aria-label="Loading checkout">
        <section className="route-skel-body">
          <div className="dm-container">
            <div className="route-skel-block is-heading" />
            <div className="route-skel-split is-checkout">
              <div className="route-skel-panel" />
              <div className="route-skel-panel is-short" />
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="route-skel-page" aria-busy="true" aria-label="Loading page">
      <section className="route-skel-body">
        <div className="dm-container">
          <div className="route-skel-block is-eyebrow" />
          <div className="route-skel-block is-heading" />
          <div className="route-skel-block is-line" />
          <div className="route-skel-panel" />
        </div>
      </section>
    </main>
  );
}
