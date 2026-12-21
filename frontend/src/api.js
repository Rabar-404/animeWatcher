export class CatalogApiError extends Error {
  constructor(message) {
    super(message);
    this.name = "CatalogApiError";
  }
}

async function requestJson(url, { method = "GET", body, signal } = {}) {
  const headers = { Accept: "application/json" };
  const options = { method, signal, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new CatalogApiError(
      "The catalog service could not be reached. Check that the backend is running.",
    );
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // The friendly error below covers non-JSON failures such as a proxy page.
  }

  if (!response.ok) {
    throw new CatalogApiError(
      payload?.error ||
        `The catalog service returned HTTP ${response.status}.`,
    );
  }
  if (!payload) {
    throw new CatalogApiError(
      "The catalog service returned an unexpected response.",
    );
  }
  return payload;
}

export async function fetchCatalog(signal) {
  const payload = await requestJson("/api/anime", { signal });
  if (!Array.isArray(payload.items) || !payload.meta) {
    throw new CatalogApiError(
      "The catalog service returned an unexpected response.",
    );
  }
  return payload;
}

export async function fetchRecommendations(signal) {
  const payload = await requestJson("/api/recommendations", { signal });
  if (!Array.isArray(payload.items) || !payload.meta) {
    throw new CatalogApiError(
      "The recommendation service returned an unexpected response.",
    );
  }
  return payload;
}

export async function fetchCatalogArchive(signal) {
  const payload = await requestJson("/api/catalog", { signal });
  if (!Array.isArray(payload.items) || !payload.meta) {
    throw new CatalogApiError(
      "The full catalog service returned an unexpected response.",
    );
  }
  return payload;
}

export async function fetchLibrary(signal) {
  const payload = await requestJson("/api/library", { signal });
  if (
    !Array.isArray(payload.stars) ||
    !Array.isArray(payload.downloads) ||
    !payload.config ||
    !payload.summary
  ) {
    throw new CatalogApiError(
      "The library service returned an unexpected response.",
    );
  }
  return payload;
}

export async function fetchDownloadedLibrary(signal) {
  const payload = await requestJson("/api/downloads", { signal });
  if (!Array.isArray(payload.animes) || !payload.summary) {
    throw new CatalogApiError(
      "The downloads service returned an unexpected response.",
    );
  }
  return payload;
}

export async function deleteDownloadedAnime(animeId) {
  const payload = await requestJson(
    `/api/downloads/animes/${encodeURIComponent(animeId)}`,
    { method: "DELETE" },
  );
  if (
    !payload.downloaded ||
    !Array.isArray(payload.downloaded.animes) ||
    !payload.library
  ) {
    throw new CatalogApiError(
      "The downloads service returned an unexpected response.",
    );
  }
  return payload;
}

export async function deleteDownloadedEpisode(jobId) {
  const payload = await requestJson(
    `/api/downloads/episodes/${encodeURIComponent(jobId)}`,
    { method: "DELETE" },
  );
  if (
    !payload.downloaded ||
    !Array.isArray(payload.downloaded.animes) ||
    !payload.library
  ) {
    throw new CatalogApiError(
      "The downloads service returned an unexpected response.",
    );
  }
  return payload;
}

export async function fetchAnimeDetail(animeId, signal) {
  const payload = await requestJson(
    `/api/anime/${encodeURIComponent(animeId)}`,
    { signal },
  );
  if (!payload.anime || !Array.isArray(payload.sources)) {
    throw new CatalogApiError(
      "The anime detail service returned an unexpected response.",
    );
  }
  return payload;
}

export async function searchAnime(query, signal) {
  const payload = await requestJson(
    `/api/search?q=${encodeURIComponent(query)}`,
    { signal },
  );
  if (!Array.isArray(payload.items) || typeof payload.count !== "number") {
    throw new CatalogApiError(
      "The search service returned an unexpected response.",
    );
  }
  return payload;
}

export async function resolveWatch(
  animeId,
  sourceId,
  episode,
  signal,
) {
  const payload = await requestJson(
    `/api/anime/${encodeURIComponent(animeId)}/sources/${encodeURIComponent(
      sourceId,
    )}/episodes/${encodeURIComponent(episode)}/watch`,
    { signal },
  );
  if (!payload.embed_url) {
    throw new CatalogApiError("This episode did not return a playable player.");
  }
  return payload;
}

export async function resolveStream(
  animeId,
  sourceId,
  episode,
  signal,
) {
  const payload = await requestJson(
    `/api/anime/${encodeURIComponent(animeId)}/sources/${encodeURIComponent(
      sourceId,
    )}/episodes/${encodeURIComponent(episode)}/stream`,
    { signal },
  );
  if (!payload.direct_url) {
    throw new CatalogApiError(
      "This video source did not return a playable stream.",
    );
  }
  return payload;
}

export function releaseStreamSession(
  sessionId,
  { keepalive = false, beacon = false } = {},
) {
  if (!sessionId) return;
  const id = encodeURIComponent(sessionId);
  if (
    beacon &&
    typeof navigator !== "undefined" &&
    typeof navigator.sendBeacon === "function"
  ) {
    try {
      navigator.sendBeacon(`/api/stream/cache/${id}/release`);
      return;
    } catch {
      // Fall through to keepalive fetch when beacon delivery is unavailable.
    }
  }
  if (typeof fetch !== "function") return;
  try {
    const request = fetch(`/api/stream/cache/${id}`, {
      method: "DELETE",
      keepalive,
    });
    if (request && typeof request.catch === "function") {
      request.catch(() => {});
    }
  } catch {
    // Releasing an already-closed playback session is best-effort cleanup.
  }
}

export async function queueDownloads(
  animeId,
  episodes,
  sourceId,
  labels,
) {
  return requestJson("/api/downloads", {
    method: "POST",
    body: {
      anime_id: animeId,
      episodes,
      source_id: sourceId,
      labels,
    },
  });
}

export async function starAnime(animeId) {
  return requestJson("/api/stars", {
    method: "POST",
    body: { anime_id: animeId },
  });
}

export async function unstarAnime(animeId) {
  return requestJson(`/api/stars/${encodeURIComponent(animeId)}`, {
    method: "DELETE",
  });
}

export async function retryDownload(jobId) {
  return requestJson(`/api/downloads/${encodeURIComponent(jobId)}/retry`, {
    method: "POST",
  });
}

export async function checkForUpdates() {
  return requestJson("/api/monitor/check", { method: "POST" });
}
