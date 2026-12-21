export const WATCH_PROGRESS_STORAGE_KEY = "anime-watcher-watch-progress";

// Opening an episode should not show a "resume" prompt for a few stray seconds.
export const MIN_RESUME_SECONDS = 5;

// Treat the last 2% of an episode as finished so it restarts from the top next
// time instead of dropping the viewer back onto the credits.
export const FINISHED_PROGRESS_RATIO = 0.98;

function defaultStorage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    // Browsers can throw when storage is blocked entirely.
    return null;
  }
}

/**
 * Build the stable storage key for an episode. Progress is shared between
 * sources (and a downloaded copy) of the same anime + episode.
 */
export function episodeProgressKey(animeId, episode) {
  if (animeId === null || animeId === undefined || animeId === "") return "";
  if (episode === null || episode === undefined || episode === "") return "";
  return `${encodeURIComponent(String(animeId))}:${encodeURIComponent(String(episode))}`;
}

function normalizeEntry(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const position = Number(value.position);
  if (!Number.isFinite(position) || position < 0) return null;
  const entry = { position };
  const duration = Number(value.duration);
  if (Number.isFinite(duration) && duration > 0) entry.duration = duration;
  const updatedAt = Number(value.updatedAt);
  if (Number.isFinite(updatedAt)) entry.updatedAt = updatedAt;
  return entry;
}

/** Return the raw saved-position map, ignoring corrupt or unavailable data. */
export function readWatchProgress(storage = defaultStorage()) {
  let raw;
  try {
    raw = storage?.getItem(WATCH_PROGRESS_STORAGE_KEY);
  } catch {
    return {};
  }
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const entries = {};
    for (const [key, value] of Object.entries(parsed)) {
      const entry = normalizeEntry(value);
      if (entry) entries[key] = entry;
    }
    return entries;
  } catch {
    return {};
  }
}

function writeWatchProgress(entries, storage) {
  try {
    if (!storage) return;
    if (Object.keys(entries).length === 0) {
      storage.removeItem(WATCH_PROGRESS_STORAGE_KEY);
    } else {
      storage.setItem(WATCH_PROGRESS_STORAGE_KEY, JSON.stringify(entries));
    }
  } catch {
    // Private browsing or a full localStorage should not block playback.
  }
}

export function getEpisodeProgress(key, storage = defaultStorage()) {
  if (!key) return null;
  return readWatchProgress(storage)[key] || null;
}

export function saveEpisodeProgress(
  key,
  { position, duration },
  storage = defaultStorage(),
) {
  if (!key) return;
  const entry = normalizeEntry({
    position,
    duration,
    updatedAt: Date.now(),
  });
  if (!entry) return;
  const entries = readWatchProgress(storage);
  entries[key] = entry;
  writeWatchProgress(entries, storage);
}

export function clearEpisodeProgress(key, storage = defaultStorage()) {
  if (!key) return;
  const entries = readWatchProgress(storage);
  if (!(key in entries)) return;
  delete entries[key];
  writeWatchProgress(entries, storage);
}

export function isEpisodeFinished(position, duration) {
  if (
    !Number.isFinite(position) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    position < 0
  ) {
    return false;
  }
  return position >= duration || position / duration >= FINISHED_PROGRESS_RATIO;
}

/**
 * Decide where playback should resume. Returns 0 when the saved position is
 * too early to matter, belongs to a finished episode, or the media duration
 * has changed enough that the old position is past the end.
 */
export function getResumePosition(entry, duration) {
  if (!entry || !Number.isFinite(entry.position)) return 0;
  const limit =
    Number.isFinite(duration) && duration > 0 ? duration : entry.duration;
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  const position = Math.min(entry.position, limit);
  if (position < MIN_RESUME_SECONDS) return 0;
  if (isEpisodeFinished(position, limit)) return 0;
  return position;
}
