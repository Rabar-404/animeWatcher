import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Clapperboard,
  Clock3,
  Download,
  FolderDown,
  HardDrive,
  LoaderCircle,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  deleteDownloadedAnime,
  deleteDownloadedEpisode,
  fetchDownloadedLibrary,
  fetchLibrary,
} from "../api.js";
import {
  formatBytes,
  formatSpeed,
  formatTimestamp,
  getAnimeId,
} from "../lib/catalog.js";
import { episodeProgressKey } from "../lib/watchProgress.js";
import Poster from "./Poster.jsx";
import SitePlayer from "./SitePlayer.jsx";

const DEFAULT_TITLE = "Anime Watcher — This week in anime";
const EMPTY_LIST = [];

function isPlainLeftClick(event) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function readDownloadQuery() {
  const params = new URLSearchParams(window.location.search);
  return {
    animeId: params.get("anime") || "",
    episodeId: params.get("episode") || "",
  };
}

function latestEpisode(anime) {
  return anime?.episodes?.[anime.episodes.length - 1] || null;
}

function reconcileSelection(animes, current, wanted) {
  if (animes.length === 0) return { animeId: "", episodeId: "" };

  const currentAnime = animes.find((anime) => anime.anime_id === current.animeId);
  if (currentAnime) {
    const currentEpisode = currentAnime.episodes.find(
      (episode) => episode.job_id === current.episodeId,
    );
    if (currentEpisode) return current;
    const fallbackEpisode =
      currentAnime.episodes.find(
        (episode) => episode.job_id === wanted.episodeId,
      ) || latestEpisode(currentAnime);
    return {
      animeId: currentAnime.anime_id,
      episodeId: fallbackEpisode?.job_id || "",
    };
  }

  const preferredAnime = animes.find(
    (anime) => anime.anime_id === wanted.animeId,
  );
  if (!preferredAnime) return { animeId: "", episodeId: "" };
  const preferredEpisode =
    preferredAnime.episodes.find(
      (episode) =>
        episode.job_id === wanted.episodeId ||
        String(episode.episode) === wanted.episodeId,
    ) || latestEpisode(preferredAnime);
  return {
    animeId: preferredAnime.anime_id,
    episodeId: preferredEpisode?.job_id || "",
  };
}

function episodeLabel(episode) {
  return episode?.label || `Episode ${episode?.episode ?? ""}`.trim();
}

function downloadJobLabel(job) {
  return job.episode_label || `Episode ${job.episode}`;
}

function DownloadingCoverOverlay({ job, progress, speedLabel }) {
  const downloading = job.status === "downloading";
  return (
    <span className="downloads-grid__download-overlay">
      <span className="downloads-grid__download-label">
        {downloading ? "Downloading" : "Queued"}
      </span>
      <span
        className="downloads-grid__progress-line"
        role="progressbar"
        aria-label={
          downloading
            ? `Downloading ${job.anime_name}, episode ${job.episode}`
            : `Queued ${job.anime_name}, episode ${job.episode}`
        }
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={downloading ? progress : 0}
      >
        <span
          style={{
            width: downloading ? `${Math.max(progress, 3)}%` : "0%",
          }}
        />
      </span>
      <span className="downloads-grid__download-stats">
        {downloading ? (
          <>
            <span className="downloads-grid__download-value">
              {progress}%
            </span>
            <span aria-hidden="true">·</span>
            <span className="downloads-grid__download-speed">
              {speedLabel}
            </span>
          </>
        ) : (
          <span className="downloads-grid__download-value">Waiting</span>
        )}
      </span>
    </span>
  );
}

function DeleteDownloadDialog({
  title,
  description,
  deleting,
  error,
  onCancel,
  onConfirm,
}) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    cancelRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        if (!deleting) {
          event.preventDefault();
          onCancel();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeInside = root.contains(document.activeElement);
      if (event.shiftKey && (!activeInside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (!activeInside || document.activeElement === last)
      ) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [deleting, onCancel]);

  return (
    <div className="delete-dialog-layer">
      <div
        className="delete-dialog-backdrop"
        aria-hidden="true"
        onClick={onCancel}
      />
      <div
        ref={dialogRef}
        className="delete-dialog"
        role="dialog"
        aria-modal="true"
        aria-busy={deleting}
        aria-labelledby="delete-download-title"
        aria-describedby="delete-download-description"
      >
        <span className="delete-dialog__icon" aria-hidden="true">
          <Trash2 size={22} />
        </span>
        <p className="downloads-kicker">Remove downloads</p>
        <h2 id="delete-download-title">{title}</h2>
        <p id="delete-download-description" className="delete-dialog__copy">
          {description}
        </p>
        {error && (
          <p className="delete-dialog__error" role="alert">
            {error}
          </p>
        )}
        <div className="delete-dialog__actions">
          <button
            ref={cancelRef}
            type="button"
            className="delete-dialog__cancel"
            disabled={deleting}
            onClick={onCancel}
          >
            Keep downloads
          </button>
          <button
            type="button"
            className="delete-dialog__confirm"
            disabled={deleting}
            onClick={onConfirm}
          >
            {deleting ? (
              <LoaderCircle className="spin-icon" size={15} aria-hidden="true" />
            ) : (
              <Trash2 size={15} aria-hidden="true" />
            )}
            {deleting ? "Deleting…" : "Delete permanently"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function DownloadsPage({
  onGoHome,
  onOpenAnime,
  onLibraryUpdated,
  onNotify,
  library = null,
  catalogItems = EMPTY_LIST,
}) {
  const [downloadsState, setDownloadsState] = useState({
    status: "loading",
    data: null,
    error: null,
  });
  const [reloadToken, setReloadToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [selection, setSelection] = useState({
    animeId: "",
    episodeId: "",
  });
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletingKey, setDeletingKey] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const initialQueryRef = useRef(readDownloadQuery());
  const libraryDownloads = library?.downloads || EMPTY_LIST;
  const completedCount = library?.summary?.completed_downloads;
  const lastCompletedCountRef = useRef(
    typeof completedCount === "number" ? completedCount : null,
  );
  const speedSamplesRef = useRef(new Map());
  const [downloadSpeeds, setDownloadSpeeds] = useState({});

  useEffect(() => {
    document.title = "Downloaded anime — Anime Watcher";
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let ignore = false;

    fetchDownloadedLibrary(controller.signal)
      .then((data) => {
        if (ignore) return;
        setDownloadsState({ status: "ready", data, error: null });
        const wanted = initialQueryRef.current;
        initialQueryRef.current = { animeId: "", episodeId: "" };
        setSelection((current) =>
          reconcileSelection(data.animes, current, wanted),
        );
      })
      .catch((error) => {
        if (ignore || error.name === "AbortError") return;
        setDownloadsState({
          status: "error",
          data: null,
          error: error.message,
        });
      })
      .finally(() => {
        if (!ignore) setRefreshing(false);
      });

    return () => {
      ignore = true;
      controller.abort();
    };
  }, [reloadToken]);

  useEffect(() => {
    if (typeof completedCount !== "number") return;
    if (lastCompletedCountRef.current === null) {
      lastCompletedCountRef.current = completedCount;
      return;
    }
    if (lastCompletedCountRef.current === completedCount) return;
    lastCompletedCountRef.current = completedCount;
    setRefreshing(true);
    setReloadToken((token) => token + 1);
  }, [completedCount]);

  useEffect(() => {
    const now = Date.now();
    const downloadingJobs = libraryDownloads.filter(
      (job) => job.status === "downloading",
    );
    const activeIds = new Set(downloadingJobs.map((job) => job.id));
    setDownloadSpeeds((previous) => {
      const next = {};
      for (const job of downloadingJobs) {
        const bytes = Number(job.bytes_downloaded) || 0;
        const lastSample = speedSamplesRef.current.get(job.id);
        let speed = previous[job.id];
        if (lastSample && now > lastSample.time) {
          const elapsedSeconds = (now - lastSample.time) / 1000;
          const instant =
            Math.max(0, bytes - lastSample.bytes) / elapsedSeconds;
          speed =
            typeof speed === "number"
              ? speed * 0.45 + instant * 0.55
              : instant;
        } else if (!lastSample) {
          const startedAt = Date.parse(job.started_at || "");
          if (Number.isFinite(startedAt) && now > startedAt) {
            speed = bytes / Math.max(0.1, (now - startedAt) / 1000);
          }
        }
        if (Number.isFinite(speed) && speed >= 0) {
          next[job.id] = speed;
        }
        speedSamplesRef.current.set(job.id, { bytes, time: now });
      }
      for (const id of [...speedSamplesRef.current.keys()]) {
        if (!activeIds.has(id)) speedSamplesRef.current.delete(id);
      }
      return next;
    });
  }, [libraryDownloads]);

  function reload() {
    setRefreshing(true);
    setReloadToken((token) => token + 1);
    if (onLibraryUpdated) {
      fetchLibrary()
        .then((next) => {
          if (typeof next?.summary?.completed_downloads === "number") {
            lastCompletedCountRef.current = next.summary.completed_downloads;
          }
          onLibraryUpdated(next);
        })
        .catch(() => {
          // The downloads endpoint has its own error state and retry.
        });
    }
  }

  const data = downloadsState.data;
  const animes = data?.animes || [];
  const activeJobs = libraryDownloads
    .filter((job) => job.status === "queued" || job.status === "downloading")
    .sort((left, right) => {
      if (left.status === right.status) return 0;
      return left.status === "downloading" ? -1 : 1;
    });
  const activeAnimeCards = [];
  const activeByAnime = new Map();
  for (const job of activeJobs) {
    const existing = activeByAnime.get(job.anime_id);
    if (existing) {
      existing.jobs.push(job);
    } else {
      const entry = { animeId: job.anime_id, jobs: [job] };
      activeByAnime.set(job.anime_id, entry);
      activeAnimeCards.push(entry);
    }
  }
  const completedAnimeIds = new Set(animes.map((anime) => anime.anime_id));
  const activeOnlyAnimeCards = activeAnimeCards.filter(
    (entry) => !completedAnimeIds.has(entry.animeId),
  );
  const selectedAnime =
    animes.find((anime) => anime.anime_id === selection.animeId) || null;
  const selectedEpisode =
    selectedAnime?.episodes.find(
      (episode) => episode.job_id === selection.episodeId,
    ) ||
    latestEpisode(selectedAnime);
  const selectedAnimeId = selectedAnime?.anime_id || "";
  const selectedEpisodeId = selectedEpisode?.job_id || "";
  const selectedAnimeJobs = activeJobs
    .filter((job) => job.anime_id === selectedAnime?.anime_id)
    .sort((left, right) => Number(left.episode) - Number(right.episode));

  useEffect(() => {
    if (downloadsState.status !== "ready") return;
    if (!selectedAnimeId || !selectedEpisodeId) {
      window.history.replaceState({}, "", "/downloads");
      return;
    }
    const params = new URLSearchParams();
    params.set("anime", selectedAnimeId);
    params.set("episode", selectedEpisodeId);
    window.history.replaceState(
      {},
      "",
      `/downloads?${params.toString()}`,
    );
  }, [downloadsState.status, selectedAnimeId, selectedEpisodeId]);

  function chooseAnime(anime) {
    if (!anime || anime.anime_id === selectedAnime?.anime_id) return;
    const nextEpisode = latestEpisode(anime);
    setSelection({
      animeId: anime.anime_id,
      episodeId: nextEpisode?.job_id || "",
    });
  }

  function chooseEpisode(episode) {
    if (!selectedAnime || episode.job_id === selectedEpisode?.job_id) return;
    setSelection({
      animeId: selectedAnime.anime_id,
      episodeId: episode.job_id,
    });
  }

  function showLibrary() {
    setSelection({ animeId: "", episodeId: "" });
    setDeleteError("");
    if (import.meta.env.MODE !== "test") {
      try {
        window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      } catch {
        // Older browsers may reject behavior: instant; navigation still works.
      }
    }
  }

  function requestDeleteAnime(anime) {
    setDeleteError("");
    setDeleteTarget({
      kind: "anime",
      key: `anime:${anime.anime_id}`,
      anime,
    });
  }

  function requestDeleteEpisode(anime, episode) {
    setDeleteError("");
    setDeleteTarget({
      kind: "episode",
      key: `episode:${episode.job_id}`,
      anime,
      episode,
    });
  }

  function cancelDelete() {
    if (deletingKey) return;
    setDeleteError("");
    setDeleteTarget(null);
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingKey) return;
    const target = deleteTarget;
    setDeletingKey(target.key);
    setDeleteError("");
    try {
      const result =
        target.kind === "anime"
          ? await deleteDownloadedAnime(target.anime.anime_id)
          : await deleteDownloadedEpisode(target.episode.job_id);
      const nextDownloads = result.downloaded;
      setDownloadsState({ status: "ready", data: nextDownloads, error: null });
      setSelection((current) =>
        reconcileSelection(nextDownloads.animes, current, {
          animeId: "",
          episodeId: "",
        }),
      );
      if (typeof result.library?.summary?.completed_downloads === "number") {
        lastCompletedCountRef.current =
          result.library.summary.completed_downloads;
      }
      if (onLibraryUpdated) onLibraryUpdated(result.library);
      setDeleteTarget(null);
      if (onNotify) {
        const freed = formatBytes(result.deleted?.freed_bytes || 0);
        onNotify(
          target.kind === "anime"
            ? `Deleted “${target.anime.title}” from downloads and freed ${freed}.`
            : `Deleted ${episodeLabel(target.episode)} of “${target.anime.title}” and freed ${freed}.`,
          "success",
        );
      }
    } catch (error) {
      setDeleteError(
        error?.message ||
          (target.kind === "anime"
            ? "Could not delete this downloaded anime."
            : "Could not delete this downloaded episode."),
      );
    } finally {
      setDeletingKey("");
    }
  }

  function goHomeWithEvent(event) {
    if (isPlainLeftClick(event)) {
      event.preventDefault();
      onGoHome();
    }
  }

  function openAnimeWithEvent(event) {
    if (
      onOpenAnime &&
      selectedAnime &&
      isPlainLeftClick(event)
    ) {
      event.preventDefault();
      onOpenAnime(selectedAnime.anime_id);
    }
  }

  function coverForActiveJob(job) {
    const catalogMatch = catalogItems.find(
      (item) => getAnimeId(item.detail_url) === job.anime_id,
    );
    if (catalogMatch?.cover_url) return catalogMatch.cover_url;
    const star = (library?.stars || []).find(
      (entry) => entry.anime_id === job.anime_id,
    );
    return star?.cover_url || "";
  }

  const summary = data?.summary;
  const storage = data?.storage;
  const hasStorage =
    storage?.free_bytes != null &&
    Number.isFinite(Number(storage.free_bytes));
  const totalStorage = Number(storage?.total_bytes);
  const usedStorage = Number(storage?.used_bytes);
  const storageUsagePercent =
    hasStorage && totalStorage > 0 && Number.isFinite(usedStorage)
      ? Math.min(100, Math.max(0, Math.round((usedStorage / totalStorage) * 100)))
      : null;
  const storageTitle = hasStorage
    ? `Free space on the download drive: ${formatBytes(storage.free_bytes)} available` +
      (totalStorage > 0 && Number.isFinite(usedStorage)
        ? ` · ${formatBytes(usedStorage)} used of ${formatBytes(totalStorage)}`
        : "") +
      ` · ${storage.download_dir}`
    : "Free space for downloads is unavailable";
  let deleteDialogTitle = "";
  let deleteDialogDescription = "";
  if (deleteTarget?.kind === "anime") {
    const episodeCount = deleteTarget.anime.episode_count;
    deleteDialogTitle = `Delete “${deleteTarget.anime.title}”?`;
    deleteDialogDescription =
      `This permanently deletes ${episodeCount} downloaded ` +
      `${episodeCount === 1 ? "episode" : "episodes"} ` +
      `(${formatBytes(deleteTarget.anime.total_bytes)}) from your disk. ` +
      "This cannot be undone.";
  } else if (deleteTarget?.kind === "episode") {
    deleteDialogTitle = `Delete “${episodeLabel(deleteTarget.episode)}”?`;
    deleteDialogDescription =
      `This permanently deletes ${episodeLabel(deleteTarget.episode)} of ` +
      `“${deleteTarget.anime.title}” ` +
      `(${formatBytes(deleteTarget.episode.size_bytes)}) from your disk. ` +
      "This cannot be undone.";
  }

  return (
    <div className="downloads-page">
      <nav className="detail-crumbs" aria-label="Breadcrumb">
        <a href="/" onClick={goHomeWithEvent}>
          <ArrowLeft size={15} aria-hidden="true" />
          Weekly index
        </a>
        <span aria-hidden="true">/</span>
        <span aria-current="page">Downloads</span>
      </nav>

      <header className="downloads-hero">
        <div className="downloads-hero__copy">
          <p className="detail-eyebrow">
            <span>Offline shelf</span>
            <span aria-hidden="true">·</span>
            <span>Saved on this device</span>
          </p>
          <h1>
            Downloaded <em>episodes.</em>
          </h1>
          <p className="downloads-lede">
            Pick a saved anime, choose one of its episodes, and press play
            right here — no source lookup needed.
          </p>
        </div>
        <div className="downloads-hero__aside">
          {downloadsState.status === "ready" && summary && (
            <dl className="downloads-stats" aria-label="Downloads summary">
              <div>
                <dt>Anime</dt>
                <dd>{summary.anime_count}</dd>
              </div>
              <div>
                <dt>Episodes</dt>
                <dd>{summary.episode_count}</dd>
              </div>
              <div>
                <dt>On disk</dt>
                <dd>{formatBytes(summary.total_bytes)}</dd>
              </div>
              <div className="downloads-stat--storage" title={storageTitle}>
                <dt>
                  <HardDrive size={11} aria-hidden="true" />
                  Free space
                </dt>
                <dd>
                  {hasStorage
                    ? formatBytes(storage.free_bytes)
                    : "Unavailable"}
                </dd>
              </div>
            </dl>
          )}
          {downloadsState.status === "ready" && storageUsagePercent != null && (
            <div
              className="downloads-capacity"
              title={`Download drive: ${storage.download_dir}`}
            >
              <div className="downloads-capacity__labels">
                <span>Download drive</span>
                <span>{storageUsagePercent}% used</span>
              </div>
              <div
                className="downloads-capacity__track"
                role="progressbar"
                aria-label="Download drive usage"
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow={storageUsagePercent}
              >
                <span
                  style={{ width: `${Math.max(storageUsagePercent, 2)}%` }}
                />
              </div>
            </div>
          )}
          <button
            type="button"
            className="downloads-refresh"
            disabled={refreshing || downloadsState.status === "loading"}
            onClick={reload}
          >
            <RefreshCw
              className={refreshing ? "spin-icon" : ""}
              size={15}
              aria-hidden="true"
            />
            {refreshing ? "Refreshing…" : "Refresh library"}
          </button>
        </div>
      </header>

      {downloadsState.status === "loading" && (
        <section
          className="downloads-state"
          role="status"
          aria-live="polite"
        >
          <span className="downloads-state__icon" aria-hidden="true">
            <LoaderCircle className="spin-icon" size={25} />
          </span>
          <p className="state-kicker">Local library</p>
          <h2>Opening your offline shelf…</h2>
          <p>Checking which downloaded episodes are ready to play.</p>
        </section>
      )}

      {downloadsState.status === "error" && (
        <section className="downloads-state downloads-state--error" role="alert">
          <span className="error-mark" aria-hidden="true">
            !
          </span>
          <p className="state-kicker">Downloads unavailable</p>
          <h2>We couldn&apos;t load your downloads.</h2>
          <p>{downloadsState.error}</p>
          <button type="button" className="state-button" onClick={reload}>
            <RefreshCw size={16} aria-hidden="true" />
            Try again
          </button>
        </section>
      )}

      {downloadsState.status === "ready" &&
        animes.length === 0 &&
        activeAnimeCards.length === 0 && (
        <section className="empty-state downloads-empty">
          <span className="empty-icon" aria-hidden="true">
            <FolderDown size={25} />
          </span>
          <p className="state-kicker">Nothing saved yet</p>
          <h2>Your offline shelf is waiting.</h2>
          <p>
            Completed downloads will appear here. Star an anime for automatic
            downloads, or pick episodes to download from an anime page.
          </p>
          <a className="state-button" href="/" onClick={goHomeWithEvent}>
            <Clapperboard size={16} aria-hidden="true" />
            Browse weekly anime
          </a>
        </section>
      )}

      {downloadsState.status === "ready" &&
        (animes.length > 0 || activeAnimeCards.length > 0) &&
        !(selectedAnime && selectedEpisode) && (
          <section
            className="downloads-grid-view"
            aria-labelledby="downloads-library-heading"
          >
            <div className="downloads-grid-head">
              <div>
                <p className="downloads-kicker">Saved titles</p>
                <h2 id="downloads-library-heading">Your library</h2>
              </div>
              <span className="downloads-library__count">
                {animes.length + activeOnlyAnimeCards.length}
              </span>
            </div>
            <ul className="downloads-grid">
              {animes.map((anime) => {
                const deleting = deletingKey === `anime:${anime.anime_id}`;
                const activeEntry = activeByAnime.get(anime.anime_id);
                let activeJob = null;
                let activeProgress = 0;
                let activeSpeedLabel = "…";
                let activeLabel = "";
                if (activeEntry) {
                  activeJob =
                    activeEntry.jobs.find(
                      (entry) => entry.status === "downloading",
                    ) || activeEntry.jobs[0];
                  activeProgress = Math.round(
                    Math.max(
                      0,
                      Math.min(1, Number(activeJob.progress) || 0),
                    ) * 100,
                  );
                  const activeSpeed = downloadSpeeds[activeJob.id];
                  activeSpeedLabel =
                    typeof activeSpeed === "number"
                      ? formatSpeed(activeSpeed)
                      : "…";
                  activeLabel = downloadJobLabel(activeJob);
                }
                const activeDownloading =
                  activeJob?.status === "downloading";
                const activeStatus = activeJob
                  ? activeDownloading
                    ? `downloading ${activeLabel}, ${activeProgress}%`
                    : `queued ${activeLabel}`
                  : "";
                return (
                  <li
                    key={anime.anime_id}
                    className={`downloads-grid__item${
                      activeEntry ? " downloads-grid__item--downloading" : ""
                    }`}
                  >
                    <button
                      type="button"
                      className={`downloads-grid__card${
                        activeEntry
                          ? " downloads-grid__card--downloading downloads-grid__card--playable"
                          : ""
                      }`}
                      aria-label={`${anime.title} — ${anime.episode_count} ${
                        anime.episode_count === 1 ? "episode" : "episodes"
                      } · ${formatBytes(anime.total_bytes)}${
                        activeEntry ? ` · ${activeStatus}` : ""
                      }`}
                      onClick={() => chooseAnime(anime)}
                    >
                      <span
                        className={`downloads-grid__cover${
                          activeEntry
                            ? " downloads-grid__cover--downloading"
                            : ""
                        }`}
                      >
                        <Poster item={anime} alt="" loading="lazy" />
                        {activeEntry ? (
                          <DownloadingCoverOverlay
                            job={activeJob}
                            progress={activeProgress}
                            speedLabel={activeSpeedLabel}
                          />
                        ) : (
                          <span
                            className="downloads-grid__play"
                            aria-hidden="true"
                          >
                            <Play size={15} fill="currentColor" />
                          </span>
                        )}
                      </span>
                      <span className="downloads-grid__title">
                        {anime.title}
                      </span>
                      <span
                        className={`downloads-grid__meta${
                          activeEntry
                            ? " downloads-grid__meta--downloading"
                            : ""
                        }`}
                      >
                        {anime.episode_count}{" "}
                        {anime.episode_count === 1
                          ? "episode"
                          : "episodes"}{" "}
                        · {formatBytes(anime.total_bytes)}
                        {activeEntry
                          ? activeDownloading
                            ? ` · Downloading ${activeLabel}`
                            : ` · Queued ${activeLabel}`
                          : ""}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="downloads-grid__delete"
                      aria-label={`Delete downloaded episodes of ${anime.title}`}
                      title={`Delete ${anime.title} downloads`}
                      disabled={deleting}
                      onClick={() => requestDeleteAnime(anime)}
                    >
                      {deleting ? (
                        <LoaderCircle
                          className="spin-icon"
                          size={15}
                          aria-hidden="true"
                        />
                      ) : (
                        <Trash2 size={15} aria-hidden="true" />
                      )}
                    </button>
                  </li>
                );
              })}
              {activeOnlyAnimeCards.map(({ animeId, jobs }) => {
                const job =
                  jobs.find((entry) => entry.status === "downloading") ||
                  jobs[0];
                const downloading = job.status === "downloading";
                const progress = Math.round(
                  Math.max(0, Math.min(1, Number(job.progress) || 0)) * 100,
                );
                const label = downloadJobLabel(job);
                const speed = downloadSpeeds[job.id];
                const speedLabel =
                  typeof speed === "number" ? formatSpeed(speed) : "…";
                return (
                  <li
                    key={`active-${animeId}`}
                    className="downloads-grid__item downloads-grid__item--downloading"
                  >
                    <div
                      className="downloads-grid__card downloads-grid__card--downloading"
                      role="group"
                      aria-label={`${job.anime_name} — ${
                        downloading
                          ? `downloading ${label}, ${progress}%`
                          : `queued ${label}`
                      }`}
                    >
                      <span className="downloads-grid__cover downloads-grid__cover--downloading">
                        <Poster
                          item={{
                            title: job.anime_name,
                            cover_url: coverForActiveJob(job),
                          }}
                          alt=""
                          loading="lazy"
                        />
                        <DownloadingCoverOverlay
                          job={job}
                          progress={progress}
                          speedLabel={speedLabel}
                        />
                      </span>
                      <span className="downloads-grid__title">
                        {job.anime_name}
                      </span>
                      <span className="downloads-grid__meta downloads-grid__meta--downloading">
                        {downloading
                          ? `Downloading ${label} · ${progress}%`
                          : `Queued ${label}`}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

      {downloadsState.status === "ready" &&
        selectedAnime &&
        selectedEpisode && (
          <div className="downloads-watch">
            <div className="downloads-watch__bar">
              <button
                type="button"
                className="downloads-back"
                onClick={showLibrary}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                All downloads
              </button>
              <div className="downloads-watch__heading">
                <p className="downloads-kicker">Now viewing</p>
                <h2>{selectedAnime.title}</h2>
              </div>
              <button
                type="button"
                className="downloads-watch__delete"
                aria-label={`Delete downloaded episodes of ${selectedAnime.title}`}
                title={`Delete ${selectedAnime.title} downloads`}
                disabled={
                  deletingKey === `anime:${selectedAnime.anime_id}`
                }
                onClick={() => requestDeleteAnime(selectedAnime)}
              >
                {deletingKey === `anime:${selectedAnime.anime_id}` ? (
                  <LoaderCircle
                    className="spin-icon"
                    size={15}
                    aria-hidden="true"
                  />
                ) : (
                  <Trash2 size={15} aria-hidden="true" />
                )}
                <span>Delete anime</span>
              </button>
            </div>

            <article className="player-card downloads-player">
              <div className="watch-player downloads-player__screen">
                <SitePlayer
                  key={selectedEpisode.job_id}
                  src={selectedEpisode.stream_url}
                  poster={selectedAnime.cover_url || undefined}
                  title={`${selectedAnime.title} — ${episodeLabel(selectedEpisode)}`}
                  className="downloads-site-player"
                  progressKey={episodeProgressKey(
                    selectedAnime.anime_id,
                    selectedEpisode.episode,
                  )}
                  historyInfo={{
                    animeId: String(selectedAnime.anime_id),
                    animeTitle: selectedAnime.title,
                    episode: selectedEpisode.episode,
                    episodeLabel: episodeLabel(selectedEpisode),
                    coverUrl: selectedAnime.cover_url || "",
                    sourceId: null,
                    sourceName: "Downloaded",
                    downloadJobId: selectedEpisode.job_id,
                  }}
                />
              </div>
              <div className="player-caption downloads-player__caption">
                <div aria-live="polite">
                  <p className="player-caption__kicker">
                    Now playing · Episode {selectedEpisode.episode}
                  </p>
                  <h2>
                    {episodeLabel(selectedEpisode)}
                    {" "}
                    <span>{selectedAnime.title}</span>
                  </h2>
                </div>
                <p className="player-caption__hint">
                  Playing from this device — no streaming source needed. Use
                  the player controls to pause, seek, or adjust the volume.
                </p>
              </div>
            </article>

            <div className="downloads-file-line">
              <FolderDown size={15} aria-hidden="true" />
              <span className="downloads-file-line__name">
                {selectedEpisode.file_name}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(selectedEpisode.size_bytes)}</span>
              {selectedEpisode.completed_at && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Saved {formatTimestamp(selectedEpisode.completed_at).full}
                  </span>
                </>
              )}
            </div>

            <section
              className="downloads-episodes"
              aria-labelledby="download-episodes-heading"
            >
              <div className="downloads-episodes__head">
                <div>
                  <p className="downloads-kicker">On this device</p>
                  <h2 id="download-episodes-heading">Choose an episode</h2>
                </div>
                <span>
                  {selectedAnime.episode_count}{" "}
                  {selectedAnime.episode_count === 1
                    ? "episode saved"
                    : "episodes saved"}
                  {selectedAnimeJobs.length > 0
                    ? ` · ${selectedAnimeJobs.length} active`
                    : ""}
                </span>
              </div>
              <div
                className="downloads-episode-grid"
                role="group"
                aria-label={`Downloaded episodes of ${selectedAnime.title}`}
              >
                {selectedAnime.episodes.map((episode) => {
                  const active = episode.job_id === selectedEpisode.job_id;
                  const episodeDeleting =
                    deletingKey === `episode:${episode.job_id}`;
                  return (
                    <div
                      key={episode.job_id}
                      className={`downloads-episode-item${active ? " is-active" : ""}`}
                    >
                      <button
                        type="button"
                        className="downloads-episode"
                        aria-pressed={active}
                        aria-label={`${active ? "Now playing" : "Play"} ${episodeLabel(episode)} — ${selectedAnime.title}`}
                        onClick={() => chooseEpisode(episode)}
                      >
                        <span
                          className="downloads-episode__num"
                          aria-hidden="true"
                        >
                          {active ? (
                            <Play size={14} fill="currentColor" />
                          ) : (
                            String(episode.episode).padStart(2, "0")
                          )}
                        </span>
                        <span className="downloads-episode__text">
                          <strong>{episodeLabel(episode)}</strong>
                          <span>{formatBytes(episode.size_bytes)}</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="downloads-episode__delete"
                        aria-label={`Delete downloaded episode ${episodeLabel(episode)} of ${selectedAnime.title}`}
                        title="Delete downloaded episode"
                        disabled={episodeDeleting}
                        onClick={() =>
                          requestDeleteEpisode(selectedAnime, episode)
                        }
                      >
                        {episodeDeleting ? (
                          <LoaderCircle
                            className="spin-icon"
                            size={14}
                            aria-hidden="true"
                          />
                        ) : (
                          <Trash2 size={14} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  );
                })}
                {selectedAnimeJobs.map((job) => {
                  const downloading = job.status === "downloading";
                  const progress = Math.round(
                    Math.max(0, Math.min(1, Number(job.progress) || 0)) * 100,
                  );
                  const speed = downloadSpeeds[job.id];
                  const speedLabel =
                    typeof speed === "number" ? formatSpeed(speed) : "…";
                  const label = downloadJobLabel(job);
                  return (
                    <div
                      key={`active-episode-${job.id}`}
                      className="downloads-episode-item downloads-episode-item--downloading"
                    >
                      <div
                        className="downloads-episode downloads-episode--downloading"
                        role="group"
                        aria-label={`${
                          downloading
                            ? `Downloading ${label}, ${progress}%`
                            : `Queued ${label}`
                        } — ${selectedAnime.title}`}
                      >
                        <span
                          className="downloads-episode__num"
                          aria-hidden="true"
                        >
                          {downloading ? (
                            <Download size={14} aria-hidden="true" />
                          ) : (
                            <Clock3 size={14} aria-hidden="true" />
                          )}
                        </span>
                        <span className="downloads-episode__text">
                          <strong>{label}</strong>
                          <span>
                            {downloading
                              ? `${progress}% · ${speedLabel}`
                              : "Queued · Waiting"}
                          </span>
                          <span
                            className="downloads-episode__progress"
                            role="progressbar"
                            aria-label={
                              downloading
                                ? `Downloading ${job.anime_name}, episode ${job.episode}`
                                : `Queued ${job.anime_name}, episode ${job.episode}`
                            }
                            aria-valuemin="0"
                            aria-valuemax="100"
                            aria-valuenow={downloading ? progress : 0}
                          >
                            <span
                              style={{
                                width: downloading
                                  ? `${Math.max(progress, 3)}%`
                                  : "0%",
                              }}
                            />
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <div className="downloads-footer-links">
              <a
                className="detail-source-link"
                href={`/anime/${selectedAnime.anime_id}`}
                onClick={openAnimeWithEvent}
              >
                Anime details
                <ArrowUpRight size={15} aria-hidden="true" />
              </a>
              <span className="downloads-location">
                <Clock3 size={14} aria-hidden="true" />
                Choose another episode above to switch playback.
              </span>
            </div>
          </div>
        )}

      {deleteTarget && (
        <DeleteDownloadDialog
          title={deleteDialogTitle}
          description={deleteDialogDescription}
          deleting={deletingKey === deleteTarget.key}
          error={deleteError}
          onCancel={cancelDelete}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}
