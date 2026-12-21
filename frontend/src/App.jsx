import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { X } from "lucide-react";
import {
  checkForUpdates,
  fetchCatalog,
  fetchLibrary,
  retryDownload,
  starAnime,
  unstarAnime,
} from "./api.js";
import {
  filterItems,
  getAnimeId,
  groupByDay,
  splitDayLabel,
} from "./lib/catalog.js";
import {
  THEME_STORAGE_KEY,
  applyTheme,
  getInitialTheme,
  saveThemePreference,
} from "./lib/theme.js";
import Header from "./components/Header.jsx";
import Hero from "./components/Hero.jsx";
import FilterBar from "./components/FilterBar.jsx";
import DaySection from "./components/DaySection.jsx";
import Footer from "./components/Footer.jsx";
import BackToTop from "./components/BackToTop.jsx";
import LibraryDrawer from "./components/LibraryDrawer.jsx";
import AnimeDetailPage from "./components/AnimeDetailPage.jsx";
import DownloadsPage from "./components/DownloadsPage.jsx";
import CatalogPage from "./components/CatalogPage.jsx";
import HistoryPage from "./components/HistoryPage.jsx";
import RecommendationsPage from "./components/RecommendationsPage.jsx";
import SearchPage from "./components/SearchPage.jsx";
import { EmptyState, ErrorState, LoadingState } from "./components/States.jsx";

const EMPTY_ITEMS = [];
const EMPTY_LIBRARY_LIST = [];

function routeFromPath(
  pathname = window.location.pathname,
  search = window.location.search,
) {
  const match = pathname.match(/^\/anime\/(\d+)\/?$/);
  if (match) {
    const params = new URLSearchParams(search);
    return {
      name: "anime",
      animeId: match[1],
      episode: params.get("episode") || null,
      sourceId: params.get("source") || null,
    };
  }
  if (pathname === "/search" || pathname === "/search/") {
    return {
      name: "search",
      query: new URLSearchParams(search).get("q") || "",
    };
  }
  if (pathname === "/downloads" || pathname === "/downloads/") {
    return { name: "downloads" };
  }
  if (pathname === "/history" || pathname === "/history/") {
    return { name: "history" };
  }
  if (
    pathname === "/catalog" ||
    pathname === "/catalog/" ||
    pathname === "/catalog/all-all-all-all-all-time-1"
  ) {
    return { name: "catalog" };
  }
  if (
    pathname === "/recommendations" ||
    pathname === "/recommendations/" ||
    pathname === "/recommend" ||
    pathname === "/recommend/"
  ) {
    return { name: "recommendations" };
  }
  return { name: "home" };
}

function scrollToTop() {
  if (import.meta.env.MODE === "test") return;
  try {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  } catch {
    // Older browsers can reject behavior: instant; normal navigation still works.
  }
}

export default function App() {
  const [catalogState, setCatalogState] = useState({
    status: "loading",
    data: null,
    error: null,
  });
  const [library, setLibrary] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [selectedDay, setSelectedDay] = useState("all");
  const [query, setQuery] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [pendingStars, setPendingStars] = useState(() => new Set());
  const [retryingIds, setRetryingIds] = useState(() => new Set());
  const [checking, setChecking] = useState(false);
  const [toast, setToast] = useState(null);
  const [route, setRoute] = useState(() =>
    routeFromPath(window.location.pathname, window.location.search),
  );
  const [theme, setTheme] = useState(() => getInitialTheme());
  const themeToggledRef = useRef(false);
  const deferredQuery = useDeferredValue(query);
  const searchRef = useRef(null);

  const closeLibrary = useCallback(() => setLibraryOpen(false), []);
  const navigate = useCallback((to) => {
    const url = new URL(to, window.location.origin);
    const target = url.pathname + url.search;
    const current = window.location.pathname + window.location.search;
    if (current !== target) {
      window.history.pushState({}, "", target);
    }
    setRoute(routeFromPath(url.pathname, url.search));
    setLibraryOpen(false);
    scrollToTop();
  }, []);
  const goHome = useCallback(() => {
    if (route.name !== "home") {
      navigate("/");
      return;
    }
    if (import.meta.env.MODE !== "test") {
      try {
        window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
      } catch {
        // Ignore environments that do not implement smooth scrolling.
      }
    }
  }, [navigate, route.name]);
  const openAnime = useCallback(
    (animeId, options = {}) => {
      const params = new URLSearchParams();
      if (options?.episode !== undefined && options?.episode !== null) {
        params.set("episode", String(options.episode));
      }
      if (options?.sourceId !== undefined && options?.sourceId !== null) {
        params.set("source", String(options.sourceId));
      }
      const query = params.toString();
      navigate(`/anime/${animeId}${query ? `?${query}` : ""}`);
    },
    [navigate],
  );
  const openSearch = useCallback(
    (searchQuery = "") => {
      const q = String(searchQuery || "").trim();
      navigate(q ? `/search?q=${encodeURIComponent(q)}` : "/search");
    },
    [navigate],
  );
  const openDownloads = useCallback(() => {
    navigate("/downloads");
  }, [navigate]);
  const openRecommendations = useCallback(() => {
    navigate("/recommendations");
  }, [navigate]);
  const openCatalog = useCallback(() => {
    navigate("/catalog");
  }, [navigate]);
  const openHistory = useCallback(() => {
    navigate("/history");
  }, [navigate]);
  const toggleTheme = useCallback(() => {
    themeToggledRef.current = true;
    setTheme((current) => (current === "dark" ? "light" : "dark"));
  }, []);

  useEffect(() => {
    function handlePopState() {
      setRoute(
        routeFromPath(window.location.pathname, window.location.search),
      );
      setLibraryOpen(false);
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    applyTheme(theme);
    if (themeToggledRef.current) {
      saveThemePreference(theme);
    }
  }, [theme]);

  useEffect(() => {
    function handleStorage(event) {
      if (
        event.key === THEME_STORAGE_KEY &&
        (event.newValue === "dark" || event.newValue === "light")
      ) {
        themeToggledRef.current = false;
        setTheme(event.newValue);
      }
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  function showToast(message, tone = "info") {
    setToast({
      id: `${Date.now()}-${Math.random()}`,
      message,
      tone,
    });
  }

  useEffect(() => {
    const controller = new AbortController();
    let ignore = false;

    Promise.all([
      fetchCatalog(controller.signal),
      fetchLibrary(controller.signal),
    ])
      .then(([data, libraryData]) => {
        if (ignore) return;
        setCatalogState({ status: "ready", data, error: null });
        setLibrary(libraryData);
        setLibraryOpen(false);
        setSelectedDay("all");
        setQuery("");
        setPendingStars(new Set());
        setRetryingIds(new Set());
        setChecking(false);
      })
      .catch((error) => {
        if (ignore || error.name === "AbortError") return;
        setCatalogState({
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

  useEffect(() => {
    function handleShortcut(event) {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        !searchRef.current
      ) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.matches("input, textarea, select") || target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
    }

    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 5200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const data = catalogState.data;
  const meta = data?.meta ?? null;
  const items = data?.items ?? EMPTY_ITEMS;
  const stars = library?.stars ?? EMPTY_LIBRARY_LIST;
  const downloads = library?.downloads ?? EMPTY_LIBRARY_LIST;
  const starredIds = useMemo(
    () => new Set(stars.map((star) => star.anime_id)),
    [stars],
  );
  const hasActiveDownloads = downloads.some(
    (job) => job.status === "queued" || job.status === "downloading",
  );
  const libraryReady = Boolean(library);
  const shouldPollLibrary =
    catalogState.status === "ready" &&
    libraryReady &&
    (stars.length > 0 || hasActiveDownloads);

  useEffect(() => {
    if (!shouldPollLibrary) return undefined;
    let cancelled = false;
    const timer = window.setInterval(() => {
      fetchLibrary()
        .then((next) => {
          if (!cancelled) setLibrary(next);
        })
        .catch(() => {
          // A transient poll failure should not replace a usable library.
        });
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [shouldPollLibrary]);

  const filteredItems = useMemo(
    () =>
      data
        ? filterItems(items, { day: selectedDay, query: deferredQuery })
        : EMPTY_ITEMS,
    [data, items, selectedDay, deferredQuery],
  );
  const groups = useMemo(() => groupByDay(filteredItems), [filteredItems]);

  function resetFilters() {
    setQuery("");
    setSelectedDay("all");
  }

  function retry() {
    setCatalogState({ status: "loading", data: null, error: null });
    setLibrary(null);
    setLibraryOpen(false);
    setReloadToken((token) => token + 1);
  }

  async function updateStar(animeId, shouldStar, title) {
    if (!animeId || pendingStars.has(animeId)) return;
    setPendingStars((previous) => new Set(previous).add(animeId));
    try {
      const result = shouldStar
        ? await starAnime(animeId)
        : await unstarAnime(animeId);
      setLibrary(result.library);
      if (shouldStar) {
        const queued = result.queued_download;
        showToast(
          queued
            ? `Starred “${title}”. Episode ${queued.episode} is queued for download.`
            : `Starred “${title}”. New episodes will be downloaded automatically.`,
          "success",
        );
      } else {
        showToast(`Removed “${title}” from your starred anime.`, "success");
      }
    } catch (error) {
      showToast(
        error?.message || "Could not update your starred anime.",
        "error",
      );
    } finally {
      setPendingStars((previous) => {
        const next = new Set(previous);
        next.delete(animeId);
        return next;
      });
    }
  }

  function handleToggleStar(item) {
    const animeId = getAnimeId(item.detail_url);
    if (!animeId || pendingStars.has(animeId)) return;
    void updateStar(animeId, !starredIds.has(animeId), item.title);
  }

  function handleUnstar(star) {
    if (pendingStars.has(star.anime_id)) return;
    void updateStar(star.anime_id, false, star.title);
  }

  async function handleCheckNow() {
    if (checking) return;
    setChecking(true);
    try {
      const result = await checkForUpdates();
      setLibrary(result.library);
      const summary = result.result;
      if (summary.errors > 0) {
        showToast(
          `Checked ${summary.checked} starred ${
            summary.checked === 1 ? "title" : "titles"
          } — ${summary.new_episodes} new ${
            summary.new_episodes === 1 ? "episode" : "episodes"
          } found, ${summary.errors} check ${
            summary.errors === 1 ? "error" : "errors"
          }.`,
          "warning",
        );
      } else if (summary.new_episodes > 0) {
        showToast(
          `Found ${summary.new_episodes} new ${
            summary.new_episodes === 1 ? "episode" : "episodes"
          }. ${summary.queued} download ${
            summary.queued === 1 ? "is" : "are"
          } queued.`,
          "success",
        );
      } else {
        showToast(
          summary.checked > 0
            ? "Check complete — no new episodes yet."
            : "No starred anime to check yet.",
          "info",
        );
      }
    } catch (error) {
      showToast(error?.message || "The update check failed.", "error");
    } finally {
      setChecking(false);
    }
  }

  async function handleRetry(job) {
    if (retryingIds.has(job.id)) return;
    setRetryingIds((previous) => new Set(previous).add(job.id));
    try {
      const result = await retryDownload(job.id);
      setLibrary(result.library);
      showToast(
        `Retrying episode ${job.episode} of “${job.anime_name}”.`,
        "info",
      );
    } catch (error) {
      showToast(error?.message || "Could not retry this download.", "error");
    } finally {
      setRetryingIds((previous) => {
        const next = new Set(previous);
        next.delete(job.id);
        return next;
      });
    }
  }

  const hasFilters =
    selectedDay !== "all" || deferredQuery.trim().length > 0;
  const activeDay =
    selectedDay === "all"
      ? null
      : meta?.days.find((day) => day.label === selectedDay);
  const activeDayMain = activeDay ? splitDayLabel(activeDay.label).main : "";
  const queryText = deferredQuery.trim();
  const matchPhrase =
    filteredItems.length === 1 ? "title matches" : "titles match";

  return (
    <div className="app-shell" id="top">
      <a className="skip-link" href="#main-content">
        Skip to the weekly index
      </a>

      <Header
        meta={meta}
        starredCount={stars.length}
        activePage={
          route.name === "downloads"
            ? "downloads"
            : route.name === "history"
              ? "history"
              : route.name === "catalog"
                ? "catalog"
                : route.name === "recommendations"
                  ? "recommendations"
                  : route.name === "home"
                    ? "home"
                    : ""
        }
        onOpenLibrary={() => setLibraryOpen(true)}
        onGoHome={goHome}
        onOpenCatalog={openCatalog}
        onOpenHistory={openHistory}
        onOpenRecommendations={openRecommendations}
        onOpenSearch={() => openSearch()}
        onGoDownloads={openDownloads}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      <main id="main-content">
        {catalogState.status === "loading" && <LoadingState />}

        {catalogState.status === "error" && (
          <ErrorState message={catalogState.error} onRetry={retry} />
        )}

        {catalogState.status === "ready" && (
          route.name === "downloads" ? (
            <DownloadsPage
              onGoHome={goHome}
              onOpenAnime={openAnime}
              onLibraryUpdated={setLibrary}
              onNotify={showToast}
              library={library}
              catalogItems={items}
            />
          ) : route.name === "history" ? (
            <HistoryPage
              onGoHome={goHome}
              onNavigate={navigate}
            />
          ) : route.name === "catalog" ? (
            <CatalogPage
              onGoHome={goHome}
              onOpenAnime={openAnime}
              starredIds={starredIds}
              pendingStars={pendingStars}
              onToggleStar={handleToggleStar}
            />
          ) : route.name === "recommendations" ? (
            <RecommendationsPage
              onGoHome={goHome}
              onOpenAnime={openAnime}
              starredIds={starredIds}
              pendingStars={pendingStars}
              onToggleStar={handleToggleStar}
            />
          ) : route.name === "anime" ? (
            <AnimeDetailPage
              key={route.animeId}
              animeId={route.animeId}
              initialEpisode={route.episode}
              initialSourceId={route.sourceId}
              catalogItem={items.find(
                (item) => getAnimeId(item.detail_url) === route.animeId,
              )}
              starredIds={starredIds}
              pendingStars={pendingStars}
              onToggleStar={handleToggleStar}
              onGoHome={goHome}
              onOpenAnime={openAnime}
              onOpenLibrary={() => setLibraryOpen(true)}
              onLibraryUpdated={setLibrary}
            />
          ) : route.name === "search" ? (
            <SearchPage
              key={route.query}
              initialQuery={route.query}
              onSearch={openSearch}
              onGoHome={goHome}
              onOpenAnime={openAnime}
              starredIds={starredIds}
              pendingStars={pendingStars}
              onToggleStar={handleToggleStar}
            />
          ) : (
            <>
              <Hero items={items} meta={meta} />

              <section
                className="catalog"
                id="catalog"
                aria-label="Weekly anime catalog"
              >
                <FilterBar
                  days={meta.days}
                  total={meta.count}
                  selectedDay={selectedDay}
                  onSelectDay={setSelectedDay}
                  query={query}
                  onQueryChange={setQuery}
                  searchRef={searchRef}
                />

                <div className="results-bar">
                  <p
                    className="results-summary"
                    role="status"
                    aria-live="polite"
                  >
                    {hasFilters ? (
                      <>
                        <strong>{filteredItems.length}</strong> {matchPhrase}
                        {activeDay && (
                          <>
                            {" "}
                            in{" "}
                            <span className="results-filter">
                              {activeDayMain}
                            </span>
                          </>
                        )}
                        {queryText && (
                          <>
                            {" "}
                            for{" "}
                            <span className="results-filter">
                              “{queryText}”
                            </span>
                          </>
                        )}
                        {filteredItems.length !== meta.count && (
                          <button
                            type="button"
                            className="reset-inline"
                            onClick={resetFilters}
                          >
                            Clear filters
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <strong>{meta.count}</strong> titles across{" "}
                        <strong>{meta.day_count}</strong> update days
                      </>
                    )}
                  </p>
                  <p className="results-note">Listed in source order</p>
                </div>

                {groups.length > 0 ? (
                  groups.map((group) => {
                    const originalIndex = meta.days.findIndex(
                      (day) => day.label === group.label,
                    );
                    return (
                      <DaySection
                        key={group.label}
                        group={group}
                        dayIndex={originalIndex >= 0 ? originalIndex : 0}
                        starredIds={starredIds}
                        pendingStarIds={pendingStars}
                        onToggleStar={handleToggleStar}
                        onOpenAnime={openAnime}
                      />
                    );
                  })
                ) : (
                  <EmptyState
                    query={deferredQuery}
                    dayLabel={activeDay ? activeDay.label : ""}
                    onReset={resetFilters}
                  />
                )}
              </section>
            </>
          )
        )}
      </main>

      {catalogState.status === "ready" && <Footer meta={meta} />}

      <BackToTop />

      {catalogState.status === "ready" && (
        <LibraryDrawer
          open={libraryOpen}
          library={library}
          onClose={closeLibrary}
          onCheckNow={handleCheckNow}
          checking={checking}
          onUnstar={handleUnstar}
          onRetry={handleRetry}
          retryingIds={retryingIds}
          pendingStarIds={pendingStars}
        />
      )}

      {toast && (
        <div
          className={`toast toast--${toast.tone}`}
          role={toast.tone === "error" ? "alert" : "status"}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
