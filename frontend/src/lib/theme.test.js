import { afterEach, describe, expect, it, vi } from "vitest";
import {
  THEME_COLORS,
  THEME_STORAGE_KEY,
  applyTheme,
  getInitialTheme,
  normalizeTheme,
  saveThemePreference,
} from "./theme.js";

afterEach(() => {
  delete document.documentElement.dataset.theme;
  document.documentElement.style.colorScheme = "";
  window.localStorage.clear();
  document.querySelector('meta[name="theme-color"]')?.remove();
});

describe("theme helpers", () => {
  it("normalizes only dark as dark and everything else as light", () => {
    expect(normalizeTheme("dark")).toBe("dark");
    expect(normalizeTheme("light")).toBe("light");
    expect(normalizeTheme("sepia")).toBe("light");
    expect(normalizeTheme(undefined)).toBe("light");
  });

  it("uses a saved preference before the system preference", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    const win = { matchMedia: () => ({ matches: true }) };
    expect(getInitialTheme(document, window.localStorage, win)).toBe("light");

    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const lightSystem = { matchMedia: () => ({ matches: false }) };
    expect(getInitialTheme(document, window.localStorage, lightSystem)).toBe(
      "dark",
    );
  });

  it("prefers an inline-script preset on the document root", () => {
    document.documentElement.dataset.theme = "dark";
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    expect(getInitialTheme()).toBe("dark");
  });

  it("falls back to the system preference when nothing is saved", () => {
    const darkSystem = { matchMedia: () => ({ matches: true }) };
    const lightSystem = { matchMedia: () => ({ matches: false }) };
    expect(getInitialTheme(document, window.localStorage, darkSystem)).toBe(
      "dark",
    );
    expect(getInitialTheme(document, window.localStorage, lightSystem)).toBe(
      "light",
    );
  });

  it("survives blocked storage and missing matchMedia", () => {
    const brokenStorage = {
      getItem() {
        throw new Error("storage disabled");
      },
    };
    expect(
      getInitialTheme(document, brokenStorage, {
        matchMedia: () => ({ matches: true }),
      }),
    ).toBe("dark");
    expect(
      getInitialTheme(document, brokenStorage, {
        matchMedia() {
          throw new Error("not supported");
        },
      }),
    ).toBe("light");
    expect(getInitialTheme(null, null, null)).toBe("light");
  });

  it("applies the theme to the root, color-scheme, and theme-color meta", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);

    expect(applyTheme("dark")).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(meta.getAttribute("content")).toBe(THEME_COLORS.dark);

    expect(applyTheme("light")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(meta.getAttribute("content")).toBe(THEME_COLORS.light);
  });

  it("saves the normalized preference and ignores storage errors", () => {
    saveThemePreference("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    saveThemePreference("sepia");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    const setItem = vi.fn(() => {
      throw new Error("quota exceeded");
    });
    expect(() => saveThemePreference("dark", { setItem })).not.toThrow();
    expect(setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, "dark");
  });
});
