import React from "react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message || "An unexpected error occurred.";
    try {
      const parsed = JSON.parse(readable) as { error?: string; operationType?: string; path?: string };
      if (parsed && parsed.error) {
        readable = `Database operation (${parsed.operationType || "request"} on ${parsed.path || "document"}): ${parsed.error}`;
      }
    } catch {
      /* keep raw message */
    }
    return { hasError: true, message: readable };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <main className="dm-container" style={{ paddingBlock: "5rem" }}>
          <div className="admin-card" style={{ maxWidth: "40rem", marginInline: "auto" }}>
            <p className="eyebrow eyebrow-muted">Something went wrong</p>
            <h1 className="section-title" style={{ fontSize: "2rem" }}>
              We hit a snag loading this view.
            </h1>
            <p className="approach-text mt-2">{this.state.message}</p>
            <div className="benefit-hero-actions mt-4">
              <button
                type="button"
                className="btn-pill btn-pill-dark"
                onClick={() => window.location.reload()}
              >
                Reload page
              </button>
              <a
                href="/"
                className="btn-pill btn-pill-outline"
                onClick={(e) => {
                  e.preventDefault();
                  window.location.href = "/";
                }}
              >
                Back to home
              </a>
            </div>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
