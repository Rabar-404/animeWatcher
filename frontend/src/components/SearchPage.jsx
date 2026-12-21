import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  RefreshCw,
  Search,
  SearchX,
  Sparkles,
  X,
} from "lucide-react";
import { searchAnime } from "../api.js";
import { classifyEpisode, displayEpisode } from "../lib/catalog.js";
import Poster from "./Poster.jsx";
import StarToggle from "./StarToggle.jsx";

const DEFAULT_TITLE = "Anime Watcher — This week in anime";
const SUGGESTIONS = ["龙珠", "异世界", "进击的巨人", "柯南", "火影"];

function isPlainLeftClick(event) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function keywords(value) {
  return Array.from(
    new Set(
      String(value || "")
        .split(/[\s,，/、]+/)
        .map((word) => word.trim())
        .filter(Boolean),
    ),
  );
}

function SearchResultCard({
  item,
  onOpenAnime,
  starred,
  starBusy,
  onToggleStar,
}) {
  const metadata = item.metadata || {};
  const episode = displayEpisode(item.episode);
  const episodeKind = classifyEpisode(item.episode);
  const metaParts = [
    metadata["动画种类"],
    metadata["首播时间"],
    metadata["制作公司"],
  ]
    .filter(Boolean)
    .slice(0, 3);
  const genres = keywords(
    `${metadata["剧情类型"] || ""} ${metadata["标签"] || ""}`,
  ).slice(0, 4);
  const href = `/anime/${item.anime_id}`;

  function handleInternalLink(event) {
    if (isPlainLeftClick(event)) {
      event.preventDefault();
      onOpenAnime(item.anime_id);
    }
  }

  return (
    <article className="search-card">
      <a
        className="search-card__cover"
        href={href}
        onClick={handleInternalLink}
        aria-label={`View anime details: ${item.title}`}
      >
        <Poster
          item={item}
          alt={`${item.title} cover`}
          loading="lazy"
        />
        {episode && (
          <span className={`episode-badge episode-badge--${episodeKind}`}>
            {episode}
          </span>
        )}
      </a>

      <div className="search-card__body">
        <div className="search-card__head">
          <div className="search-card__heading">
            {item.in_weekly_catalog && (
              <span className="weekly-mark">
                <Sparkles size={11} aria-hidden="true" />
                This week
              </span>
            )}
            <h3>
              <a href={href} onClick={handleInternalLink}>
                {item.title}
              </a>
            </h3>
          </div>
          <StarToggle
            className="star-toggle--inline"
            title={item.title}
            starred={starred}
            busy={starBusy}
            onToggle={() => onToggleStar(item)}
          />
        </div>

        {metaParts.length > 0 && (
          <p className="search-card__meta">{metaParts.join(" · ")}</p>
        )}

        {item.description && (
          <p className="search-card__desc">{item.description}</p>
        )}

        <div className="search-card__footer">
          <div className="search-card__genres">
            {genres.map((genre) => (
              <span key={genre}>{genre}</span>
            ))}
          </div>
          <a
            className="search-card__open"
            href={href}
            onClick={handleInternalLink}
          >
            View details
            <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        </div>
      </div>
    </article>
  );
}

export default function SearchPage({
  initialQuery = "",
  onSearch,
  onGoHome,
  onOpenAnime,
  starredIds,
  pendingStars,
  onToggleStar,
}) {
  const [input, setInput] = useState(initialQuery);
  const [searchState, setSearchState] = useState(
    initialQuery
      ? { status: "loading", data: null, error: null }
      : { status: "idle", data: null, error: null },
  );
  const [reloadToken, setReloadToken] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!initialQuery) inputRef.current?.focus();
  }, [initialQuery]);

  useEffect(() => {
    document.title = initialQuery
      ? `Search: ${initialQuery} — Anime Watcher`
      : "Search all anime — Anime Watcher";
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, [initialQuery]);

  useEffect(() => {
    if (!initialQuery) return undefined;
    const controller = new AbortController();
    let ignore = false;
    searchAnime(initialQuery, controller.signal)
      .then((data) => {
        if (ignore) return;
        setSearchState({ status: "ready", data, error: null });
      })
      .catch((error) => {
        if (ignore || error.name === "AbortError") return;
        setSearchState({
          status: "error",
          data: null,
          error: error.message,
        });
      });
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [initialQuery, reloadToken]);

  function retrySearch() {
    setSearchState({ status: "loading", data: null, error: null });
    setReloadToken((token) => token + 1);
  }

  function handleSubmit(event) {
    event.preventDefault();
    const query = input.trim();
    if (!query) return;
    if (query === initialQuery) {
      if (searchState.status === "error") retrySearch();
      return;
    }
    onSearch(query);
  }

  function runSuggestion(query) {
    setInput(query);
    onSearch(query);
  }

  function goHomeWithEvent(event) {
    if (isPlainLeftClick(event)) {
      event.preventDefault();
      onGoHome();
    }
  }

  function clearSearch() {
    setInput("");
    if (initialQuery) onGoHome();
    else inputRef.current?.focus();
  }

  const data = searchState.data;
  const ready = searchState.status === "ready" && data;
  const items = data?.items ?? [];

  return (
    <div className="search-page">
      <div className="search-inner">
        <nav className="detail-crumbs" aria-label="Breadcrumb">
          <a href="/" onClick={goHomeWithEvent}>
            <ArrowLeft size={15} aria-hidden="true" />
            Weekly index
          </a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">
            {initialQuery ? `Search: ${initialQuery}` : "Search all anime"}
          </span>
        </nav>

        <header className="search-hero">
          <p className="hero-eyebrow">
            <span className="hero-eyebrow-dot" aria-hidden="true" />
            <span lang="zh-Hans-CN">全站搜索</span>
            <span className="hero-eyebrow-slash" aria-hidden="true">
              /
            </span>
            All-anime search
          </p>
          <h1 id="search-title">
            Search every
            <br />
            <em>story.</em>
          </h1>
          <p className="search-lede">
            Look beyond this week&apos;s drop. Search the site&apos;s complete
            anime archive by title, alternate name, genre, studio, or keyword —
            every result page is gathered and every match is shown below.
          </p>

          <form className="global-search-form" role="search" onSubmit={handleSubmit}>
            <Search
              className="global-search-form__icon"
              size={21}
              aria-hidden="true"
            />
            <label className="sr-only" htmlFor="global-search-input">
              Search all anime
            </label>
            <input
              ref={inputRef}
              id="global-search-input"
              type="search"
              value={input}
              maxLength={64}
              placeholder="Try “龙珠” or “异世界”…"
              autoComplete="off"
              spellCheck="false"
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && input) setInput("");
              }}
            />
            {input && (
              <button
                type="button"
                className="global-search-clear"
                aria-label="Clear search input"
                onClick={() => setInput("")}
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
            <button
              type="submit"
              className="global-search-submit"
              disabled={!input.trim()}
            >
              <Search size={15} aria-hidden="true" />
              Search all
            </button>
          </form>

          <div className="search-suggestions" aria-label="Example searches">
            <span>Try</span>
            {SUGGESTIONS.map((word) => (
              <button
                type="button"
                key={word}
                lang="zh-Hans-CN"
                onClick={() => runSuggestion(word)}
              >
                {word}
              </button>
            ))}
          </div>
        </header>

        {searchState.status === "idle" && (
          <section className="search-panel search-panel--idle">
            <div className="search-empty-mark" aria-hidden="true">
              <Search size={25} />
            </div>
            <h2>Start with a title, a genre, or a studio.</h2>
            <p>
              This searches every result page in the source archive — not only
              the anime currently listed in the weekly tab.
            </p>
            <ul className="search-feature-list">
              <li>
                <Check size={14} aria-hidden="true" />
                Matches English, Chinese, and original titles
              </li>
              <li>
                <Check size={14} aria-hidden="true" />
                Fetches every paginated result
              </li>
              <li>
                <Check size={14} aria-hidden="true" />
                Click any result to watch or download episodes
              </li>
            </ul>
          </section>
        )}

        {searchState.status === "loading" && (
          <section className="search-loading" role="status" aria-live="polite">
            <div className="loading-orbit" aria-hidden="true" />
            <p className="state-kicker">All-anime search</p>
            <h2>
              Searching every page for <span>“{initialQuery}”</span>…
            </h2>
            <p>
              Collecting every result page. Broad queries can take a few
              moments — if the source asks us to slow down, we wait and resume
              automatically.
            </p>
            <div className="search-skeleton-grid" aria-hidden="true">
              {Array.from({ length: 6 }, (_, index) => (
                <div className="search-card search-card--skeleton" key={index}>
                  <span />
                  <div>
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {searchState.status === "error" && (
          <section className="search-error" role="alert">
            <div className="error-mark" aria-hidden="true">
              !
            </div>
            <p className="state-kicker">Search interrupted</p>
            <h2>Search hit a dead end.</h2>
            <p>{searchState.error}</p>
            <div className="search-error__actions">
              <button type="button" className="state-button" onClick={retrySearch}>
                <RefreshCw size={15} aria-hidden="true" />
                Try again
              </button>
              <button type="button" className="search-clear-link" onClick={clearSearch}>
                Clear search
              </button>
            </div>
          </section>
        )}

        {ready && (
          <section className="search-results" aria-labelledby="search-results-title">
            <header className="search-results__head">
              <div>
                <p className="search-results__kicker">All-anime results</p>
                <h2 id="search-results-title">
                  <strong>{data.count}</strong>{" "}
                  {data.count === 1 ? "match" : "matches"} for{" "}
                  <span>“{initialQuery}”</span>
                </h2>
                <p className="search-results__meta" aria-live="polite">
                  {data.count === data.total
                    ? `All ${data.total} matching ${
                        data.total === 1 ? "title" : "titles"
                      }`
                    : `${data.count} of ${data.total} matching titles`}
                  {data.total_pages > 1
                    ? ` · gathered from ${data.pages_fetched} of ${data.total_pages} result pages`
                    : ""}
                  {data.weekly_matches > 0
                    ? ` · ${data.weekly_matches} in this week’s index`
                    : ""}
                </p>
                {data.truncated && (
                  <p className="search-results__warning">
                    The source has {data.total} matches across{" "}
                    {data.total_pages} pages. This result reached the safety
                    limit; try a more specific search to see every match.
                  </p>
                )}
              </div>
              {data.count > 0 && (
                <button
                  type="button"
                  className="search-refresh"
                  onClick={retrySearch}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  Search again
                </button>
              )}
            </header>

            {items.length === 0 ? (
              <div className="search-no-results">
                <span className="search-empty-mark" aria-hidden="true">
                  <SearchX size={26} />
                </span>
                <h3>No anime matched “{initialQuery}”.</h3>
                <p>
                  Try a shorter title, an alternate name, or one of these
                  searches instead.
                </p>
                <div className="search-suggestions search-suggestions--empty">
                  {SUGGESTIONS.map((word) => (
                    <button
                      type="button"
                      key={word}
                      lang="zh-Hans-CN"
                      onClick={() => runSuggestion(word)}
                    >
                      {word}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="search-grid">
                {items.map((item) => (
                  <SearchResultCard
                    key={item.anime_id}
                    item={item}
                    onOpenAnime={onOpenAnime}
                    starred={starredIds?.has(item.anime_id) ?? false}
                    starBusy={pendingStars?.has(item.anime_id) ?? false}
                    onToggleStar={onToggleStar}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
