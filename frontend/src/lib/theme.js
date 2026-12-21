export const THEME_STORAGE_KEY = "anime-watcher-theme";
export const THEME_COLORS = {
  light: "#f3eee4",
  dark: "#0e1612",
};

export function normalizeTheme(value) {
  return value === "dark" ? "dark" : "light";
}

export function getInitialTheme(
  doc = typeof document === "undefined" ? null : document,
  storage = typeof window === "undefined" ? null : window.localStorage,
  win = typeof window === "undefined" ? null : window,
) {
  const preset = doc?.documentElement?.dataset?.theme;
  if (preset === "dark" || preset === "light") return preset;

  let saved;
  try {
    saved = storage?.getItem(THEME_STORAGE_KEY) ?? null;
  } catch {
    // Treat unavailable storage as "no saved preference".
  }
  if (saved === "dark" || saved === "light") return saved;

  try {
    return win?.matchMedia?.("(prefers-color-scheme: dark)")?.matches
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(theme, doc = typeof document === "undefined" ? null : document) {
  const value = normalizeTheme(theme);
  if (doc) {
    doc.documentElement.dataset.theme = value;
    doc.documentElement.style.colorScheme = value;
    const meta = doc.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLORS[value]);
  }
  return value;
}

export function saveThemePreference(
  theme,
  storage = typeof window === "undefined" ? null : window.localStorage,
) {
  try {
    storage?.setItem(THEME_STORAGE_KEY, normalizeTheme(theme));
  } catch {
    // Private browsing or a full localStorage should not block theming.
  }
}
