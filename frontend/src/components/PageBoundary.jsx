import { Component } from "react";

// Around every tab whose code is fetched separately (lazyPage.js): if that
// fails, this tab says so and the rest of the app carries on.
export default class PageBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err) {
    console.error("page failed", err);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="fd-card fd-page-failed" role="alert">
        <p>This page couldn&apos;t load. Check your connection and try again.</p>
        <button type="button" className="fd-btn fd-btn--start" onClick={() => window.location.reload()}>
          Try again
        </button>
      </section>
    );
  }
}
