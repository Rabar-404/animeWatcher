export const WATCH_HISTORY_STORAGE_KEY = "anime-watcher-watch-history";
export const MAX_WATCH_HISTORY_RECORDS = 100;

function defaultStorage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function toOptionalNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeEntry(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const key = String(value.key ?? "").trim();
  const animeId = String(value.animeId ?? "").trim();
  const animeTitle = String(value.animeTitle ?? "").trim();
  if (!key || !animeId || !animeTitle) return null;

  const position = Math.max(0, toOptionalNumber(value.position) ?? 0);
  const duration = Math.max(0, toOptionalNumber(value.duration) ?? 0);
  return {
    key,
    animeId,
    animeTitle,
    episode: toOptionalNumber(value.episode),
    episodeLabel: String(value.episodeLabel ?? "").trim(),
    coverUrl: String(value.coverUrl ?? "").trim(),
    sourceId: toOptionalNumber(value.sourceId),
    sourceName: String(value.sourceName ?? "").trim(),
    sourceBadge: String(value.sourceBadge ?? "").trim(),
    downloadJobId: String(value.downloadJobId ?? "").trim(),
    watchedAt: toOptionalNumber(value.watchedAt) ?? 0,
    position,
    duration,
  };
}

/** Read the newest-first history list, tolerating corrupt or blocked storage. */
export function readWatchHistory(storage = defaultStorage()) {
  let raw;
  try {
    raw = storage?.getItem(WATCH_HISTORY_STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeEntry)
      .filter(Boolean)
      .slice(0, MAX_WATCH_HISTORY_RECORDS);
  } catch {
    return [];
  }
}

function writeWatchHistory(entries, storage) {
  try {
    if (!storage) return;
    if (entries.length === 0) {
      storage.removeItem(WATCH_HISTORY_STORAGE_KEY);
    } else {
      storage.setItem(
        WATCH_HISTORY_STORAGE_KEY,
        JSON.stringify(entries.slice(0, MAX_WATCH_HISTORY_RECORDS)),
      );
    }
  } catch {
    // Private browsing or a full localStorage should not block playback.
  }
}

/** Insert or move an episode to the front, keeping only the newest 100 records. */
export function recordWatchEntry(entry, storage = defaultStorage()) {
  const entries = readWatchHistory(storage);
  const key = String(entry?.key ?? "").trim();
  const previous = entries.find((item) => item.key === key);
  const normalized = normalizeEntry({
    ...previous,
    ...entry,
    watchedAt: entry?.watchedAt ?? Date.now(),
  });
  if (!normalized) return entries;
  const next = [
    normalized,
    ...entries.filter((item) => item.key !== normalized.key),
  ].slice(0, MAX_WATCH_HISTORY_RECORDS);
  writeWatchHistory(next, storage);
  return next;
}

/** Update progress for an existing watch-history record. */
export function updateWatchHistoryProgress(
  key,
  { position, duration } = {},
  storage = defaultStorage(),
) {
  const entries = readWatchHistory(storage);
  const index = entries.findIndex((item) => item.key === key);
  if (index === -1) return entries;
  const current = entries[index];
  const nextPosition = Math.max(0, toOptionalNumber(position) ?? current.position);
  const nextDuration =
    toOptionalNumber(duration) > 0
      ? toOptionalNumber(duration)
      : current.duration;
  const updated = {
    ...current,
    position: nextPosition,
    duration: nextDuration,
    watchedAt: Date.now(),
  };
  const next = [
    updated,
    ...entries.filter((_, entryIndex) => entryIndex !== index),
  ].slice(0, MAX_WATCH_HISTORY_RECORDS);
  writeWatchHistory(next, storage);
  return next;
}

export function clearWatchHistory(storage = defaultStorage()) {
  try {
    storage?.removeItem(WATCH_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore blocked storage.
  }
}
