#!/usr/bin/env node
/**
 * Resolve an encrypted AGE player iframe to its direct media URL.
 *
 * The normal Python downloader handles plain HLS player pages itself. A few
 * VIP sources (notably 西瓜) decrypt their video URL inside a bundled
 * browser/WASM player, so this small optional helper lets Chromium execute
 * that player and reports the media request URL. The returned URL can then be
 * downloaded by the normal Python backend.
 */
import { chromium } from "playwright";

const playUrl = process.argv[2];
if (!playUrl || !/^https?:\/\//i.test(playUrl)) {
  console.error("Usage: node resolve-player.mjs <http(s)-play-page-url>");
  process.exit(2);
}

const waitMs = Number(process.env.PLAYWRIGHT_RESOLVER_TIMEOUT_MS || 30000);
let browser;

try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1100, height: 700 },
    locale: "zh-CN",
  });
  const page = await context.newPage();
  let resolved = null;
  let detectedFrameUrl = null;

  page.on("response", (response) => {
    if (resolved) return;
    const contentType = (response.headers()["content-type"] || "").toLowerCase();
    const url = response.url();
    if (!/^https?:\/\//i.test(url)) return;

    const isDirectVideo =
      contentType.startsWith("video/mp4") ||
      contentType.startsWith("video/webm") ||
      contentType.includes("mpegurl") ||
      /\.(m3u8|mp4)(\?|$)/i.test(url);
    const isHlsSegment = /\.ts(\?|$)/i.test(url) || contentType.includes("mp2t");
    if (isDirectVideo && !isHlsSegment) {
      resolved = url;
      try {
        detectedFrameUrl = response.frame().url();
      } catch {
        detectedFrameUrl = playUrl;
      }
    }
  });

  await page.goto(playUrl, {
    waitUntil: "domcontentloaded",
    timeout: Math.min(45000, waitMs + 15000),
  });

  const deadline = Date.now() + waitMs;
  while (!resolved && Date.now() < deadline) {
    for (const frame of page.frames().slice(1)) {
      try {
        const source = await frame
          .locator("video")
          .first()
          .evaluate((video) => video.currentSrc || video.src || "")
          .catch(() => "");
        if (
          /^https?:\/\//i.test(source) &&
          !/\.ts(\?|$)/i.test(source)
        ) {
          resolved = source;
          detectedFrameUrl = frame.url();
          break;
        }
      } catch {
        // Navigation can replace a frame while it is being inspected.
      }
    }
    if (!resolved) await page.waitForTimeout(250);
  }

  if (!resolved) {
    throw new Error("The embedded player did not expose a direct video URL");
  }

  process.stdout.write(
    `${JSON.stringify({
      url: resolved,
      referer: detectedFrameUrl || playUrl,
    })}\n`,
  );
} catch (error) {
  console.error(error?.message || String(error));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
}
