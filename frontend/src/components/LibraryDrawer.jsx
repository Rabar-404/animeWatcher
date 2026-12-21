import { useEffect, useRef } from "react";
import {
  CircleAlert,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
  RotateCw,
  Star,
  X,
} from "lucide-react";
import { formatBytes, formatTimestamp } from "../lib/catalog.js";
import Poster from "./Poster.jsx";

const STATUS_LABELS = {
  queued: "Queued",
  downloading: "Downloading",
  completed: "Saved",
  failed: "Failed",
};

function DownloadJob({ job, onRetry, retrying }) {
  const progress = Math.round(
    Math.max(0, Math.min(1, Number(job.progress) || 0)) * 100,
  );
  const downloaded = formatBytes(job.bytes_downloaded);
  const total = job.bytes_total
    ? ` of ${formatBytes(job.bytes_total)}`
    : "";

  return (
    <li className={`download-job download-job--${job.status}`}>
      <div className="download-job__top">
        <div>
          <h4>{job.anime_name}</h4>
          <p className="download-job__episode">
            Episode {job.episode}
            <span> · {job.episode_label}</span>
          </p>
        </div>
        <span className={`status-pill status-pill--${job.status}`}>
          {STATUS_LABELS[job.status] || job.status}
        </span>
      </div>

      {job.status === "queued" && (
        <p className="download-job__note">Waiting in the download queue…</p>
      )}

      {job.status === "downloading" && (
        <div className="download-progress">
          <div
            className="download-progress__track"
            role="progressbar"
            aria-label={`Downloading ${job.anime_name}, episode ${job.episode}`}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={progress}
          >
            <span style={{ width: `${Math.max(progress, 2)}%` }} />
          </div>
          <p>
            {progress}% · {downloaded}
            {total}
          </p>
        </div>
      )}

      {job.status === "completed" && (
        <>
          <p className="download-job__path" title={job.file_path || job.file_name}>
            <FolderOpen size={14} aria-hidden="true" />
            <span>{job.file_path || job.file_name}</span>
          </p>
          <p className="download-job__note">
            {job.completed_at
              ? `Saved ${formatTimestamp(job.completed_at).full}`
              : "Download complete"}
            {job.source && job.source !== "existing file"
              ? ` · via ${job.source}`
              : ""}
          </p>
        </>
      )}

      {job.status === "failed" && (
        <div className="download-job__failure">
          <p>
            <CircleAlert size={15} aria-hidden="true" />
            <span>{job.error || "The download could not be completed."}</span>
          </p>
          <button
            type="button"
            className="retry-download"
            disabled={retrying}
            onClick={() => onRetry(job)}
          >
            {retrying ? (
              <LoaderCircle className="spin-icon" size={14} aria-hidden="true" />
            ) : (
              <RotateCw size={14} aria-hidden="true" />
            )}
            {retrying ? "Retrying…" : "Retry download"}
          </button>
        </div>
      )}
    </li>
  );
}

export default function LibraryDrawer({
  open,
  library,
  onClose,
  onCheckNow,
  checking,
  onUnstar,
  onRetry,
  retryingIds,
  pendingStarIds,
}) {
  const drawerRef = useRef(null);
  const closeRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const root = drawerRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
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
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [open, onClose]);

  if (!open || !library) return null;

  const {
    stars = [],
    downloads = [],
    config,
    monitor = {},
    storage = null,
  } = library;
  const summary = library.summary || {};
  const lastSummary = monitor.last_summary;
  const interval = Number(config?.check_interval_minutes ?? 15);
  const intervalLabel = interval.toLocaleString(undefined, {
    maximumFractionDigits: 1,
  });
  const activeDownloads =
    (summary.queued_downloads || 0) + (summary.downloading_downloads || 0);
  const lastChecked = monitor.last_run_at
    ? `Last checked ${formatTimestamp(monitor.last_run_at).full}`
    : "Not checked yet";
  const monitorResult = lastSummary
    ? ` · ${lastSummary.new_episodes} new ${
        lastSummary.new_episodes === 1 ? "episode" : "episodes"
      }${lastSummary.errors ? `, ${lastSummary.errors} check error${lastSummary.errors === 1 ? "" : "s"}` : ""}`
    : "";

  return (
    <div className="drawer-layer">
      <div className="drawer-backdrop" aria-hidden="true" onClick={onClose} />
      <aside
        ref={drawerRef}
        className="library-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-title"
      >
        <div className="drawer-head">
          <div>
            <p className="drawer-kicker">Your watchlist</p>
            <h2 id="library-title">Starred &amp; saved.</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="drawer-close"
            aria-label="Close starred library"
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="drawer-body">
          <div className="drawer-toolbar">
            <p>
              New episodes of starred anime download automatically — checked
              every {intervalLabel} min. {lastChecked}
              {monitorResult}.
            </p>
            <button
              type="button"
              className="check-now"
              disabled={checking}
              onClick={onCheckNow}
            >
              <RefreshCw
                className={checking ? "spin-icon" : ""}
                size={15}
                aria-hidden="true"
              />
              {checking ? "Checking…" : "Check now"}
            </button>
          </div>

          <section className="drawer-section" aria-labelledby="starred-heading">
            <div className="drawer-section__head">
              <h3 id="starred-heading">Starred anime</h3>
              <span className="drawer-section__count">{stars.length}</span>
            </div>

            {stars.length === 0 ? (
              <div className="drawer-empty">
                <span className="drawer-empty__icon" aria-hidden="true">
                  <Star size={19} />
                </span>
                <p>
                  <strong>No starred anime yet.</strong>
                  <br />
                  Tap the star on any cover. Its next new episode will be
                  downloaded for you.
                </p>
              </div>
            ) : (
              <ul className="star-list">
                {stars.map((star) => {
                  const pending = pendingStarIds?.has(star.anime_id) ?? false;
                  return (
                    <li className="star-row" key={star.anime_id}>
                      <div className="star-row__cover" aria-hidden="true">
                        <Poster item={star} alt="" loading="lazy" />
                      </div>
                      <div className="star-row__main">
                        <a
                          className="star-row__title"
                          href={star.detail_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {star.title}
                        </a>
                        <p className="star-row__meta">
                          {star.latest_episode > 0 ? (
                            <>
                              <span>
                                {star.latest_label ||
                                  `Episode ${star.latest_episode}`}
                              </span>{" "}
                              · watching for the next episode
                            </>
                          ) : (
                            "Waiting for the first episode"
                          )}
                        </p>
                        {star.last_error && (
                          <p
                            className="star-row__error"
                            title={star.last_error}
                          >
                            Check failed — will retry automatically
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        className="star-row__remove"
                        aria-label={`Remove ${star.title} from starred library`}
                        title="Remove from starred"
                        disabled={pending}
                        onClick={() => onUnstar(star)}
                      >
                        {pending ? (
                          <LoaderCircle
                            className="spin-icon"
                            size={15}
                            aria-hidden="true"
                          />
                        ) : (
                          <X size={15} aria-hidden="true" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="drawer-section" aria-labelledby="downloads-heading">
            <div className="drawer-section__head">
              <h3 id="downloads-heading">Downloads</h3>
              <span className="drawer-section__count">
                {activeDownloads > 0
                  ? `${activeDownloads} active`
                  : downloads.length}
              </span>
            </div>

            {downloads.length === 0 ? (
              <div className="drawer-empty drawer-empty--compact">
                <p>
                  No downloads yet. When a starred anime gets a new episode, it
                  will land here automatically.
                </p>
              </div>
            ) : (
              <ul className="download-list">
                {downloads.map((job) => (
                  <DownloadJob
                    key={job.id}
                    job={job}
                    onRetry={onRetry}
                    retrying={retryingIds?.has(job.id) ?? false}
                  />
                ))}
              </ul>
            )}
          </section>

          {config && (
            <section
              className="drawer-section drawer-settings"
              aria-labelledby="settings-heading"
            >
              <div className="drawer-section__head">
                <h3 id="settings-heading">Download settings</h3>
                <span className="drawer-section__file">config.json</span>
              </div>
              <dl className="settings-list">
                <div>
                  <dt>Save to</dt>
                  <dd title={config.download_dir}>{config.download_dir}</dd>
                </div>
                {storage?.free_bytes != null && (
                  <div>
                    <dt>Free space</dt>
                    <dd
                      title={
                        storage.total_bytes != null
                          ? `${formatBytes(storage.free_bytes)} available of ${formatBytes(storage.total_bytes)}`
                          : undefined
                      }
                    >
                      {formatBytes(storage.free_bytes)} available
                      {storage.total_bytes != null
                        ? ` of ${formatBytes(storage.total_bytes)}`
                        : ""}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Check every</dt>
                  <dd>{intervalLabel} minutes</dd>
                </div>
                <div>
                  <dt>Episode file</dt>
                  <dd>{config.filename_template}.mp4</dd>
                </div>
                <div>
                  <dt>When starring</dt>
                  <dd>
                    {config.download_latest_on_star
                      ? "Download the current episode"
                      : "Wait for the next new episode"}
                  </dd>
                </div>
              </dl>
              <p className="settings-note">
                Edit <code>config.json</code> in the project root and restart
                the backend to apply changes. Relative paths resolve from the
                config file’s folder.
              </p>
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
