import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import CatalogPage from "./CatalogPage.jsx";

function makeItems(count = 30) {
  return Array.from({ length: count }, (_, index) => ({
    title: `Catalog Item ${index + 1}`,
    detail_url: `http://www.agedm.io/detail/${500000 + index}`,
    episode: index % 2 === 0 ? "第12集(完结)" : `第${index + 1}集`,
    cover_url: `https://img.test/catalog-${index + 1}.jpg`,
    catalog_page: Math.floor(index / 24) + 1,
    catalog_rank: (index % 24) + 1,
    anime_type: index % 3 === 0 ? "剧场版" : "TV",
    original_title: `Original ${index + 1}`,
    alternative_titles: `Alt ${index + 1}`,
    first_aired: index % 2 === 0 ? "2024-01-01" : "2016-04-01",
    status: index % 2 === 0 ? "完结" : "连载",
    original_creator: `Creator ${index + 1}`,
    genres: index % 2 === 0 ? "奇幻 恋爱" : "动作 热血",
    studio: `Studio ${index + 1}`,
    description: `Synopsis ${index + 1}`,
    source_domain: "https://www.agedm.io",
    scraped_at: "2026-12-21T14:25:00+00:00",
  }));
}

function makePayload(count = 30) {
  return {
    items: makeItems(count),
    meta: {
      count,
      page_count: Math.ceil(count / 24),
      years: ["2024", "2016"],
      source_domain: "https://www.agedm.io",
      source_url:
        "https://www.agedm.io/catalog/all-all-all-all-all-time-1",
      scraped_at: "2026-12-21T14:25:00+00:00",
    },
  };
}

function jsonResponse(payload, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => payload };
}

function renderPage(overrides = {}) {
  return render(
    <CatalogPage
      onGoHome={vi.fn()}
      onOpenAnime={vi.fn()}
      starredIds={new Set()}
      pendingStars={new Set()}
      onToggleStar={vi.fn()}
      {...overrides}
    />,
  );
}

afterEach(() => {
  window.history.replaceState({}, "", "/");
  vi.unstubAllGlobals();
});

describe("CatalogPage", () => {
  it("renders 24 titles per page and paginates through the archive", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(makePayload()));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    const { container } = renderPage();

    expect(
      await screen.findByRole("heading", { name: "All anime", level: 2 }),
    ).toBeInTheDocument();
    expect(document.title).toBe("Full catalog — Anime Watcher");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/catalog",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      24,
    );
    expect(container.querySelector(".catalog-results-head")).toHaveTextContent(
      "30 titles in the archive · showing 1–24",
    );
    expect(container.querySelector(".catalog-page-indicator")).toHaveTextContent(
      "Page 1 of 2",
    );

    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      6,
    );
    expect(container.querySelector(".catalog-results-head")).toHaveTextContent(
      "showing 25–30",
    );
    expect(container.querySelector(".catalog-page-indicator")).toHaveTextContent(
      "Page 2 of 2",
    );
    expect(new URLSearchParams(window.location.search).get("page")).toBe("2");
    expect(
      screen.getByRole("button", { name: "Next page" }),
    ).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Page 1" }));
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      24,
    );
    expect(window.location.search).toBe("");
  });

  it("searches, filters by metadata, resets, and keeps state in the URL", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(makePayload())));
    const user = userEvent.setup();
    const { container } = renderPage();
    await screen.findByRole("heading", { name: "All anime", level: 2 });

    const search = screen.getByRole("searchbox", {
      name: "Search the full catalog",
    });
    await user.type(search, "Catalog Item 30");
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      1,
    );
    expect(new URLSearchParams(window.location.search).get("q")).toBe(
      "Catalog Item 30",
    );
    await user.click(screen.getByRole("button", { name: "Clear catalog search" }));
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      24,
    );

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Filter by genre" }),
      "奇幻",
    );
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      15,
    );
    expect(new URLSearchParams(window.location.search).get("genre")).toBe(
      "奇幻",
    );

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Filter by year" }),
      "2024",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Filter by type" }),
      "剧场版",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Filter by status" }),
      "完结",
    );
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      5,
    );
    expect(container.querySelector(".anime-card__meta").firstChild.textContent)
      .toContain("剧场版");

    const params = new URLSearchParams(window.location.search);
    expect(params.get("genre")).toBe("奇幻");
    expect(params.get("year")).toBe("2024");
    expect(params.get("type")).toBe("剧场版");
    expect(params.get("status")).toBe("完结");

    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(window.location.search).toBe("");
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      24,
    );
    expect(container.querySelector(".catalog-results-head")).toHaveTextContent(
      "30 titles in the archive",
    );
  });

  it("shows an empty state when filters match nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(makePayload())));
    const user = userEvent.setup();
    const { container } = renderPage();
    await screen.findByRole("heading", { name: "All anime", level: 2 });

    await user.type(
      screen.getByRole("searchbox", { name: "Search the full catalog" }),
      "no-such-title-anywhere",
    );
    expect(
      screen.getByRole("heading", { name: "No titles match these filters." }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll(".anime-card")).toHaveLength(0);
    await user.click(
      screen.getAllByRole("button", { name: "Reset filters" }).at(-1),
    );
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      24,
    );
  });

  it("restores pagination and search filters from a deep link", async () => {
    window.history.replaceState(
      {},
      "",
      "/catalog?page=2&q=Catalog%20Item",
    );
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(makePayload())));
    const { container } = renderPage();

    await screen.findByRole("heading", { name: "All anime", level: 2 });
    expect(container.querySelector(".catalog-page-indicator")).toHaveTextContent(
      "Page 2 of 2",
    );
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      6,
    );
    expect(
      screen.getByRole("searchbox", { name: "Search the full catalog" }),
    ).toHaveValue("Catalog Item");
  });

  it("explains a missing export and recovers when retried", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return jsonResponse(
            {
              error:
                "No catalog export was found. Run `scrapy crawl catalog` first.",
            },
            { ok: false, status: 503 },
          );
        }
        return jsonResponse(makePayload());
      }),
    );
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No catalog export was found",
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "All anime", level: 2 }),
    ).toBeInTheDocument();
    expect(calls).toBe(2);
  });
});
