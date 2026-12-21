import { expect, test } from "@playwright/test";

async function expandResponsiveAnimeIntro(page) {
  await page.locator(".detail-hero").waitFor({ state: "visible" });
  const toggle = page.locator(".detail-mobile-toggle");
  if (await toggle.isVisible()) {
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  }
}

test("loads every scraped anime and filters by day and search", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: /This week,\s*in motion\./i }),
  ).toBeVisible();
  await expect(page.locator(".anime-card")).toHaveCount(147);
  await expect(page.getByRole("status")).toContainText(
    "147 titles across 7 update days",
  );

  const todayTab = page.locator(".day-tab").filter({ hasText: "今天" });
  await todayTab.click();
  await expect(page.locator(".anime-card")).toHaveCount(5);
  await expect(page.locator(".day-title")).toContainText("今天");

  await page.locator(".day-tab").filter({ hasText: "All days" }).click();
  const search = page.getByRole("searchbox");
  await search.fill("PV");
  await expect(page.locator(".anime-card").first()).toBeVisible();
  const pvCount = await page.locator(".anime-card").count();
  expect(pvCount).toBeGreaterThan(0);
  await expect(page.locator(".episode-badge").first()).toHaveText("PV");

  await search.fill("no-such-anime-anywhere");
  await expect(
    page.getByRole("heading", { name: "No titles in this frame." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear all filters" }).click();
  await expect(page.locator(".anime-card")).toHaveCount(147);

  expect(pageErrors).toEqual([]);
});

test("exposes the CSV download and internal detail links", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".anime-card")).toHaveCount(147);

  const firstLink = page.locator(".anime-card__link").first();
  await expect(firstLink).toHaveAttribute("href", "/anime/20260336");
  await expect(firstLink).not.toHaveAttribute("target", "_blank");
  await expect(firstLink).toContainText("No. 20260336");

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: /Download CSV/i }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("weekly_anime.csv");
});

test("opens the anime page, switches sources and episodes, and queues selected downloads", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".anime-card")).toHaveCount(147);
  await page.locator(".anime-card__link").first().click();
  await expect(page).toHaveURL(/\/anime\/20260336$/);
  await expandResponsiveAnimeIntro(page);
  await expect(
    page.getByRole("heading", { name: "龙珠超 比鲁斯", level: 1 }),
  ).toBeVisible();
  await expect(page.locator(".detail-description")).toContainText(
    "魔人布欧的壮烈战斗",
  );
  await expect(page.getByText("Original creator")).toBeVisible();
  await expect(page.getByText("鸟山明")).toBeVisible();

  const player = page.locator(".watch-player .site-player video");
  await expect(player).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator(".watch-player iframe")).toHaveCount(0);
  await expect(player).toHaveAttribute("title", /via 西瓜/, {
    timeout: 60_000,
  });
  await expect(page.locator(".source-option.is-selected")).toContainText("西瓜");

  await page
    .locator(".source-option")
    .filter({ hasText: "红牛" })
    .click();
  await expect(player).toHaveAttribute("title", /via 红牛/, {
    timeout: 30_000,
  });
  await expect(page.locator(".source-option.is-selected")).toContainText("红牛");
  const episodeButtons = page.locator(".episode-tile .episode-watch");
  const firstEpisodeButton = episodeButtons.first();
  const firstEpisodeLabel = (await firstEpisodeButton.innerText()).trim();
  const secondEpisodeLabel = (await episodeButtons.nth(1).innerText()).trim();
  await firstEpisodeButton.click();
  await expect(player).toHaveAttribute(
    "title",
    new RegExp(`${firstEpisodeLabel} via 红牛`),
    {
    timeout: 30_000,
    },
  );
  await expect(page.locator(".episode-tile.is-watching")).toContainText(
    firstEpisodeLabel,
  );

  await page
    .getByRole("checkbox", { name: `Select ${firstEpisodeLabel} for download` })
    .check();
  await page
    .getByRole("checkbox", { name: `Select ${secondEpisodeLabel} for download` })
    .check();
  await expect(page.locator(".download-tray__summary")).toHaveText(
    "2 episodes selected from 红牛",
  );

  let postedBody = null;
  await page.route("**/api/downloads", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    postedBody = route.request().postDataJSON();
    const libraryResponse = await page.request.get("/api/library");
    const library = await libraryResponse.json();
    const now = new Date().toISOString();
    const jobs = postedBody.episodes.map((number) => ({
      id: `e2e-${number}`,
      anime_id: postedBody.anime_id,
      anime_name: "龙珠超 比鲁斯",
      episode: number,
      episode_label: postedBody.labels[String(number)],
      status: "queued",
      progress: 0,
      bytes_downloaded: 0,
      bytes_total: null,
      file_path: null,
      file_name: null,
      source: null,
      source_id: null,
      source_url: null,
      requested_source_id: postedBody.source_id,
      error: null,
      created_at: now,
      started_at: null,
      completed_at: null,
    }));
    library.downloads = [...jobs, ...library.downloads];
    library.summary.queued_downloads += jobs.length;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ queued: jobs, existing: [], library }),
    });
  });

  await page.getByRole("button", { name: "Download selected" }).click();
  await expect(page.locator(".download-notice")).toContainText(
    "Queued 2 episodes from 红牛.",
  );
  expect(postedBody).toEqual({
    anime_id: "20260336",
    episodes: [1, 2],
    source_id: 5,
    labels: { 1: firstEpisodeLabel, 2: secondEpisodeLabel },
  });
  await expect(
    page.getByRole("checkbox", { name: `Select ${firstEpisodeLabel} for download` }),
  ).not.toBeChecked();
  await page.unroute("**/api/downloads");

  await page.locator(".detail-crumbs a").click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: /This week,\s*in motion\./i }),
  ).toBeVisible();
});

test("keyboard shortcut focuses the catalog search", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".anime-card")).toHaveCount(147);

  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox")).toBeFocused();
});

test("searches every anime across all result pages and opens a non-weekly match", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await expect(page.locator(".anime-card")).toHaveCount(147);

  await page.getByRole("button", { name: "Search all anime" }).click();
  await expect(page).toHaveURL(/\/search$/);
  const searchInput = page.getByRole("searchbox", {
    name: "Search all anime",
  });
  await expect(searchInput).toBeFocused();
  await searchInput.fill("异世界");
  await searchInput.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=/);

  await expect(page.locator("#search-results-title")).toContainText(
    /matches for\s+“异世界”/,
    { timeout: 60_000 },
  );
  const matchCount = Number(
    await page.locator("#search-results-title strong").innerText(),
  );
  expect(matchCount).toBeGreaterThan(24);
  await expect(page.locator(".search-card")).toHaveCount(matchCount);
  await expect(page.locator(".search-card--skeleton")).toHaveCount(0);
  await expect(page.locator(".search-results__meta")).toContainText(
    `All ${matchCount} matching titles`,
  );
  await expect(page.locator(".search-results__meta")).toContainText(
    /gathered from \d+ of \d+ result pages/,
  );

  const nonWeeklyCard = page
    .locator(".search-card:not(:has(.weekly-mark))")
    .first();
  const title = (await nonWeeklyCard.locator("h3").innerText()).trim();
  await nonWeeklyCard.locator(".search-card__open").click();
  await expect(page).toHaveURL(/\/anime\/\d+$/);
  await expandResponsiveAnimeIntro(page);
  await expect(
    page.getByRole("heading", { name: title, level: 1 }),
  ).toBeVisible();
  await expect(page.locator(".detail-description")).not.toBeEmpty();
  await expect(page.locator(".source-option").first()).toBeVisible();
  await expect(page.locator(".watch-player .site-player video")).toHaveCount(
    1,
    { timeout: 30_000 },
  );
  await expect(page.locator(".watch-player iframe")).toHaveCount(0);

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);

  await page.locator(".detail-crumbs a").click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: /This week,\s*in motion\./i }),
  ).toBeVisible();
});

test("stars an anime, checks the starred library, and removes the star", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".anime-card")).toHaveCount(147);

  const card = page.locator(".anime-card").first();
  const starToggle = card.locator(".star-toggle");
  const libraryButton = page.locator(".header-library");
  const initialLabel = await libraryButton.getAttribute("aria-label");
  const initialStarCount = Number(initialLabel.match(/\((\d+) starred\)/)?.[1] || 0);
  let starred = false;

  try {
    await expect(starToggle).toHaveAttribute("aria-pressed", "false");
    const starResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/stars") &&
        response.request().method() === "POST",
    );
    await starToggle.click();
    const response = await starResponse;
    expect(response.status()).toBe(201);
    starred = true;
    await expect(starToggle).toHaveAttribute("aria-pressed", "true");
    await expect(libraryButton).toHaveAttribute(
      "aria-label",
      `Open starred library (${initialStarCount + 1} starred)`,
    );
    await expect(page.locator(".toast")).toContainText(
      "New episodes will be downloaded automatically",
    );

    await libraryButton.click();
    const dialog = page.getByRole("dialog", { name: "Starred & saved." });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".star-row")).toHaveCount(initialStarCount + 1);
    await expect(
      dialog.locator(".star-row").filter({ hasText: "龙珠超 比鲁斯" }),
    ).toHaveCount(1);
    await expect(dialog).toContainText("/downloads");
    await expect(dialog).toContainText("{anime_name}-Episode-{episode}.mp4");
    await expect(dialog).toContainText("Wait for the next new episode");
    await expect(dialog.getByRole("progressbar")).toHaveCount(0);

    const checkResponse = page.waitForResponse(
      (candidate) =>
        candidate.url().endsWith("/api/monitor/check") &&
        candidate.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Check now" }).click();
    expect((await checkResponse).status()).toBe(200);
    await expect(dialog.getByRole("button", { name: "Check now" })).toBeEnabled();
    await expect(page.locator(".toast")).toContainText("Check complete");

    await dialog
      .getByRole("button", { name: "Close starred library" })
      .click();
    await expect(dialog).toBeHidden();

    const deleteResponse = page.waitForResponse(
      (candidate) =>
        candidate.url().endsWith("/api/stars/20260336") &&
        candidate.request().method() === "DELETE",
    );
    await starToggle.click();
    expect((await deleteResponse).status()).toBe(200);
    starred = false;
    await expect(starToggle).toHaveAttribute("aria-pressed", "false");
    await expect(libraryButton).toHaveAttribute(
      "aria-label",
      `Open starred library (${initialStarCount} starred)`,
    );
  } finally {
    if (starred) {
      await page.evaluate(async () => {
        await fetch("/api/stars/20260336", { method: "DELETE" });
      });
    }
  }
});

test("switches to the dark theme, keeps it across navigation and reload, and switches back", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".anime-card")).toHaveCount(147);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(
    page.getByRole("button", { name: "Switch to light theme" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("anime-watcher-theme")),
  ).toBe("dark");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(14, 22, 18)",
  );

  await page.getByRole("button", { name: "Search all anime" }).click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(
    page.getByRole("button", { name: "Switch to light theme" }),
  ).toBeVisible();

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(14, 22, 18)",
  );
  await expect(
    page.getByRole("button", { name: "Switch to light theme" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("anime-watcher-theme")),
  ).toBe("dark");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);

  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(243, 238, 228)",
  );
  await expect(
    page.getByRole("button", { name: "Switch to dark theme" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("anime-watcher-theme")),
  ).toBe("light");
});
