import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Compass,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { fetchRecommendations } from "../api.js";
import {
  formatTimestamp,
  getAnimeId,
  normalizeText,
} from "../lib/catalog.js";
import AnimeCard from "./AnimeCard.jsx";

const DEFAULT_TITLE = "Anime Watcher — This week in anime";

function isPlainLeftClick(event) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function matchesQuery(item, query) {
  const tokens = normalizeText(query).trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = normalizeText(
    [item.title, item.episode, getAnimeId(item.detail_url)].join(" "),
  );
  return tokens.every((token) => haystack.includes(token));
}

export default function RecommendationsPage({
  onGoHome,
  onOpenAnime,
  starredIds,
  pendingStars,
  onToggleStar,
}) {
  const [state, setState] = useState({
    status: "loading",
    data: null,
    error: null,
  });
  const [reloadToken, setReloadToken] = useState(0);
  const [query, setQuery] = useState("");

  useEffect(() => {
    document.title = "Daily recommendations — Anime Watcher";
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let ignore = false;
    fetchRecommendations(controller.signal)
      .then((data) => {
        if (ignore) return;
        setState({ status: "ready", data, error: null });
      })
      .catch((error) => {
        if (ignore || error.name === "AbortError") return;
        setState({
          status: "error",
          data: null,
          error: error.message,
        });
      });
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [reloadToken]);

  const items = useMemo(() => state.data?.items ?? [], [state.data]);
  const meta = state.data?.meta ?? null;
  const filteredItems = useMemo(
    () => items.filter((item) => matchesQuery(item, query)),
    [items, query],
  );
  const snapshot = formatTimestamp(meta?.scraped_at);
  const sourceUrl = meta?.source_url || "https://www.agedm.io/recommend";

  function retry() {
    setState({ status: "loading", data: null, error: null });
    setReloadToken((token) => token + 1);
  }

  function goHomeWithEvent(event) {
    if (isPlainLeftClick(event)) {
      event.preventDefault();
      onGoHome();
    }
  }

  const queryText = query.trim();

  return (
    <div className="recommend-page">
      <div className="recommend-inner">
        <nav className="detail-crumbs" aria-label="Breadcrumb">
          <a href="/" onClick={goHomeWithEvent}>
            <ArrowLeft size={15} aria-hidden="true" />
            Weekly index
          </a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Daily recommendations</span>
        </nav>

        <header className="recommend-hero">
          <p className="hero-eyebrow">
            <span className="hero-eyebrow-dot" aria-hidden="true" />
            <span lang="zh-Hans-CN">每日推荐</span>
            <span className="hero-eyebrow-slash" aria-hidden="true">
              /
            </span>
            Daily recommendations
          </p>
          <h1>
            Picked for{" "}
            <br />
            <em>today.</em>
          </h1>
          {meta && (
            <dl className="hero-stats recommend-stats">
              <div>
                <dt>Daily picks</dt>
                <dd>{meta.count}</dd>
              </div>
              <div>
                <dt>Source pages</dt>
                <dd>{String(meta.page_count).padStart(2, "0")}</dd>
              </div>
              <div className="hero-stats__snapshot">
                <dt>Latest snapshot</dt>
                <dd aria-label={snapshot.full}>
                  <span>{snapshot.date}</span>
                  <small>
                    {snapshot.time}
                    {snapshot.zone ? ` ${snapshot.zone}` : ""}
                  </small>
                </dd>
              </div>
            </dl>
          )}
        </header>

        {state.status === "loading" && (
          <section
            className="recommend-state"
            role="status"
            aria-live="polite"
          >
            <div className="loading-orbit" aria-hidden="true" />
            <p className="state-kicker">每日推荐 / Daily recommendations</p>
            <h2>Opening today&apos;s shelf.</h2>
            <p>Gathering the scraped picks…</p>
          </section>
        )}

        {state.status === "error" && (
          <section className="recommend-state recommend-state--error" role="alert">
            <div className="error-mark" aria-hidden="true">
              !
            </div>
            <p className="state-kicker">Recommendations unavailable</p>
            <h2>Today&apos;s picks didn&apos;t load.</h2>
            <p>{state.error}</p>
            <div className="recommend-state__actions">
              <button type="button" className="state-button" onClick={retry}>
                <RefreshCw size={15} aria-hidden="true" />
                Try again
              </button>
              <a className="recommend-source-link" href="/" onClick={goHomeWithEvent}>
                <ArrowLeft size={14} aria-hidden="true" />
                Back to weekly index
              </a>
            </div>
          </section>
        )}

        {state.status === "ready" && meta && (
          <section
            className="recommend-catalog"
            aria-labelledby="recommend-list-heading"
          >
            <div className="recommend-toolbar">
              <div className="recommend-toolbar__heading">
                <p className="recommend-kicker">
                  <Compass size={14} aria-hidden="true" />
                  From the source
                </p>
                <h2 id="recommend-list-heading">Daily picks</h2>
              </div>

              <label className="recommend-search">
                <Search size={16} aria-hidden="true" />
                <span className="sr-only">Filter recommendations</span>
                <input
                  type="search"
                  value={query}
                  placeholder="Filter picks by title or episode…"
                  autoComplete="off"
                  spellCheck="false"
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear recommendation filter"
                    onClick={() => setQuery("")}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </label>

              <div className="recommend-toolbar__links">
                <a
                  className="recommend-source-link"
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Source page
                  <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              </div>
            </div>

            <p className="results-summary recommend-summary" role="status" aria-live="polite">
              <strong>{filteredItems.length}</strong>{" "}
              {filteredItems.length === 1 ? "pick" : "picks"}
              {queryText
                ? ` matching “${queryText}”`
                : ` from ${meta.page_count} source ${
                    meta.page_count === 1 ? "page" : "pages"
                  }`}
              {queryText && filteredItems.length !== items.length && (
                <button
                  type="button"
                  className="reset-inline"
                  onClick={() => setQuery("")}
                >
                  Clear filter
                </button>
              )}
            </p>

            {filteredItems.length > 0 ? (
              <div className="anime-grid recommend-grid">
                {filteredItems.map((item, index) => {
                  const animeId = getAnimeId(item.detail_url);
                  return (
                    <AnimeCard
                      key={item.detail_url}
                      item={item}
                      priority={index < 6}
                      starred={starredIds?.has(animeId) ?? false}
                      starBusy={pendingStars?.has(animeId) ?? false}
                      onToggleStar={onToggleStar}
                      onOpenAnime={onOpenAnime}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="empty-state recommend-empty">
                <div className="empty-icon" aria-hidden="true">
                  <Compass size={26} />
                </div>
                <h3>No picks match “{queryText}”.</h3>
                <p>
                  Try a shorter title, an episode number, or clear the filter
                  to see all {items.length} daily picks.
                </p>
                <button
                  type="button"
                  className="state-button"
                  onClick={() => setQuery("")}
                >
                  Show all picks
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
