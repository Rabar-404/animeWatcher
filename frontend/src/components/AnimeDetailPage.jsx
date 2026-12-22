import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Download,
  LoaderCircle,
  Play,
  RefreshCw,
  Star,
} from "lucide-react";
import {
  fetchAnimeDetail,
  queueDownloads,
  releaseStreamSession,
  resolveStream,
} from "../api.js";
import { formatTimestamp, stripProtocol } from "../lib/catalog.js";
import { episodeProgressKey } from "../lib/watchProgress.js";
import Poster from "./Poster.jsx";
import SitePlayer from "./SitePlayer.jsx";

const DEFAULT_TITLE = "Anime Watcher — This week in anime";
const EMPTY_SOURCES = [];

const DETAIL_FIELDS = [
  ["地区", "Region"],
  ["动画种类", "Type"],
  ["原版名称", "Original title"],
  ["其他名称", "Alternative titles"],
  ["原作", "Original creator"],
  ["制作公司", "Studio"],
  ["首播时间", "First aired"],
  ["播放状态", "Status"],
  ["剧情类型", "Genres"],
  ["标签", "Tags"],
  ["官方网站", "Official site"],
];

function isPlainLeftClick(event) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const mediaQuery = window.matchMedia(query);
    const update = () => setMatches(mediaQuery.matches);
    update();
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", update);
      return () => mediaQuery.removeEventListener("change", update);
    }
    if (typeof mediaQuery.addListener === "function") {
      mediaQuery.addListener(update);
      return () => mediaQuery.removeListener(update);
    }
    return undefined;
  }, [query]);

  return matches;
}

function chooseInitialSelection(
  sources,
  defaultSourceId,
  requestedEpisode,
  requestedSourceId,
) {
  const preferred =
    sources.find((source) => source.source_id === defaultSourceId) ||
    sources[0] ||
    null;
  const requestedSource =
    requestedSourceId != null && requestedSourceId !== ""
      ? sources.find(
          (source) => String(source.source_id) === String(requestedSourceId),
        ) || null
      : null;
  const episodeNumber =
    requestedEpisode != null && requestedEpisode !== ""
      ? Number(requestedEpisode)
      : null;
  const hasEpisode = (source) =>
    Number.isFinite(episodeNumber) &&
    Boolean(
      source?.episodes?.some(
        (episode) => Number(episode.number) === episodeNumber,
      ),
    );

  let source = preferred;
  let episode = preferred?.episodes?.length
    ? preferred.episodes[preferred.episodes.length - 1].number
    : null;

  if (Number.isFinite(episodeNumber)) {
    if (requestedSource && hasEpisode(requestedSource)) {
      source = requestedSource;
      episode = episodeNumber;
    } else {
      const fallbackSource = hasEpisode(preferred)
        ? preferred
        : sources.find((candidate) => hasEpisode(candidate));
      if (fallbackSource) {
        source = fallbackSource;
        episode = episodeNumber;
      }
    }
  } else if (requestedSource) {
    source = requestedSource;
    episode = requestedSource.episodes?.length
      ? requestedSource.episodes[requestedSource.episodes.length - 1].number
      : null;
  }

  return { source, episode };
}

function DetailLoading({ title }) {
  return (
    <section className="detail-state" role="status" aria-live="polite">
      <div className="loading-orbit" aria-hidden="true" />
      <p className="state-kicker">Anime details</p>
      <h1 className="state-title">
        {title ? `Opening ${title}.` : "Opening the episode guide."}
      </h1>
      <p className="state-copy">Gathering sources, episodes, and the synopsis…</p>
    </section>
  );
}

function DetailError({ message, onRetry, onGoHome }) {
  return (
    <section className="detail-state" role="alert">
      <div className="error-mark" aria-hidden="true">
        !
      </div>
      <p className="state-kicker">Detail page unavailable</p>
      <h1 className="state-title">We couldn&apos;t load this anime.</h1>
      <p className="state-copy">{message}</p>
      <div className="detail-state__actions">
        <button type="button" className="state-button" onClick={onRetry}>
          <RefreshCw size={16} aria-hidden="true" />
          Try again
        </button>
        <a className="detail-back-link" href="/" onClick={(event) => {
          if (isPlainLeftClick(event)) {
            event.preventDefault();
            onGoHome();
          }
        }}>
          <ArrowLeft size={15} aria-hidden="true" />
          Back to weekly index
        </a>
      </div>
    </section>
  );
}

function StarButton({ starred, busy, onClick, className = "" }) {
  return (
    <button
      type="button"
      className={`detail-star-button${starred ? " is-starred" : ""}${className ? ` ${className}` : ""}`}
      aria-pressed={starred}
      disabled={busy}
      onClick={onClick}
    >
      {busy ? (
        <LoaderCircle
          className="spin-icon"
          size={17}
          aria-hidden="true"
        />
      ) : (
        <Star
          size={17}
          fill={starred ? "currentColor" : "none"}
          aria-hidden="true"
        />
      )}
      {starred ? "Starred" : "Star anime"}
    </button>
  );
}

export default function AnimeDetailPage({
  animeId,
  initialEpisode = null,
  initialSourceId = null,
  catalogItem,
  starredIds,
  pendingStars,
  onToggleStar,
  onGoHome,
  onOpenAnime,
  onOpenLibrary,
  onLibraryUpdated,
}) {
  const [detailState, setDetailState] = useState({
    status: "loading",
    data: null,
    error: null,
  });
  const [reloadToken, setReloadToken] = useState(0);
  const [selectedSourceId, setSelectedSourceId] = useState(null);
  const [activeEpisode, setActiveEpisode] = useState(null);
  const [selectedEpisodes, setSelectedEpisodes] = useState(() => new Set());
  const [watchState, setWatchState] = useState({
    status: "idle",
    directUrl: "",
    error: "",
    isHls: false,
    sessionId: "",
  });
  const [watchRetry, setWatchRetry] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState(null);
  const [mobileInfoOpen, setMobileInfoOpen] = useState(false);
  const mobileIntroLayout = useMediaQuery("(max-width: 760px)");

  useEffect(() => {
    const controller = new AbortController();
    let ignore = false;

    fetchAnimeDetail(animeId, controller.signal)
      .then((data) => {
        if (ignore) return;
        setDetailState({ status: "ready", data, error: null });
        const sources = data.sources || [];
        const { source: initialSource, episode: initialEpisodeNumber } =
          chooseInitialSelection(
            sources,
            data.default_source_id,
            initialEpisode,
            initialSourceId,
          );
        setSelectedSourceId(initialSource?.source_id ?? null);
        setActiveEpisode(initialEpisodeNumber ?? null);
        setSelectedEpisodes(new Set());
        setDownloadNotice(null);
        setWatchRetry(0);
        setWatchState(
          initialSource
            ? {
                status: "loading",
                directUrl: "",
                error: "",
                isHls: false,
                sessionId: "",
              }
            : {
                status: "idle",
                directUrl: "",
                error: "",
                isHls: false,
                sessionId: "",
              },
        );
      })
      .catch((error) => {
        if (ignore || error.name === "AbortError") return;
        setDetailState({
          status: "error",
          data: null,
          error: error.message,
        });
      });

    return () => {
      ignore = true;
      controller.abort();
    };
  }, [animeId, initialEpisode, initialSourceId, reloadToken]);

  const detail = detailState.data;
  const detailTitle = detail?.anime?.title || catalogItem?.title || "";

  useEffect(() => {
    document.title = detailTitle
      ? `${detailTitle} — Anime Watcher`
      : DEFAULT_TITLE;
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, [detailTitle]);

  const sources = detail?.sources ?? EMPTY_SOURCES;
  const selectedSource =
    sources.find((source) => source.source_id === selectedSourceId) || null;
  const episodes = selectedSource?.episodes ?? [];
  const activeEpisodeInfo =
    episodes.find((episode) => episode.number === activeEpisode) || null;
  const activeLabel =
    activeEpisodeInfo?.label ||
    (activeEpisode != null ? `Episode ${activeEpisode}` : "Choose an episode");

  useEffect(() => {
    if (
      detailState.status !== "ready" ||
      selectedSourceId == null ||
      activeEpisode == null
    ) {
      return undefined;
    }
    const controller = new AbortController();
    let ignore = false;

    resolveStream(animeId, selectedSourceId, activeEpisode, controller.signal)
      .then((payload) => {
        if (ignore) return;
        setWatchState({
          status: "ready",
          directUrl: payload.playback_url || payload.direct_url,
          error: "",
          isHls: Boolean(payload.is_hls),
          sessionId: payload.session_id || "",
        });
      })
      .catch((error) => {
        if (ignore || error.name === "AbortError") return;
        setWatchState({
          status: "error",
          directUrl: "",
          error: error.message,
          isHls: false,
          sessionId: "",
        });
      });

    return () => {
      ignore = true;
      controller.abort();
    };
  }, [
    detailState.status,
    animeId,
    selectedSourceId,
    activeEpisode,
    watchRetry,
  ]);

  useEffect(() => {
    const sessionId = watchState.sessionId;
    if (!sessionId) return undefined;
    return () => {
      releaseStreamSession(sessionId, { keepalive: true });
    };
  }, [watchState.sessionId]);

  useEffect(() => {
    const sessionId = watchState.sessionId;
    if (!sessionId) return undefined;
    function handlePageHide() {
      releaseStreamSession(sessionId, { beacon: true });
    }
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handlePageHide);
    };
  }, [watchState.sessionId]);

  function retryDetail() {
    setDetailState({ status: "loading", data: null, error: null });
    setReloadToken((token) => token + 1);
  }

  function goHomeWithEvent(event) {
    if (isPlainLeftClick(event)) {
      event.preventDefault();
      onGoHome();
    }
  }

  function openRelatedAnime(event, relatedAnimeId) {
    if (onOpenAnime && isPlainLeftClick(event)) {
      event.preventDefault();
      onOpenAnime(relatedAnimeId);
    }
  }

  function chooseSource(source) {
    if (!source || source.source_id === selectedSourceId) return;
    const latestEpisode = source.episodes[source.episodes.length - 1];
    setSelectedSourceId(source.source_id);
    setActiveEpisode(latestEpisode?.number ?? null);
    setSelectedEpisodes(new Set());
    setDownloadNotice(null);
    setWatchRetry(0);
    setWatchState(
      latestEpisode
        ? {
            status: "loading",
            directUrl: "",
            error: "",
            isHls: false,
            sessionId: "",
          }
        : {
            status: "idle",
            directUrl: "",
            error: "",
            isHls: false,
            sessionId: "",
          },
    );
  }

  function chooseEpisode(episode) {
    if (episode === activeEpisode) return;
    setActiveEpisode(episode);
    setWatchRetry(0);
    setDownloadNotice(null);
    setWatchState({
      status: "loading",
      directUrl: "",
      error: "",
      isHls: false,
      sessionId: "",
    });
  }

  function retryWatch() {
    if (selectedSourceId == null || activeEpisode == null) return;
    setWatchState({
      status: "loading",
      directUrl: "",
      error: "",
      isHls: false,
      sessionId: "",
    });
    setWatchRetry((token) => token + 1);
  }

  function toggleEpisodeSelection(number, checked) {
    setSelectedEpisodes((previous) => {
      const next = new Set(previous);
      if (checked) next.add(number);
      else next.delete(number);
      return next;
    });
    setDownloadNotice(null);
  }

  function selectAllEpisodes() {
    setSelectedEpisodes(new Set(episodes.map((episode) => episode.number)));
    setDownloadNotice(null);
  }

  function clearEpisodeSelection() {
    setSelectedEpisodes(new Set());
    setDownloadNotice(null);
  }

  async function handleDownloadSelected() {
    if (
      !selectedSource ||
      selectedEpisodes.size === 0 ||
      downloading
    ) {
      return;
    }
    const numbers = Array.from(selectedEpisodes).sort((a, b) => a - b);
    const labels = Object.fromEntries(
      episodes
        .filter((episode) => selectedEpisodes.has(episode.number))
        .map((episode) => [String(episode.number), episode.label]),
    );
    setDownloading(true);
    setDownloadNotice(null);
    try {
      const result = await queueDownloads(
        animeId,
        numbers,
        selectedSource.source_id,
        labels,
      );
      onLibraryUpdated(result.library);
      const queuedCount = result.queued?.length ?? 0;
      const existingCount = result.existing?.length ?? 0;
      let message;
      if (queuedCount > 0 && existingCount > 0) {
        message = `Queued ${queuedCount} ${
          queuedCount === 1 ? "episode" : "episodes"
        } from ${selectedSource.name}; ${existingCount} ${
          existingCount === 1 ? "was" : "were"
        } already in your downloads.`;
      } else if (queuedCount > 0) {
        message = `Queued ${queuedCount} ${
          queuedCount === 1 ? "episode" : "episodes"
        } from ${selectedSource.name}.`;
      } else {
        message =
          "Those episodes are already queued, downloaded, or in your download history.";
      }
      setDownloadNotice({
        tone: queuedCount > 0 ? "success" : "info",
        message,
      });
      setSelectedEpisodes(new Set());
    } catch (error) {
      setDownloadNotice({
        tone: "error",
        message: error?.message || "Could not queue the selected episodes.",
      });
    } finally {
      setDownloading(false);
    }
  }

  const starred = starredIds?.has(animeId) ?? false;
  const starBusy = pendingStars?.has(animeId) ?? false;
  const metadata = detail?.anime?.metadata || {};
  const relatedAnimes = (detail?.related_animes || []).filter(
    (item) =>
      item &&
      item.anime_id &&
      item.anime_id !== detail?.anime?.anime_id &&
      item.title,
  );
  const recommendedAnimes = (detail?.recommended_animes || []).filter(
    (item) =>
      item &&
      item.anime_id &&
      item.anime_id !== detail?.anime?.anime_id &&
      item.title,
  );
  const knownKeys = new Set(DETAIL_FIELDS.map(([key]) => key));
  const metadataEntries = [
    ...DETAIL_FIELDS.filter(
      ([key]) => metadata[key] && metadata[key] !== "暂缺",
    ).map(([key, label]) => [label, metadata[key]]),
    ...Object.entries(metadata)
      .filter(
        ([key, value]) =>
          !knownKeys.has(key) && value && value !== "暂缺",
      )
      .map(([key, value]) => [key, value]),
  ];

  if (detailState.status === "loading") {
    return <DetailLoading title={catalogItem?.title} />;
  }

  if (detailState.status === "error" || !detail) {
    return (
      <DetailError
        message={detailState.error || "This anime could not be found."}
        onRetry={retryDetail}
        onGoHome={onGoHome}
      />
    );
  }

  const anime = detail.anime;
  const snapshot = formatTimestamp(anime.scraped_at);
  const selectedCount = selectedEpisodes.size;
  const activeSourceName = selectedSource?.name || "";
  const activeSourceBadge = selectedSource?.badge || "";
  const playerTitle = `${anime.title} — ${activeLabel} via ${activeSourceName}`;

  return (
    <div className="detail-page">
      <div className="detail-inner">
        <nav className="detail-crumbs" aria-label="Breadcrumb">
          <a href="/" onClick={goHomeWithEvent}>
            <ArrowLeft size={15} aria-hidden="true" />
            Weekly index
          </a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{anime.title}</span>
        </nav>

        <header className={`detail-hero${mobileInfoOpen ? " is-open" : ""}`}>
          <div className="detail-mobile-head">
            <button
              type="button"
              className="detail-mobile-toggle"
              aria-expanded={mobileInfoOpen}
              aria-controls="detail-hero-content"
              onClick={() => setMobileInfoOpen((open) => !open)}
            >
              <span className="detail-mobile-toggle__icon" aria-hidden="true">
                <ChevronDown size={17} />
              </span>
              <span className="detail-mobile-toggle__text">
                <span className="detail-mobile-toggle__kicker">Anime info</span>
                <span className="detail-mobile-toggle__label">
                  Introduction
                </span>
              </span>
            </button>
            {mobileIntroLayout && (
              <StarButton
                starred={starred}
                busy={starBusy}
                className="detail-star-button--mobile"
                onClick={() =>
                  onToggleStar({
                    detail_url: anime.detail_url,
                    title: anime.title,
                  })
                }
              />
            )}
          </div>
          <div className="detail-hero__collapse" id="detail-hero-content">
          <div className="detail-hero__content">
            <div className="detail-poster">
              <Poster
                item={anime}
                alt={`${anime.title} cover`}
                loading="eager"
                priority
              />
            </div>
            <div className="detail-info">
            <p className="detail-eyebrow">
              <span>Anime details</span>
              {anime.update_day && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{anime.update_day}</span>
                </>
              )}
            </p>
            <h1>{anime.title}</h1>
            <p className="detail-description">
              {anime.description ||
                "No synopsis is listed for this title yet. Pick a source and episode below to start watching."}
            </p>
            <section
              className="detail-about"
              aria-labelledby="about-this-anime"
            >
              <div className="detail-section-head">
                <p className="detail-eyebrow">Information</p>
                <h2 id="about-this-anime">About this anime</h2>
              </div>
              {metadataEntries.length > 0 ? (
                <dl className="detail-meta-grid">
                  {metadataEntries.map(([label, value]) => {
                    const isUrl = /^https?:\/\//i.test(value);
                    return (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>
                          {isUrl ? (
                            <a
                              href={value}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {stripProtocol(value)}
                              <ArrowUpRight size={12} aria-hidden="true" />
                            </a>
                          ) : (
                            value
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              ) : (
                <p className="detail-empty-meta">
                  No extra metadata is listed for this title. The synopsis,
                  sources, and episodes are everything the weekly index
                  provides.
                </p>
              )}
            </section>
            <div className="detail-facts">
              <span>
                <strong>{sources.length}</strong> video sources
              </span>
              {(anime.latest_label || anime.listing_episode) && (
                <span>
                  <strong>{anime.latest_label || anime.listing_episode}</strong>{" "}
                  latest episode
                </span>
              )}
              {anime.scraped_at && <span>Indexed {snapshot.date}</span>}
            </div>
            <div className="detail-actions">
              {!mobileIntroLayout && (
                <StarButton
                  starred={starred}
                  busy={starBusy}
                  onClick={() =>
                    onToggleStar({
                      detail_url: anime.detail_url,
                      title: anime.title,
                    })
                  }
                />
              )}
              <a
                className="detail-source-link"
                href={anime.detail_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open original page
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            </div>
            </div>
          </div>
          </div>
        </header>

        <section
          className="watch-layout"
          aria-label="Watch and download episodes"
        >
          <div className="watch-main">
            <div className="player-card">
              <div className={`watch-player watch-player--${watchState.status}`}>
                {watchState.status === "ready" && watchState.directUrl && (
                  <SitePlayer
                    key={`${selectedSourceId}-${activeEpisode}-${watchRetry}-${watchState.directUrl}`}
                    src={watchState.directUrl}
                    title={playerTitle}
                    poster={anime.cover_url || undefined}
                    hls={watchState.isHls}
                    autoPlay
                    progressKey={episodeProgressKey(animeId, activeEpisode)}
                    historyInfo={{
                      animeId: String(animeId),
                      animeTitle: anime.title,
                      episode: activeEpisode,
                      episodeLabel: activeLabel,
                      coverUrl: anime.cover_url || "",
                      sourceId: selectedSourceId,
                      sourceName: activeSourceName,
                      sourceBadge: activeSourceBadge,
                    }}
                  />
                )}
                {watchState.status === "loading" && (
                  <div className="player-state" role="status">
                    <LoaderCircle
                      className="spin-icon"
                      size={27}
                      aria-hidden="true"
                    />
                    <p>Preparing the stream…</p>
                    <span>
                      {activeLabel}
                      {activeSourceName ? ` · ${activeSourceName}` : ""}
                    </span>
                  </div>
                )}
                {watchState.status === "error" && (
                  <div className="player-state player-state--error" role="alert">
                    <span className="player-state__mark" aria-hidden="true">
                      !
                    </span>
                    <p>The player could not be prepared.</p>
                    <span>{watchState.error}</span>
                    <button
                      type="button"
                      className="player-retry"
                      onClick={retryWatch}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
                      Try again
                    </button>
                  </div>
                )}
                {watchState.status === "idle" && (
                  <div className="player-state">
                    <Play size={26} aria-hidden="true" />
                    <p>Choose a source and episode to start watching.</p>
                  </div>
                )}
              </div>
              <div className="player-caption">
                <div>
                  <p className="player-caption__kicker">Now playing</p>
                  <h2>
                    {activeLabel}
                    {selectedSource && (
                      <span>
                        {activeSourceBadge && (
                          <em className="source-vip-badge">
                            {activeSourceBadge}
                          </em>
                        )}
                        {activeSourceName}
                      </span>
                    )}
                  </h2>
                </div>
                <p className="player-caption__hint">
                  If this source stays blank or buffers, choose another video
                  source. The original page is always one click away.
                </p>
              </div>
            </div>
          </div>

          <aside className="watch-side">
            <div className="selection-panel">
              <section className="selection-block" aria-labelledby="source-heading">
                <div className="selection-head">
                  <h2 id="source-heading">Video source</h2>
                  <span>{sources.length} available</span>
                </div>
                <div
                  className="source-options"
                  role="group"
                  aria-label="Video source"
                >
                  {sources.map((source) => {
                    const isSelected = source.source_id === selectedSourceId;
                    return (
                      <button
                        type="button"
                        key={source.source_id}
                        className={`source-option${isSelected ? " is-selected" : ""}`}
                        aria-pressed={isSelected}
                        aria-label={`${source.badge ? `${source.badge} ` : ""}${source.name} — ${source.episode_count} episodes`}
                        onClick={() => chooseSource(source)}
                      >
                        <span className="source-option__name">
                          {source.badge && (
                            <em className="source-vip-badge">{source.badge}</em>
                          )}
                          {source.name}
                        </span>
                        <span className="source-option__count">
                          {source.episode_count} eps
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section
                className="selection-block selection-block--episodes"
                aria-labelledby="episodes-heading"
              >
                <div className="selection-head">
                  <h2 id="episodes-heading">Episodes</h2>
                  <span>{episodes.length} available</span>
                </div>
                <div className="episode-tools">
                  <p>
                    Play an episode, or tick episodes to download from{" "}
                    <strong>{activeSourceName || "this source"}</strong>.
                  </p>
                  {episodes.length > 1 && (
                    <div className="episode-bulk">
                      <button type="button" onClick={selectAllEpisodes}>
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={clearEpisodeSelection}
                        disabled={selectedCount === 0}
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>
                <div
                  className="episode-list"
                  role="group"
                  aria-label={`Episodes available on ${activeSourceName}`}
                >
                  {episodes.map((episode) => {
                    const isWatching = episode.number === activeEpisode;
                    const isSelected = selectedEpisodes.has(episode.number);
                    return (
                      <div
                        className={`episode-tile${isWatching ? " is-watching" : ""}${isSelected ? " is-selected" : ""}`}
                        key={episode.number}
                      >
                        <button
                          type="button"
                          className="episode-watch"
                          aria-pressed={isWatching}
                          onClick={() => chooseEpisode(episode.number)}
                        >
                          <Play
                            size={11}
                            fill={isWatching ? "currentColor" : "none"}
                            aria-hidden="true"
                          />
                          <span>{episode.label}</span>
                        </button>
                        <label
                          className="episode-select"
                          title={`Select ${episode.label} for download`}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            aria-label={`Select ${episode.label} for download`}
                            onChange={(event) =>
                              toggleEpisodeSelection(
                                episode.number,
                                event.target.checked,
                              )
                            }
                          />
                          <span
                            className="episode-select__box"
                            aria-hidden="true"
                          >
                            <Check size={10} strokeWidth={3} />
                          </span>
                        </label>
                      </div>
                    );
                  })}
                </div>
              </section>

              <div className="download-tray">
                <div>
                  <p className="download-tray__kicker">Download queue</p>
                  <p className="download-tray__summary">
                    {selectedCount > 0
                      ? `${selectedCount} ${
                          selectedCount === 1 ? "episode" : "episodes"
                        } selected from ${activeSourceName}`
                      : "Select episodes above to download them"}
                  </p>
                </div>
                <button
                  type="button"
                  className="download-selected"
                  disabled={selectedCount === 0 || downloading}
                  onClick={handleDownloadSelected}
                >
                  {downloading ? (
                    <LoaderCircle
                      className="spin-icon"
                      size={16}
                      aria-hidden="true"
                    />
                  ) : (
                    <Download size={16} aria-hidden="true" />
                  )}
                  {downloading ? "Queuing…" : "Download selected"}
                </button>
              </div>

              {downloadNotice && (
                <div
                  className={`download-notice download-notice--${downloadNotice.tone}`}
                  role={downloadNotice.tone === "error" ? "alert" : "status"}
                >
                  <p>{downloadNotice.message}</p>
                  {downloadNotice.tone !== "error" && (
                    <button type="button" onClick={onOpenLibrary}>
                      View downloads
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </aside>
        </section>

        {(relatedAnimes.length > 0 || recommendedAnimes.length > 0) && (
          <div className="related-sections">
            {relatedAnimes.length > 0 && (
              <section
                className="related-anime-section"
                aria-labelledby="related-anime-heading"
              >
                <div className="detail-section-head">
                  <p className="detail-eyebrow">Same universe</p>
                  <h2 id="related-anime-heading">Related anime</h2>
                </div>
                <ul className="related-anime-list">
                  {relatedAnimes.map((related) => (
                    <li key={related.anime_id}>
                      <a
                        className="related-anime-link"
                        href={`/anime/${related.anime_id}`}
                        onClick={(event) =>
                          openRelatedAnime(event, related.anime_id)
                        }
                      >
                        <span>{related.title}</span>
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {recommendedAnimes.length > 0 && (
              <section
                className="related-anime-section"
                aria-labelledby="recommended-anime-heading"
              >
                <div className="detail-section-head">
                  <p className="detail-eyebrow">More to watch</p>
                  <h2 id="recommended-anime-heading">You may also like</h2>
                </div>
                <ul className="recommended-anime-grid">
                  {recommendedAnimes.map((recommended) => (
                    <li key={recommended.anime_id}>
                      <a
                        className="recommended-anime-card"
                        href={`/anime/${recommended.anime_id}`}
                        onClick={(event) =>
                          openRelatedAnime(event, recommended.anime_id)
                        }
                      >
                        <span className="recommended-anime-card__cover">
                          <Poster
                            item={recommended}
                            alt=""
                            loading="lazy"
                          />
                          {recommended.episode && (
                            <span className="recommended-anime-card__episode">
                              {recommended.episode}
                            </span>
                          )}
                        </span>
                        <span className="recommended-anime-card__title">
                          {recommended.title}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
