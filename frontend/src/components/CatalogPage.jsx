import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  LibraryBig,
  RefreshCw,
  Search,
  SearchX,
  X,
} from "lucide-react";
import { fetchCatalogArchive } from "../api.js";
import { formatTimestamp, getAnimeId, normalizeText } from "../lib/catalog.js";
import AnimeCard from "./AnimeCard.jsx";

const DEFAULT_TITLE = "Anime Watcher — This week in anime";
const ALL = "all";
const PAGE_SIZE = 24;

function isPlainLeftClick(event) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function catalogYear(item) {
  const match = String(item?.first_aired || "").match(/(\d{4})/);
  return match ? match[1] : "";
}

function splitGenres(value) {
  return Array.from(
    new Set(
      String(value || "")
        .split(/[\s,，/、|]+/)
        .map((genre) => genre.trim())
        .filter((genre) => genre && genre !== "暂缺"),
    ),
  );
}

function readCatalogQuery() {
  const params = new URLSearchParams(window.location.search);
  const rawPage = Number.parseInt(params.get("page") || "1", 10);
  return {
    query: params.get("q") || "",
    type: params.get("type") || ALL,
    year: params.get("year") || ALL,
    status: params.get("status") || ALL,
    genre: params.get("genre") || ALL,
    page: Number.isFinite(rawPage) && rawPage > 1 ? rawPage : 1,
  };
}

function buildPagination(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  const pages = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 4) {
    [2, 3, 4, 5].forEach((page) => pages.add(page));
  }
  if (current >= total - 3) {
    [total - 4, total - 3, total - 2, total - 1].forEach((page) =>
      pages.add(page),
    );
  }
  const sorted = Array.from(pages)
    .filter((page) => page >= 1 && page <= total)
    .sort((a, b) => a - b);
  const tokens = [];
  let previous = 0;
  for (const page of sorted) {
    if (previous && page - previous > 1) {
      tokens.push(`ellipsis-${previous}`);
    }
    tokens.push(page);
    previous = page;
  }
  return tokens;
}

export default function CatalogPage({
  onGoHome,
  onOpenAnime,
  starredIds,
  pendingStars,
  onToggleStar,
}) {
  const [initial] = useState(readCatalogQuery);
  const [query, setQuery] = useState(initial.query);
  const [typeFilter, setTypeFilter] = useState(initial.type);
  const [yearFilter, setYearFilter] = useState(initial.year);
  const [statusFilter, setStatusFilter] = useState(initial.status);
  const [genreFilter, setGenreFilter] = useState(initial.genre);
  const [page, setPage] = useState(initial.page);
  const [state, setState] = useState({
    status: "loading",
    data: null,
    error: null,
  });
  const [reloadToken, setReloadToken] = useState(0);
  const resultsRef = useRef(null);

  useEffect(() => {
    document.title = "Full catalog — Anime Watcher";
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let ignore = false;
    fetchCatalogArchive(controller.signal)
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

  const facets = useMemo(() => {
    const typeCounts = new Map();
    const statusCounts = new Map();
    const genreCounts = new Map();
    const yearSet = new Set();
    const add = (map, rawValue) => {
      const value = String(rawValue || "").trim();
      if (!value || value === "暂缺") return;
      map.set(value, (map.get(value) || 0) + 1);
    };
    for (const item of items) {
      add(typeCounts, item.anime_type);
      add(statusCounts, item.status);
      const year = catalogYear(item);
      if (year) yearSet.add(year);
      for (const genre of splitGenres(item.genres)) {
        add(genreCounts, genre);
      }
    }
    const byCount = (map) =>
      Array.from(map.entries())
        .sort(
          (a, b) =>
            b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hans-CN"),
        )
        .map(([value]) => value);
    return {
      types: byCount(typeCounts),
      statuses: byCount(statusCounts),
      genres: byCount(genreCounts),
      years: Array.from(yearSet).sort((a, b) => Number(b) - Number(a)),
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const tokens = normalizeText(query).trim().split(/\s+/).filter(Boolean);
    const wantedGenre =
      genreFilter === ALL ? "" : normalizeText(genreFilter);
    return items.filter((item) => {
      if (
        typeFilter !== ALL &&
        String(item.anime_type || "") !== typeFilter
      ) {
        return false;
      }
      if (
        statusFilter !== ALL &&
        String(item.status || "") !== statusFilter
      ) {
        return false;
      }
      if (yearFilter !== ALL && catalogYear(item) !== yearFilter) {
        return false;
      }
      if (wantedGenre) {
        const genres = splitGenres(item.genres).map(normalizeText);
        if (!genres.includes(wantedGenre)) return false;
      }
      if (tokens.length > 0) {
        const haystack = normalizeText(
          [
            item.title,
            item.original_title,
            item.alternative_titles,
            item.genres,
            item.studio,
            item.original_creator,
            item.status,
            catalogYear(item),
            getAnimeId(item.detail_url),
          ].join(" "),
        );
        if (!tokens.every((token) => haystack.includes(token))) return false;
      }
      return true;
    });
  }, [items, query, typeFilter, yearFilter, statusFilter, genreFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (currentPage - 1) * PAGE_SIZE;
  const pagedItems = filteredItems.slice(startIndex, startIndex + PAGE_SIZE);
  const paginationTokens = useMemo(
    () => buildPagination(currentPage, totalPages),
    [currentPage, totalPages],
  );
  const hasActiveFilters =
    query.trim() !== "" ||
    typeFilter !== ALL ||
    yearFilter !== ALL ||
    statusFilter !== ALL ||
    genreFilter !== ALL;

  useEffect(() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (typeFilter !== ALL) params.set("type", typeFilter);
    if (yearFilter !== ALL) params.set("year", yearFilter);
    if (statusFilter !== ALL) params.set("status", statusFilter);
    if (genreFilter !== ALL) params.set("genre", genreFilter);
    if (currentPage > 1) params.set("page", String(currentPage));
    const search = params.toString();
    const next = `/catalog${search ? `?${search}` : ""}`;
    const current = window.location.pathname + window.location.search;
    if (current !== next) window.history.replaceState({}, "", next);
  }, [query, typeFilter, yearFilter, statusFilter, genreFilter, currentPage]);

  const snapshot = formatTimestamp(meta?.scraped_at);
  const sourceUrl =
    meta?.source_url ||
    "https://www.agedm.io/catalog/all-all-all-all-all-time-1";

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

  function resetFilters() {
    setQuery("");
    setTypeFilter(ALL);
    setYearFilter(ALL);
    setStatusFilter(ALL);
    setGenreFilter(ALL);
    setPage(1);
  }

  function changeFilter(setter, value) {
    setter(value);
    setPage(1);
  }

  function goToPage(nextPage) {
    const target = Math.min(Math.max(1, nextPage), totalPages);
    setPage(target);
    if (typeof resultsRef.current?.scrollIntoView === "function") {
      resultsRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  return (
    <div className="recommend-page catalog-page">
      <div className="recommend-inner">
        <nav className="detail-crumbs" aria-label="Breadcrumb">
          <a href="/" onClick={goHomeWithEvent}>
            <ArrowLeft size={15} aria-hidden="true" />
            Weekly index
          </a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Full catalog</span>
        </nav>

        <header className="recommend-hero catalog-hero">
          <p className="hero-eyebrow">
            <span className="hero-eyebrow-dot" aria-hidden="true" />
            <span lang="zh-Hans-CN">全部动漫</span>
            <span className="hero-eyebrow-slash" aria-hidden="true">
              /
            </span>
            Full anime catalog
          </p>
          <h1>
            Every title,{" "}
            <br />
            <em>one shelf.</em>
          </h1>
          <p className="recommend-lede">
            Every anime listed in AGE&apos;s complete catalog, from the newest
            additions through the archive. Search by title, studio, or genre,
            then narrow the shelf by type, year, or status.
          </p>

          {meta && (
            <dl className="hero-stats recommend-stats">
              <div>
                <dt>Archive titles</dt>
                <dd>{meta.count.toLocaleString("en-US")}</dd>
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

          <div className="catalog-source-links">
            <a
              className="recommend-source-link"
              href={sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Original catalog
              <ArrowUpRight size={13} aria-hidden="true" />
            </a>
          </div>
        </header>

        {state.status === "loading" && (
          <section
            className="recommend-state catalog-state"
            role="status"
            aria-live="polite"
          >
            <div className="loading-orbit" aria-hidden="true" />
            <p className="state-kicker">全部动漫 / Full catalog</p>
            <h2>Unpacking the whole shelf.</h2>
            <p>Gathering every scraped catalog page…</p>
          </section>
        )}

        {state.status === "error" && (
          <section
            className="recommend-state recommend-state--error catalog-state"
            role="alert"
          >
            <div className="error-mark" aria-hidden="true">
              !
            </div>
            <p className="state-kicker">Catalog unavailable</p>
            <h2>The archive didn&apos;t load.</h2>
            <p>{state.error}</p>
            <div className="recommend-state__actions">
              <button type="button" className="state-button" onClick={retry}>
                <RefreshCw size={15} aria-hidden="true" />
                Try again
              </button>
              <a
                className="recommend-source-link"
                href="/"
                onClick={goHomeWithEvent}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                Back to weekly index
              </a>
            </div>
          </section>
        )}

        {state.status === "ready" && meta && (
          <section
            className="catalog-catalog"
            aria-labelledby="catalog-list-heading"
          >
            <div
              className="catalog-toolbar"
              role="search"
              aria-label="Filter the full catalog"
            >
              <div className="catalog-toolbar__heading">
                <p className="recommend-kicker">
                  <LibraryBig size={14} aria-hidden="true" />
                  Catalog archive
                </p>
                <h2 id="catalog-list-heading">All anime</h2>
              </div>

              <label className="recommend-search catalog-search">
                <Search size={16} aria-hidden="true" />
                <span className="sr-only">Search the full catalog</span>
                <input
                  type="search"
                  value={query}
                  placeholder="Search title, studio, genre, or ID…"
                  autoComplete="off"
                  spellCheck="false"
                  onChange={(event) =>
                    changeFilter(setQuery, event.target.value)
                  }
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear catalog search"
                    onClick={() => changeFilter(setQuery, "")}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </label>

              <div className="catalog-filters">
                <label className="catalog-filter">
                  <span>Type</span>
                  <select
                    aria-label="Filter by type"
                    value={typeFilter}
                    onChange={(event) =>
                      changeFilter(setTypeFilter, event.target.value)
                    }
                  >
                    <option value={ALL}>All types</option>
                    {facets.types.map((type) => (
                      <option value={type} key={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="catalog-filter">
                  <span>Year</span>
                  <select
                    aria-label="Filter by year"
                    value={yearFilter}
                    onChange={(event) =>
                      changeFilter(setYearFilter, event.target.value)
                    }
                  >
                    <option value={ALL}>All years</option>
                    {facets.years.map((year) => (
                      <option value={year} key={year}>
                        {year}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="catalog-filter">
                  <span>Status</span>
                  <select
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={(event) =>
                      changeFilter(setStatusFilter, event.target.value)
                    }
                  >
                    <option value={ALL}>All statuses</option>
                    {facets.statuses.map((status) => (
                      <option value={status} key={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="catalog-filter">
                  <span>Genre</span>
                  <select
                    aria-label="Filter by genre"
                    value={genreFilter}
                    onChange={(event) =>
                      changeFilter(setGenreFilter, event.target.value)
                    }
                  >
                    <option value={ALL}>All genres</option>
                    {facets.genres.map((genre) => (
                      <option value={genre} key={genre}>
                        {genre}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  className="catalog-reset"
                  onClick={resetFilters}
                >
                  Reset filters
                </button>
              )}
            </div>

            <div className="catalog-results-head" ref={resultsRef}>
              <p
                className="results-summary recommend-summary"
                role="status"
                aria-live="polite"
              >
                <strong>{filteredItems.length.toLocaleString("en-US")}</strong>{" "}
                {filteredItems.length === 1 ? "title" : "titles"}
                {hasActiveFilters
                  ? " match these filters"
                  : " in the archive"}
                {filteredItems.length > 0 && (
                  <>
                    {" "}
                    · showing{" "}
                    <strong>
                      {(startIndex + 1).toLocaleString("en-US")}–
                      {(
                        startIndex + pagedItems.length
                      ).toLocaleString("en-US")}
                    </strong>
                  </>
                )}
              </p>
              <p className="catalog-page-indicator">
                Page {currentPage} of {totalPages}
              </p>
            </div>

            {pagedItems.length > 0 ? (
              <>
                <div className="anime-grid catalog-grid">
                  {pagedItems.map((item, index) => {
                    const animeId = getAnimeId(item.detail_url);
                    const year = catalogYear(item);
                    const metaLine = [
                      item.anime_type,
                      year,
                      item.status,
                    ]
                      .filter((value) => value && value !== "暂缺")
                      .join(" · ");
                    return (
                      <AnimeCard
                        key={item.detail_url}
                        item={item}
                        priority={index < 6}
                        starred={starredIds?.has(animeId) ?? false}
                        starBusy={pendingStars?.has(animeId) ?? false}
                        onToggleStar={onToggleStar}
                        onOpenAnime={onOpenAnime}
                        meta={metaLine}
                      />
                    );
                  })}
                </div>

                {totalPages > 1 && (
                  <nav className="catalog-pagination" aria-label="Catalog pages">
                    <button
                      type="button"
                      className="catalog-page-button"
                      aria-label="First page"
                      disabled={currentPage === 1}
                      onClick={() => goToPage(1)}
                    >
                      <ChevronsLeft size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="catalog-page-button"
                      aria-label="Previous page"
                      disabled={currentPage === 1}
                      onClick={() => goToPage(currentPage - 1)}
                    >
                      <ChevronLeft size={15} aria-hidden="true" />
                    </button>

                    {paginationTokens.map((token) =>
                      typeof token === "number" ? (
                        <button
                          type="button"
                          key={token}
                          className="catalog-page-button"
                          aria-label={`Page ${token}`}
                          aria-current={
                            token === currentPage ? "page" : undefined
                          }
                          onClick={() => goToPage(token)}
                        >
                          {token}
                        </button>
                      ) : (
                        <span
                          className="catalog-page-ellipsis"
                          key={token}
                          aria-hidden="true"
                        >
                          …
                        </span>
                      ),
                    )}

                    <button
                      type="button"
                      className="catalog-page-button"
                      aria-label="Next page"
                      disabled={currentPage === totalPages}
                      onClick={() => goToPage(currentPage + 1)}
                    >
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="catalog-page-button"
                      aria-label="Last page"
                      disabled={currentPage === totalPages}
                      onClick={() => goToPage(totalPages)}
                    >
                      <ChevronsRight size={15} aria-hidden="true" />
                    </button>
                  </nav>
                )}
              </>
            ) : (
              <div className="empty-state recommend-empty">
                <div className="empty-icon" aria-hidden="true">
                  <SearchX size={26} />
                </div>
                <h3>No titles match these filters.</h3>
                <p>
                  Try a shorter title, another year, or clear the filters to
                  browse all {meta.count.toLocaleString("en-US")} titles.
                </p>
                <button
                  type="button"
                  className="state-button"
                  onClick={resetFilters}
                >
                  Reset filters
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
