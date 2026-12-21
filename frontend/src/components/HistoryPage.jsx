import { useEffect, useState } from "react";
import {
  ArrowLeft,
  History as HistoryIcon,
  Play,
  Trash2,
} from "lucide-react";
import { formatTimestamp } from "../lib/catalog.js";
import {
  MAX_WATCH_HISTORY_RECORDS,
  WATCH_HISTORY_STORAGE_KEY,
  clearWatchHistory,
  readWatchHistory,
} from "../lib/watchHistory.js";
import { isEpisodeFinished } from "../lib/watchProgress.js";
import Poster from "./Poster.jsx";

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

function formatTime(value) {
  const total = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const paddedSeconds = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${paddedSeconds}`;
  }
  return `${minutes}:${paddedSeconds}`;
}

function historyHref(entry) {
  if (entry.downloadJobId) {
    const params = new URLSearchParams();
    params.set("anime", entry.animeId);
    params.set("episode", entry.downloadJobId);
    return `/downloads?${params.toString()}`;
  }
  const params = new URLSearchParams();
  if (entry.episode != null) params.set("episode", String(entry.episode));
  if (entry.sourceId != null) params.set("source", String(entry.sourceId));
  const query = params.toString();
  return `/anime/${entry.animeId}${query ? `?${query}` : ""}`;
}

export default function HistoryPage({ onGoHome, onNavigate }) {
  const [entries, setEntries] = useState(() => readWatchHistory());

  useEffect(() => {
    document.title = "Watch history — Anime Watcher";
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, []);

  useEffect(() => {
    function syncHistory(event) {
      if (event.key === null || event.key === WATCH_HISTORY_STORAGE_KEY) {
        setEntries(readWatchHistory());
      }
    }
    window.addEventListener("storage", syncHistory);
    return () => window.removeEventListener("storage", syncHistory);
  }, []);

  function goHomeWithEvent(event) {
    if (isPlainLeftClick(event)) {
      event.preventDefault();
      onGoHome?.();
    }
  }

  function openEntry(event, entry) {
    if (isPlainLeftClick(event) && onNavigate) {
      event.preventDefault();
      onNavigate(historyHref(entry));
    }
  }

  function handleClear() {
    clearWatchHistory();
    setEntries([]);
  }

  const lastEntry = entries[0] || null;
  const lastSnapshot =
    lastEntry && lastEntry.watchedAt > 0
      ? formatTimestamp(new Date(lastEntry.watchedAt).toISOString())
      : null;

  return (
    <div className="recommend-page history-page">
      <div className="recommend-inner">
        <nav className="detail-crumbs" aria-label="Breadcrumb">
          <a href="/" onClick={goHomeWithEvent}>
            <ArrowLeft size={15} aria-hidden="true" />
            Weekly index
          </a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Watch history</span>
        </nav>

        <header className="recommend-hero history-hero">
          <p className="hero-eyebrow">
            <span className="hero-eyebrow-dot" aria-hidden="true" />
            <span lang="zh-Hans-CN">观看历史</span>
            <span className="hero-eyebrow-slash" aria-hidden="true">
              /
            </span>
            Watch history
          </p>
          <h1>
            Pick up where{" "}
            <br />
            <em>you left off.</em>
          </h1>

          <dl className="hero-stats recommend-stats">
            <div>
              <dt>Saved records</dt>
              <dd>{entries.length}</dd>
            </div>
            <div>
              <dt>History limit</dt>
              <dd>{MAX_WATCH_HISTORY_RECORDS}</dd>
            </div>
            <div className="hero-stats__snapshot">
              <dt>Last watched</dt>
              <dd aria-label={lastSnapshot ? lastSnapshot.full : "No watches yet"}>
                <span>{lastSnapshot ? lastSnapshot.date : "—"}</span>
                <small>
                  {lastSnapshot
                    ? `${lastSnapshot.time}${lastSnapshot.zone ? ` ${lastSnapshot.zone}` : ""}`
                    : "No watches yet"}
                </small>
              </dd>
            </div>
          </dl>
        </header>

        <section
          className="history-section"
          aria-labelledby="history-list-heading"
        >
          <div className="history-head">
            <div>
              <p className="recommend-kicker">
                <HistoryIcon size={14} aria-hidden="true" />
                Recent activity
              </p>
              <h2 id="history-list-heading">Recently watched</h2>
            </div>
            {entries.length > 0 && (
              <button
                type="button"
                className="history-clear"
                onClick={handleClear}
              >
                <Trash2 size={14} aria-hidden="true" />
                Clear history
              </button>
            )}
          </div>

          {entries.length === 0 ? (
            <div className="empty-state history-empty">
              <div className="empty-icon" aria-hidden="true">
                <HistoryIcon size={26} />
              </div>
              <h3>No watch history yet.</h3>
              <p>
                Play an episode and it will appear here. Only the latest{" "}
                {MAX_WATCH_HISTORY_RECORDS} records are kept on this device.
              </p>
              <a
                className="state-button"
                href="/"
                onClick={goHomeWithEvent}
              >
                Browse weekly anime
              </a>
            </div>
          ) : (
            <ol className="history-list">
              {entries.map((entry) => {
                const href = historyHref(entry);
                const percent =
                  entry.duration > 0
                    ? Math.min(
                        100,
                        Math.round((entry.position / entry.duration) * 100),
                      )
                    : 0;
                const finished =
                  entry.duration > 0 &&
                  isEpisodeFinished(entry.position, entry.duration);
                const watched = formatTimestamp(
                  entry.watchedAt > 0
                    ? new Date(entry.watchedAt).toISOString()
                    : "",
                );
                const sourceLabel = [entry.sourceBadge, entry.sourceName]
                  .filter(Boolean)
                  .join(" · ");
                const episodeText =
                  entry.episodeLabel ||
                  (entry.episode != null
                    ? `Episode ${entry.episode}`
                    : "Episode");
                return (
                  <li className="history-item" key={entry.key}>
                    <a
                      className="history-item__cover"
                      href={href}
                      aria-label={`Continue watching ${entry.animeTitle} — ${episodeText}`}
                      onClick={(event) => openEntry(event, entry)}
                    >
                      <Poster
                        item={{
                          title: entry.animeTitle,
                          cover_url: entry.coverUrl,
                        }}
                        alt={`${entry.animeTitle} cover`}
                        loading="lazy"
                      />
                    </a>

                    <div className="history-item__body">
                      {sourceLabel && (
                        <p className="history-item__kicker">{sourceLabel}</p>
                      )}
                      <h3 className="history-item__title">
                        <a href={href} onClick={(event) => openEntry(event, entry)}>
                          {entry.animeTitle}
                        </a>
                      </h3>
                      <p className="history-item__episode">{episodeText}</p>
                      <div
                        className="history-item__progress"
                        role="progressbar"
                        aria-label={`${entry.animeTitle} watch progress`}
                        aria-valuemin="0"
                        aria-valuemax="100"
                        aria-valuenow={percent}
                      >
                        <span
                          style={{
                            width: `${percent > 0 ? Math.max(percent, 2) : 0}%`,
                          }}
                        />
                      </div>
                      <p className="history-item__meta">
                        <span>
                          {finished
                            ? "Finished"
                            : entry.duration > 0
                              ? `${formatTime(entry.position)} / ${formatTime(entry.duration)} · ${percent}%`
                              : "Progress not saved yet"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Watched {watched.date} · {watched.time}
                        </span>
                      </p>
                    </div>

                    <a
                      className="history-continue"
                      href={href}
                      onClick={(event) => openEntry(event, entry)}
                    >
                      <Play size={14} fill="currentColor" aria-hidden="true" />
                      Continue
                    </a>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
