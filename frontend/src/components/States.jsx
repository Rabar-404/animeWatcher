import { RefreshCw, SearchX } from "lucide-react";

export function LoadingState() {
  return (
    <section className="loading-screen" role="status" aria-live="polite">
      <div className="loading-orbit" aria-hidden="true" />
      <p className="state-kicker">一周更新 / Weekly anime index</p>
      <h1 className="state-title">Setting the stage.</h1>
      <p className="state-copy">Gathering this week&apos;s listings…</p>
    </section>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <section className="error-screen" role="alert">
      <div className="error-mark" aria-hidden="true">
        !
      </div>
      <p className="state-kicker">Connection interrupted</p>
      <h1 className="state-title">The signal dropped.</h1>
      <p className="state-copy">{message}</p>
      <button type="button" className="state-button" onClick={onRetry}>
        <RefreshCw size={16} aria-hidden="true" />
        Try again
      </button>
    </section>
  );
}

export function EmptyState({ query, dayLabel, onReset }) {
  const hasQuery = Boolean(query.trim());
  const description = [
    hasQuery ? `for “${query.trim()}”` : "",
    dayLabel ? `on ${dayLabel}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">
        <SearchX size={26} />
      </div>
      <h3>No titles in this frame.</h3>
      <p>
        Nothing matches {description || "these filters"}. Try a shorter title,
        an episode number, or another update day.
      </p>
      <button type="button" className="state-button" onClick={onReset}>
        Clear all filters
      </button>
    </div>
  );
}

