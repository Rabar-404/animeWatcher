const DAY_LABEL_PATTERN = /^(.*?)\s*[（(]\s*([^()（）]+?)\s*[)）]\s*$/;

export function splitDayLabel(label) {
  const value = String(label ?? "").trim();
  const match = value.match(DAY_LABEL_PATTERN);
  if (!match) return { main: value, weekday: "" };
  return { main: match[1].trim() || value, weekday: match[2].trim() };
}

export function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase();
}

export function filterItems(items, { day = "all", query = "" } = {}) {
  const tokens = normalizeText(query).trim().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (day !== "all" && item.update_day !== day) return false;
    if (tokens.length === 0) return true;

    const haystack = normalizeText(
      [
        item.title,
        item.episode,
        item.update_day,
        getAnimeId(item.detail_url),
      ].join(" "),
    );
    return tokens.every((token) => haystack.includes(token));
  });
}

export function groupByDay(items) {
  const groups = new Map();
  for (const item of items) {
    const label = item.update_day || "Unknown";
    if (!groups.has(label)) {
      groups.set(label, {
        label,
        ...splitDayLabel(label),
        items: [],
      });
    }
    groups.get(label).items.push(item);
  }
  return Array.from(groups.values());
}

export function getAnimeId(detailUrl) {
  const match = String(detailUrl ?? "").match(/\/detail\/(\d+)/i);
  return match ? match[1] : "";
}

export function classifyEpisode(episode) {
  const value = normalizeText(episode).trim();
  if (!value || value === "暂缺") return "pending";
  if (value === "pv") return "pv";
  if (value.includes("完结") || value === "全集") return "complete";
  if (/^第\d+集/.test(value)) return "episode";
  return "other";
}

export function displayEpisode(episode) {
  const value = String(episode ?? "").trim();
  return value.toLocaleLowerCase() === "pv" ? "PV" : value;
}

export function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const amount = bytes / 1024 ** exponent;
  const digits = exponent === 0 || amount >= 10 ? 0 : 1;
  return `${amount.toFixed(digits)} ${units[exponent]}`;
}

export function formatSpeed(bytesPerSecond) {
  const value = Number(bytesPerSecond);
  if (!Number.isFinite(value) || value <= 0) return "0 KB/s";
  return `${formatBytes(value)}/s`;
}

export function formatTimestamp(iso) {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) {
    return { date: "Not available", time: "", zone: "", full: "Not available" };
  }

  const datePart = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
  const timePart = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  const zone =
    new Intl.DateTimeFormat("en-GB", { timeZoneName: "short" })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value || "";

  return {
    date: datePart,
    time: timePart,
    zone,
    full: `${datePart}, ${timePart}${zone ? ` ${zone}` : ""}`,
  };
}

export function stripProtocol(url) {
  return String(url ?? "").replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

export function posterInitials(title) {
  const compact = String(title ?? "")
    .replace(/[\s!?.,:;'"“”‘’()[\]{}<>《》「」『』：，。！？、～~]+/g, "")
    .trim();
  return Array.from(compact).slice(0, 2).join("") || "AN";
}

export function posterHue(title) {
  let hash = 0;
  for (const char of String(title ?? "")) {
    hash = (hash * 31 + char.codePointAt(0)) % 360;
  }
  return hash;
}
