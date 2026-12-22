# animeWatcher

A complete local anime tracker:

- a **Scrapy** suite that discovers AGE's published `最新域名：` and exports
  the **一周更新** tab, the **每日推荐** picks at
  `https://www.agedm.io/recommend`, and every page of the full catalog at
  `https://www.agedm.io/catalog/all-all-all-all-all-time-1`;
- a **React + Vite** catalog where you can filter the weekly drop, browse the
  daily recommendations and full catalog archive, search the site's complete
  anime archive, open detail pages, watch sources/episodes, star anime, queue
  downloads, and switch between light and dark themes;
- a Python web backend that monitors starred anime, detects new episodes, and
  automatically downloads them into a configurable folder, and refreshes all
  scraped snapshots at the top of every hour.

```text
GitHub redirect page ──> Scrapy spider ──> backend/data/weekly_anime.{json,csv}
                                                     │
Star button ──> library state ──> episode monitor ───┼──> download worker
                     │                  │            │         │
                     ▼                  └─ detail pages         ▼
              React library drawer         backend/downloads/<anime>/<episode>.mp4
```

The repository is split into two deployable parts:

- **`frontend/`** — React + Vite source, unit tests, Playwright checks, built
  assets in `frontend/dist/`, and the optional browser resolver script.
- **`backend/`** — Python API, monitor/download library, Scrapy scraper,
  backend tests, `config.json`, `requirements.txt`, and runtime data
  (`data/`, `downloads/`, `cache/`).

## Quick start

From a fresh checkout:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.txt

# 1. Scrape (re-run whenever you want a fresh catalog)
SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
  python -m scrapy crawl weekly_updates
SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
  python -m scrapy crawl recommendations
SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
  python -m scrapy crawl catalog

# 2. Install/build the React frontend (Node 22+)
npm --prefix frontend ci
npm --prefix frontend run build

# 3. Recommended: enable the default VIP 西瓜 browser resolver
(cd frontend && npx playwright install --with-deps chromium)

# 4. Serve the API + frontend on one port
python -m backend.server --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000/**. Use the header **Search** button to search
every anime on the source site, open **Recommendations** for the scraped
每日推荐 shelf at `/recommendations`, open **Catalog** for the complete
paginated archive at `/catalog`, or open any anime directly at `/anime/<id>`.

The default VIP 西瓜 source uses an encrypted browser player. Install Chromium
once so its resolver works; without it plain sources are still selectable but
VIP playback reports a clear error:

```bash
(cd frontend && npx playwright install chromium)
```

In this workspace the Python environment is already prepared, so the short
version is:

```bash
SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
  .venv/bin/python -m scrapy crawl weekly_updates
SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
  .venv/bin/python -m scrapy crawl recommendations
SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
  .venv/bin/python -m scrapy crawl catalog
npm --prefix frontend run build
.venv/bin/python -m backend.server --host 127.0.0.1 --port 8000
```

### Frontend development mode

Run the backend on port `8000`, then start Vite in a second terminal:

```bash
.venv/bin/python -m backend.server --port 8000
npm --prefix frontend run dev
```

Open **http://127.0.0.1:5173/**. Vite proxies `/api/*` to the Python service;
set `VITE_API_PROXY_TARGET` if the backend runs elsewhere.

## Deployment

The production build is one Python process serving both `/api/*` and the
built React SPA from `frontend/dist/`. Keep the backend on
`127.0.0.1:8000` behind a reverse proxy and expose only nginx’s 80/443 ports.
No environment variables are required in production: settings live in
`backend/config.json`, and relative paths there resolve from `backend/`.

### Native deployment (systemd + nginx)

Prerequisites: Python 3.11+, Node.js 22+, nginx, systemd, and a writable
deployment directory. The example below uses `/opt/anime-watcher` and the
service user `animewatcher`; change both consistently in the service file.

1. **Install dependencies and build the frontend**

   ```bash
   cd /opt/anime-watcher
   python3 -m venv .venv
   .venv/bin/python -m pip install -r backend/requirements.txt
   npm --prefix frontend ci
   npm --prefix frontend run build

   # VIP 西瓜 is the default source; install its Chromium resolver.
   # --with-deps needs root/apt once to install browser system libraries.
   (cd frontend && npx playwright install --with-deps chromium)
   ```

   `npm ci` installs the frontend’s `playwright` dev dependency, which the
   backend invokes as `frontend/scripts/resolve-player.mjs`. Do not use
   `npm ci --omit=dev` on the server if VIP playback is wanted.

2. **Configure data locations and permissions**

   Edit `backend/config.json`. With the default relative paths,
   `download_dir`, `state_file`, and `cache_dir` point at
   `backend/downloads/`, `backend/data/user_state.json`, and `backend/cache/`.
   Give the service user write access:

   ```bash
   mkdir -p backend/data backend/downloads backend/cache
   sudo chown -R animewatcher:animewatcher backend/data backend/downloads backend/cache
   ```

   Existing states copied from another path keep working when the file name
   and anime folder still match; the backend falls back to the canonical
   `download_dir/<anime>/<file>` location for legacy absolute `file_path`s.

3. **Fetch the catalog**

   From the repository root:

   ```bash
   SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
     .venv/bin/python -m scrapy crawl weekly_updates
   ```

   This writes `backend/data/weekly_anime.json` and `.csv`.

   Refresh the recommendation shelf with the separate spider:

   ```bash
   SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
     .venv/bin/python -m scrapy crawl recommendations
   ```

   It writes `backend/data/recommend_anime.json` and `.csv`.

   The full archive has its own, slower crawl because it follows every
   catalog page:

   ```bash
   SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
     .venv/bin/python -m scrapy crawl catalog
   ```

   It writes `backend/data/catalog_anime.json` and `.csv`.

   **Automatic hourly snapshots:** while the server is running, a background
   scheduler starts `weekly_updates`, `recommendations`, and `catalog` in that
   order at the top of every local hour (`HH:00`). The web server reads the
   JSON exports on each request, so all three pages update without a restart.
   Scheduler and Spider output is appended to
   `backend/data/snapshot_refresh.log`; `GET /api/health` reports the
   `snapshot_refresh` status, including `next_refresh_at`,
   `last_refresh_finished_at`, and per-spider results. The manual commands
   above remain useful for the first crawl or an on-demand refresh. Start the
   server with `--no-hourly-snapshots` to disable the scheduler (for example
   in development or when using external cron jobs).

4. **Install the systemd service**

   ```bash
   sudo cp deploy/anime-watcher.service /etc/systemd/system/anime-watcher.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now anime-watcher
   curl http://127.0.0.1:8000/api/health
   ```

   The unit runs
   `.venv/bin/python -m backend.server --host 127.0.0.1 --port 8000` from
   `/opt/anime-watcher`, which enables the built-in hourly snapshot scheduler.
   Check server logs with
   `sudo journalctl -u anime-watcher -f`. For a direct (non-proxy) launch use:

   ```bash
   .venv/bin/python -m backend.server --host 0.0.0.0 --port 8000
   ```

5. **Put nginx in front**

   Copy `deploy/nginx.conf` to `/etc/nginx/sites-available/anime-watcher.conf`,
   replace `server_name anime.example.com`, enable the site, then run
   `sudo nginx -t && sudo systemctl reload nginx`. Add TLS with certbot or
   your preferred certificate manager. The template disables response
   buffering for `/api/stream/` so progressive playback, range requests, and
   temporary-cache streaming pass through correctly.

6. **Back up these paths before upgrades**

   ```text
   backend/data/user_state.json     watchlist, download jobs, monitor state
   backend/data/weekly_anime.json   latest catalog export (with .csv)
   backend/data/recommend_anime.json  latest daily recommendations (with .csv)
   backend/data/catalog_anime.json  full catalog archive (with .csv)
   backend/data/snapshot_refresh.log  hourly crawl history
   backend/downloads/               completed media files
   backend/config.json              download/monitor settings
   ```

   Run the full upgrade as steps 1, 3 (optional refresh), and
   `sudo systemctl restart anime-watcher`. `backend/cache/` is temporary and
   safe to clear; `frontend/dist/` is regenerated by the build.

### Docker Compose

The repository also ships a multi-stage `Dockerfile` and
`docker-compose.yml`. The image builds the frontend with Node 22, installs the
Python backend into a virtual environment, and installs Playwright Chromium
with its Linux dependencies so the default VIP source works.

```bash
# From the repository root (persistent host folders must exist)
mkdir -p backend/data backend/downloads backend/cache
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:8000/api/health
docker compose logs -f anime-watcher
```

Compose bind-mounts `backend/data`, `backend/downloads`, `backend/cache`, and
`backend/config.json` (read-only), so rebuilding the image does not touch the
catalog, stars, or downloaded media. The first build downloads the browser and
Python packages. Refresh the catalog inside the running container with:

```bash
docker compose exec anime-watcher python -m scrapy crawl weekly_updates
```

Upgrade with `docker compose up -d --build`; stop with `docker compose down`.
Put the published port behind nginx/TLS (or change the `ports:` mapping to
bind `127.0.0.1:8000:8000`). The Dockerfile sets
`SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings` and exposes
`/api/health` as its container health check.

## Scraper

Python 3.11+ and Scrapy 2.20+ are required.

1. Requests `https://github.com/agefanscom/website`.
2. In the rendered README, finds the link immediately after **`最新域名：`**,
   validates it as an HTTP(S) URL, and keeps only its origin. The GitHub
   tracking query (`?ref=github`) is removed.
3. Loads that origin and finds the navigation link labelled **`一周更新`**,
   following the `href` the site provides.
4. Scrapes every `.video_item` card inside every `.recent_update` day group on
   that tab. The tab delivers all seven days on one page, so all cards are
   collected in one response.

The spider never schedules links discovered inside update cards and therefore
does not crawl the rest of the site. It respects `robots.txt`, disables
cookies, and uses AutoThrottle plus a short download delay.

Each crawl replaces both exports:

- `backend/data/weekly_anime.json` — pretty-printed UTF-8 JSON array
- `backend/data/weekly_anime.csv` — UTF-8 CSV with one row per anime

### Output fields

| Field | Example | Meaning |
| --- | --- | --- |
| `title` | `龙珠超 比鲁斯` | Anime title shown on the card |
| `detail_url` | `http://www.agedm.io/detail/20260336` | Absolute link on the card; the site currently writes these as HTTP URLs |
| `episode` | `第11集` | Episode/release badge, which may be `PV`, `暂缺`, `完结`, etc. |
| `cover_url` | `https://gimg1.baidu.com/...` | Real cover URL (`data-original` preferred over the lazy-load placeholder `src`) |
| `update_day` | `今天 (月曜日)` | Day-group heading exactly as displayed |
| `source_domain` | `https://www.agedm.io` | Origin extracted from GitHub's `最新域名：` line for this run |
| `scraped_at` | `2026-12-20T17:53:42+00:00` | UTC ISO 8601 timestamp for the update-page parse |

### Daily recommendations spider

The `recommendations` spider crawls `https://www.agedm.io/recommend` and
follows every **下一页** pagination link until the last page. Each page
contributes its `.video_item` cards in source order, and cards are
de-duplicated by detail URL. On the verification crawl this produced 120
unique picks across 5 pages (24 cards per page).

```bash
SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
  .venv/bin/python -m scrapy crawl recommendations
```

The spider has its own feeds, so it never overwrites the weekly exports:

- `backend/data/recommend_anime.json` — pretty-printed UTF-8 JSON array
- `backend/data/recommend_anime.csv` — UTF-8 CSV with one row per pick

Recommendation records use the same `title`, `detail_url`, `episode`,
`cover_url`, `source_domain`, and `scraped_at` fields as the weekly export,
plus `recommend_page` (the 1-based source page number). Pass
`-a start_url=<url>` to crawl a mirror or a replacement domain.

### Automatic hourly snapshots

`backend/snapshot_scheduler.py` powers the built-in hourly refresh. It waits
for the next local `HH:00` boundary (including at `HH:00:00` it schedules the
following hour, never a duplicate run), then runs the three Scrapy spiders
sequentially in subprocesses. A failure in one spider is logged and does not
stop the other two, and the thread keeps running for the next hour. The
scheduler only reports a spider as succeeded when it produced a fresh,
non-empty JSON export. Empty crawls (`FEED_STORE_EMPTY = False`) leave the
last good JSON/CSV snapshots untouched, so a temporary upstream page change
never blanks the weekly list or the footer source link.
The
scheduler is started by `backend.server` by default and stopped cleanly when
the server closes; `--no-hourly-snapshots` opts out.

### Full catalog spider

The `catalog` spider starts at
`https://www.agedm.io/catalog/all-all-all-all-all-time-1`, reads the total
page count from the pagination summary, and requests every remaining page
(`...-2` through `...-241` on the verification crawl). Requests are polite and
throttled; each page yields its rich `.cata_video_item` cards with:

- `title`, `detail_url`, `episode`, `cover_url`;
- `catalog_page` and `catalog_rank` so source order can be restored even when
  pages finish out of order;
- metadata parsed from the `video_detail_info` rows: `anime_type`,
  `original_title`, `alternative_titles`, `first_aired`, `status`,
  `original_creator`, `genres`, `studio`, and `description`;
- `source_domain` and `scraped_at`.

```bash
SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
  .venv/bin/python -m scrapy crawl catalog
```

The spider has its own feeds:

- `backend/data/catalog_anime.json` — full catalog JSON array
- `backend/data/catalog_anime.csv` — matching CSV export

A full crawl takes a few minutes. It logs the completed page count and any
failed pages in its closing summary; pass `-a start_url=<url>` to crawl a
mirror.

## Starring and automatic downloads

Every anime card has a star button. Open the **Starred** button in the header
to see your watchlist, download progress/history, retry failures, run a manual
check, and confirm the active download settings.

### How the automation works

1. **Star:** `POST /api/stars` records the anime in `backend/data/user_state.json`
   (the location is configurable). The backend inspects the detail page and
   records its current latest episode as the baseline, so old episodes are
   not suddenly queued.
2. **Monitor:** a background thread wakes every `check_interval_minutes` and
   inspects each starred anime's detail page. If the latest episode number is
   higher than the recorded high-water mark, every missing new episode is
   queued for download. A manual **Check now** runs the same logic immediately.
3. **Download worker:** the worker resolves the episode's play page through
   the configured source order, downloads the media atomically, remuxes HLS
   into MP4 when needed, and writes the final file into the anime folder.
4. **UI:** the frontend polls the library while you have stars or active
   downloads, so progress, completion, and failures appear without a reload.
   Failed jobs can be retried from the drawer.

Details that make the automation predictable:

- If the detail-page request fails while starring, the star is still saved
  with `baseline_ready: false`. The first later successful check repairs the
  baseline without downloading episodes that already existed.
- Episode labels are parsed from the detail page playlists, not just the
  listing card. Formats such as `第12集`, `第12集完结`, `12集完结`, and
  combined `第01-02集` releases are handled. Preview entries (`PV`) do not
  count as episodes.
- Multiple episodes that arrive between checks are all queued in order.
- Download jobs are de-duplicated by anime + episode. Completed jobs are
  never queued again; a download interrupted by a backend restart is reset to
  queued and resumed on startup.
- Unstarring stops future checks for that anime; completed files and the
  download history remain.

### Source selection and media formats

The detail page exposes several playback sources. `preferred_source_order`
defaults to `[1, 4, 5, 2, 3, 6]` (西瓜/VIP first, then 无尽, 红牛, 非凡, 暴风,
计算云). The first preferred source with episodes is the detail page’s
`default_source_id`; if VIP is present it is now selected by default.
For a failed source the worker automatically tries the next source that
offers the episode.

- Plain sources expose a direct HLS playlist (`Vurl = 'https://…m3u8'`).
  AES-128 encrypted segments are decrypted with `cryptography`, downloaded in
  order with bounded concurrency, and remuxed to MP4 by ffmpeg.
- Direct MP4 sources are streamed to a temporary file and moved into place
  after a complete, size-checked download.
- Source 1 (西瓜/VIP) encrypts its URL inside a browser/WASM player. The
  backend optionally launches the helper at
  `frontend/scripts/resolve-player.mjs` with Playwright Chromium, reads the
  resolved media URL, then lets the normal Python downloader fetch it or hands
  it to the site's custom **SitePlayer**. If Playwright is not
  installed, earlier plain sources still work and the VIP attempt reports a
  clear error. On Linux/WSL where system browser libraries are missing, the
  backend automatically prepends the project-local `backend/.playwright-libs/`
  folder to `LD_LIBRARY_PATH` for the resolver subprocess (bundled libraries include
  `libnspr4`, `libnss3`, and `libasound2`).
- ffmpeg comes from the system `PATH` when available, otherwise from the
  bundled `imageio-ffmpeg` wheel. `ffmpeg_path` overrides both.

### Download layout and naming

For each episode the default destination is:

```text
<download_dir>/
  <anime name>/
    <anime name>-Episode-<number>.mp4
```

For example:

```text
downloads/
  战车椅子/
    战车椅子-Episode-12.mp4
    战车椅子-Episode-13.mp4
```

The anime folder is created only when that anime has no previous download,
then reused for later episodes. Temporary download files live in a hidden
folder beside the destination and are cleaned up automatically. Characters
that are illegal in file names (`/`, `:`, `?`, etc.) are replaced with `_`;
path traversal, Windows reserved names, and overlong names are handled.
`filename_template` can change the episode file name, but must contain
`{anime_name}` and `{episode}` and may not contain path separators. `.mp4` is
appended when missing.

## Configuration

Edit `backend/config.json`. Relative paths resolve from the directory
containing the config file (so `./downloads` means `backend/downloads/`).
Restart the backend after changing it.

```json
{
  "download_dir": "./downloads",
  "cache_dir": "./cache",
  "state_file": "./data/user_state.json",
  "check_interval_minutes": 15,
  "download_latest_on_star": false,
  "preferred_source_order": [1, 4, 5, 2, 3, 6],
  "request_timeout_seconds": 30,
  "hls_download_concurrency": 4,
  "filename_template": "{anime_name}-Episode-{episode}",
  "ffmpeg_path": "",
  "user_agent": "animeWatcher/1.1 (Scrapy + React anime tracker)"
}
```

| Setting | Meaning |
| --- | --- |
| `download_dir` | Root folder for downloaded anime. Relative paths resolve from the config file; `~` is expanded |
| `cache_dir` | Temporary online-playback cache root (default `./cache`; cleared at startup and per-session on playback changes) |
| `state_file` | Persistent stars, downloads, and monitor summary |
| `check_interval_minutes` | How often the background monitor checks starred anime (positive number; fractional values allowed) |
| `download_latest_on_star` | `false` (default) records the current latest episode as baseline and waits for the next one. `true` also queues the current latest episode immediately when starring |
| `preferred_source_order` | Ordered list of source IDs to try. Unknown source IDs on a page are appended automatically |
| `request_timeout_seconds` | Connect/read timeout for source pages, playlists, and segments |
| `hls_download_concurrency` | Parallel segment downloads per HLS job (integer 1–16) |
| `filename_template` | Must contain `{anime_name}` and `{episode}` exactly once; no path separators. `.mp4` is appended if needed |
| `ffmpeg_path` | Optional explicit ffmpeg binary; empty uses `PATH` then the pip-bundled binary |
| `user_agent` | User-Agent sent to the source site, player embeds, and media hosts |

Unknown keys and invalid values stop startup with a clear configuration
error instead of being silently ignored. Use `--config /path/to/config.json`
with `python -m backend.server` to load a different file; its relative paths
resolve from that file’s directory.

The state file is deliberately separate from the Scrapy exports, so a fresh
crawl never erases your starred anime. It is written atomically.

## All-anime search

The header **Search** button (a magnifier icon on tablet/mobile) opens
`/search`, a dedicated site-wide search page. It is not limited to the 147
titles in the weekly tab: it searches the source's complete anime archive
through the official mobile JSON API (`https://api.agedm.io/v2/search`) and
gathers **every result page**, not just the first 24 matches.

- Search by title, original/alternate name, genre, studio, or synopsis
  keyword. Example chips (**龙珠**, **异世界**, **进击的巨人**, **柯南**,
  **火影**) start a query immediately.
- Results are shareable and reload-safe at `/search?q=<query>`, with working
  browser Back/Forward, header, and breadcrumb links.
- Every match is rendered in one responsive list with cover, latest-episode
  badge, type/premiere/studio line, genre chips, synopsis excerpt, a star
  toggle, and a **View details** link. Weekly-list titles carry a **This
  week** marker.
- When the source returns more than one page, the backend derives the total
  page count from page 1, fetches the remaining pages concurrently, merges
  them back in the source's relevance order, and de-duplicates by anime ID.
  The page reports both the match count and how many result pages were
  gathered.
- The API limit is 24 cards per page. The backend spaces requests and honours
  HTTP 429 `Retry-After` responses with automatic retries, so a very broad
  query (for example the single character `的`, 1,418 matches / 60 pages) still
  returns every match instead of failing partway through; such broad queries
  may wait around a minute for the source rate limit. Results are cached in
  memory for five minutes.
- A safety cap of 200 result pages (4,800 cards) prevents runaway requests.
  If a query ever exceeds it, the page displays a warning with the full total
  rather than silently truncating.
- Loading, no-results, and error states are covered; errors offer **Try
  again** and a suggestion chip can launch a new query.
- Search matches outside the weekly list are first-class: clicking one opens
  its detail page, sources, episodes, playback, star, and manual downloads.
  Those routes resolve the anime directly from the source site's detail page
  when it is absent from `weekly_anime.json`.

## Anime details, watching, and manual downloads

Clicking an anime card or title opens the detail page at
`/anime/<anime_id>` (for example `/anime/20260336`). It is a client-side React
route with History API navigation, and the Python backend serves the SPA for
direct loads and refreshes. The page includes:

- cover, title, synopsis, update day, latest episode, and source count;
- full scraped information such as region, type, original title, creator,
  studio, first-airing date, genres, tags, and official website, shown as
  the **About this anime** grid inside the introduction hero;
- a **Video source** picker with source badge and per-source episode count;
- an **Episodes** picker with a play button and a download checkbox for every
  episode available on the selected source;
- **Select all** / **Clear**, a selected-episode summary, and a
  **Download selected** action;
- the site-owned **SitePlayer** with custom controls, loading/buffering, error
  and retry states, plus a “now playing” caption;
- source-provided **Related anime** links and a **You may also like** cover
  grid (12 real recommendations from the source page where available), with
  in-app navigation to each linked anime’s detail page;
- on responsive screens (`≤760px`) the watch layout puts the **video first** and
  moves the poster, title, synopsis, About this anime metadata, facts, and
  actions into a collapsible **Anime info — Introduction** panel directly below the
  video; it starts collapsed, uses `aria-expanded`/`aria-controls`, and sits
  above the video-source/episode picker. The **Star anime** action stays in
  the panel header next to the toggle so it remains available without
  expanding. Desktop keeps the original poster-left hero above the player;
- a star button and a link to the original source page.

Switching the source replaces the episode list with only that source's
available episodes (counts differ by source), selects its latest episode,
clears any download selection, and updates the player. Switching episodes
updates the player in place. Browser Back/Forward and the breadcrumb/header
**Weekly index** links all work.

### How watching works

- **No provider iframe is embedded.** Every source, including VIP 西瓜, now
  calls `/stream` and plays in the site's own React player. The legacy `/watch`
  route remains only for API compatibility.
- **Video engine:** the backend resolves a direct HLS/MP4 URL. HLS playback is
  handled by a lazily loaded `hls.js/light` chunk, with native HLS fallback on
  Safari-style browsers. On iPhone and iPad, HLS is played natively so the
  video's own fullscreen player is available. MP4 sources use the same
  `<video>` element inside the custom control layer.
- **Reliable media proxy:** `/stream` also returns a signed same-origin
  `playback_url` through `/api/stream/proxy`. The backend fetches upstream
  media with the configured user agent and resolved referer, rewrites master
  and variant playlists (including relative variants, AES-128 keys, init maps,
  and media URIs), and relays segments/MP4 bytes with range support. This
  avoids provider CORS/referer restrictions without exposing an open proxy.
- **SitePlayer controls:** large center play action, bottom play/pause, seek
  timeline with buffered/played states, mute and volume, time display,
  fullscreen (with a CSS in-page fallback and visible notice when native
  fullscreen is blocked by the browser or an embedding frame; on iPhone/iPad
  the fullscreen button calls the video's native `webkitEnterFullscreen`
  player synchronously from the tap, and falls back to the in-page view if
  that does not open), auto-hiding
  controls while playing, loading spinner, and
  user-facing error + **Try again** recovery. The arrow keys seek back or
  forward 10 seconds (left/right) and lower or raise the volume by 10%
  (down/up), with on-screen feedback; text fields, dialogs, and modified
  key combinations keep their normal behavior. Both the detail page and the
  Downloaded page use this same player.
- **Resume where you left off:** SitePlayer saves playback progress per anime +
  episode in `localStorage` under `anime-watcher-watch-progress` (shared by
  every source and by downloaded copies of the same episode). Reopening an
  episode seeks to the saved position, shows a **Resumed from …** chip with a
  **Start over** button, ignores positions under five seconds, and clears
  progress once the episode reaches its end. Storage failures never block
  playback.
- Region-blocked or broken upstream sources return a clean player error rather
  than a blank frame; select another source or retry.

### Progressive online cache

Watching an online source (not the Downloaded page) uses a **temporary,
session-scoped disk cache** configured by `cache_dir` (default `./cache`).
It exists only to smooth playback and is deleted as soon as playback stops
or moves to another video:

- `/stream` creates a fresh cache session and signs its ID into every proxy
  URL. Each session writes only under
  `<cache_dir>/sessions/<session_id>/`; signing without that session ID fails.
- Playlists are stored as raw upstream text plus the final redirected URL.
  Every response is rewritten with fresh proxy signatures, and playlists
  refresh after a 5-minute TTL (falling back to the stale copy if refresh
  fails).
- Binary resources — HLS segments, AES-128 keys, init maps, and direct MP4 —
  are fetched by a background worker into `<session>/<hash>.part`.
  The first viewer reads that file while it is still growing, so playback can
  start before the whole video is cached. The worker keeps downloading even
  if the viewer disconnects.
- On completion the `.part` file is atomically promoted to `.bin` with a small
  JSON metadata file (content type, final URL, total size, timestamp). Later
  requests are served straight from disk, including `HEAD`, `Range`, seeking,
  and `206 Partial Content`.
- Concurrent requests for the same upstream URL share one background download.
  Truncated or failed upstream responses are never marked complete and are
  retried on the next request.
- **Automatic cleanup:** switching source or episode, navigating away from the
  detail page, or unmounting the player sends `DELETE /api/stream/cache/<sid>`
  (with `keepalive`) and removes that session directory plus its active
  download worker. Closing/reloading the tab sends a beacon to
  `POST /api/stream/cache/<sid>/release`. Sessions also expire after one hour
  without playback activity, and all temporary sessions are cleared whenever
  the backend starts.
- The media proxy remains HMAC-signed; cache keys are SHA-256 of the upstream
  URL, and cache filenames never use user-controlled path components. The
  entire `cache/` folder remains safe to delete while the server is stopped.

### Manual downloads

Ticking episodes and pressing **Download selected** sends the anime ID, sorted
episode numbers, selected source ID, and episode labels to
`POST /api/downloads`. The selected source is tried first; if that source
fails, the configured source order is used as fallback. Jobs flow through the
same download worker and appear in the starred **Downloads** drawer.

Manual downloads do not require starring. Completed/queued/downloading jobs
for the same anime + episode are de-duplicated; selecting a failed episode
again re-queues it with the newly chosen source. The page reports how many
episodes were queued and offers **View downloads** to open the drawer.

### Downloaded anime page

Open **Downloads** in the header (or the folder icon on small screens) to visit
`/downloads`. This page is the local playback shelf for finished downloads:

- completed jobs are grouped by anime, using the latest catalog/star metadata
  for the cover and title;
- downloading and queued anime appear as **greyed-out cards in the same
  library grid** as completed anime, matching the same poster/title/meta
  layout. If an anime already has downloaded episodes, the active job reuses
  **that existing card instead of adding another spot**: the card is greyed
  out with the progress overlay, but remains a clickable button that opens the
  watch view with all already-downloaded episodes. Only anime with no
  downloaded episodes get an extra non-playable downloading card. The picture
  is desaturated and darkened while a progress line is centered over it:
  **DOWNLOADING** with a filled line and current percentage plus live transfer
  speed under the line (`7% · 1.9 MB/s`) for active jobs, or
  **QUEUED / Waiting** with an empty line for queued jobs. Speed is computed
  from consecutive `bytes_downloaded` samples with smoothing and an initial
  average from `started_at`. Progress updates from the library poll; when a
  job finishes, its completed count change refreshes the grid automatically
  into a normal playable card;
- the library initially opens as a **cover grid of all downloaded anime**
  (responsive two-column layout on mobile), with episode count, disk size,
  play overlay, and per-anime delete button;
- clicking a cover opens a focused watch view: the large **SitePlayer** comes
  first, followed underneath by the episode picker for that anime only;
- the episode picker also includes that anime’s downloading/queued episodes as
  dashed, non-playable tiles beside the saved episodes: active tiles show the
  episode label, a small progress line and `42% · 1.2 MB/s` (queued tiles show
  `Queued · Waiting`), while the header count adds `· 1 active`;
- the watch view has **All downloads** to return to the grid plus a
  **Delete anime** action; choosing an episode selects its newest saved
  episode by default, and episode tiles load that file into **SitePlayer**
  with seek, volume, fullscreen, and error recovery controls;
- the selected anime and episode are reflected in the URL
  (`/downloads?anime=<anime_id>&episode=<job_id>`), so the view can be refreshed
  or bookmarked;
- **Refresh library** re-reads the download state, while loading, error, and
  empty-library states keep the page usable before the first download finishes.
- the hero shows the download drive’s **free space** and usage percentage even
  when the shelf is empty; the starred library’s download settings show the
  same availability beside the configured save folder.
- every saved anime has a trash button that opens a confirmation dialog and
  permanently deletes its downloaded episodes and completed download history.
  Empty anime folders are removed, the star stays intact, and deletion is
  blocked with a clear message while that anime still has queued or active
  downloads.
- each episode tile also has its own trash button. Deleting one episode removes
  only that file and its completed job record, keeps the other episodes of the
  anime, and moves playback to the next available episode when needed. Deleting
  the anime currently being watched returns to the remaining library grid.

Only `completed` jobs whose files still exist inside the configured
`download_dir` are shown. Files are streamed by the backend with HTTP byte-range
support, so seeking and resuming work even for large episodes. The stream
endpoint validates the job ID and refuses missing, unfinished, or out-of-folder
files.

## Daily recommendations

The header **Recommendations** link (also inside the responsive header menu)
opens `/recommendations` (the `/recommend` alias also works). The page reads the
scraped 每日推荐 export through `/api/recommendations` and shows:

- hero stats for total picks, source pages, and the latest snapshot time;
- every recommendation card in source order with its episode badge, cover,
  star button, and in-app link to the anime detail page;
- a live client-side filter by title, episode, or anime ID;
- a link to the original `https://www.agedm.io/recommend` page.

The page is dark/light theme aware and shares the same anime cards, stars,
detail navigation, and responsive grid as the weekly index.

## Full catalog

The header **Catalog** link (also inside the responsive header menu) opens
`/catalog` (the source-style alias `/catalog/all-all-all-all-all-time-1` also works).
It reads the scraped archive through `/api/catalog` and renders only 24 cards
per page while keeping every title searchable:

- hero stats for total archive titles, source page count, and snapshot time;
- search across title, original/alternative titles, studio, creator, genre,
  status, year, and anime ID;
- four metadata filters — type, year, status, and genre — derived from the
  scraped catalog rows, plus a one-click **Reset filters** action;
- 24-card pages with first/previous/numbered/next/last pagination and a
  result count with the currently shown range;
- URL-synced state (`q`, `type`, `year`, `status`, `genre`, `page`) so back
  navigation and deep links restore the same catalog view;
- star buttons, episode badges, a compact `type · year · status` card line,
  in-app detail links, and a link to the original catalog.

CSV download controls are not shown in the UI.

### Responsive header menu

At `≤760px` the header action buttons collapse into a single circular
three-line menu button. Pressing it expands a vertical menu containing
**Catalog**, **Recommendations**, **Downloads**, **History**, **Search**,
**Starred**, and the light/dark theme toggle. Choosing an item, touching/clicking outside the
menu, or pressing Escape closes it. The panel expands vertically with a scale/fade transition and a
staggered item reveal (disabled under `prefers-reduced-motion`). Desktop keeps
the inline header actions and primary navigation.

### Back to top

After scrolling more than 480px on any page, a circular **Back to top** button
appears in the bottom-right corner (44px on phones, with safe-area spacing).
It smoothly scrolls to the top, then hides again; reduced-motion users get an
instant jump instead.

### Watch history

Playing an episode records it in `localStorage` under
`anime-watcher-watch-history`. The newest record is kept first, repeated
watches update and move the existing episode to the front, and only the
**latest 100 records** are stored. Each record contains the anime title,
cover, episode, source, last-watched time, and playback progress.

The header **History** link (also inside the responsive menu) opens
`/history`. From there you can see recently watched episodes with progress
bars, clear all history, or press **Continue** to reopen the same episode and
source, or the matching downloaded file when the episode was watched from the
Downloaded page.

## Light and dark theme

The circular **sun/moon** button in the header switches the whole site
between the warm editorial light theme and a deep
forest-green dark theme. It is available on every page and applies to the
weekly index, all-anime search, detail/watch page, starred library drawer,
toasts, filters, forms, scroll states, and footer. **SitePlayer** keeps its own
cinema-dark control chrome in both themes.

- **First visit:** follows the OS/browser `prefers-color-scheme` setting.
  There is no flash of the wrong theme: a tiny inline bootstrap in
  `frontend/index.html` sets `data-theme` and `color-scheme` before the bundle
  paints.
- **Your choice wins:** clicking the toggle saves `light` or `dark` to
  `localStorage` under `anime-watcher-theme`; it survives reloads, internal
  navigation, direct URLs, and browser Back/Forward. If storage is blocked,
  theming still works for the current visit.
- **Deep theming:** CSS variables drive the palette (warm off-white text,
  brighter coral accent, green-black surfaces, soft translucent borders),
  with component tuning for player-adjacent panels, selected states, status
  pills, skeletons, thumbnails, and dialogue/toast surfaces.
- **Browser UI:** `color-scheme` and the `theme-color` meta tag update with the
  active theme; the toggle exposes an explicit accessible label
  (`Switch to dark theme` / `Switch to light theme`).

## Web API

`backend/server.py` uses Python's standard library for HTTP and reads the
latest Scrapy export on each request.

| Route | Purpose |
| --- | --- |
| `GET /api/anime` | `{ "items": [...], "meta": { "count", "day_count", "days", "source_domain", "scraped_at" } }` |
| `GET /api/recommendations` | Daily picks: `{ "items": [...], "meta": { "count", "page_count", "pages", "source_domain", "source_url", "scraped_at" } }`. Returns 503 with an actionable error when the export is missing. |
| `GET /api/recommendations/export.csv` | Download the scraped recommendation CSV (`recommend_anime.csv`) |
| `GET /api/catalog` | Full catalog archive: `{ "items": [...], "meta": { "count", "page_count", "years", "source_domain", "source_url", "scraped_at" } }`. Items include scraped metadata and are returned in source page order. Returns 503 when the export is missing. |
| `GET /api/catalog/export.csv` | Download the scraped full-catalog CSV (`catalog_anime.csv`) |
| `GET /api/search?q={query}` | Site-wide search across every result page. Returns `query`, `total`, `count`, `total_pages`, `pages_fetched`, `truncated`, `weekly_matches`, and `items` (each with metadata, description, episode, cover, and `in_weekly_catalog`). Empty queries or queries over 64 characters return 400. |
| `GET /api/anime/{anime_id}` | Anime info, metadata, available video sources, per-source episode lists, `default_source_id`, plus `related_animes` and `recommended_animes` parsed from the source detail page |
| `GET /api/anime/{anime_id}/sources/{source_id}/episodes/{episode}/watch` | Legacy provider iframe URL kept for API compatibility; the site UI no longer embeds it |
| `GET /api/anime/{anime_id}/sources/{source_id}/episodes/{episode}/stream` | Direct media URL (browser helper for VIP), `is_hls`, and signed same-origin `playback_url` used by **SitePlayer** |
| `GET /api/stream/proxy?url=...&ref=...&sig=...` | Signed media proxy and progressive cache. Rewrites HLS playlists/keys/segments through itself, stores streaming resources under `cache_dir`, serves cached bytes with range support, rejects invalid signatures with 403, and reports upstream failures as 502 |
| `DELETE /api/stream/cache/{session_id}` | Immediately deletes a playback session’s temporary cache files and cancels its cache workers; used when the video closes or changes |
| `POST /api/stream/cache/{session_id}/release` | Beacon-friendly form of cache-session cleanup, used on page hide/unload |
| `GET /api/downloads` | Downloaded library grouped by anime (`animes`, with per-episode `stream_url`, `file_name`, `size_bytes`, `completed_at`), `summary` counts and total bytes, and `storage` (`download_dir`, `total_bytes`, `used_bytes`, `free_bytes`) for the download drive |
| `GET /api/downloads/{job_id}/stream` | Streams a completed local episode as `video/mp4`; supports `HEAD` and single `Range: bytes=...` requests with 206/416 responses |
| `DELETE /api/downloads/animes/{anime_id}` | Permanently deletes all completed files and completed job records for one anime; returns `deleted` details, the refreshed `downloaded` library, and the updated `library`. Returns 409 while that anime has queued/downloading jobs. |
| `DELETE /api/downloads/episodes/{job_id}` | Permanently deletes one completed episode file and its job record; returns `deleted` details, the refreshed `downloaded` library, and the updated `library`. Returns 409 unless the job is completed. |
| `POST /api/downloads` | Body `{ "anime_id", "episodes": [12, 13], "source_id", "labels": { "12": "第12集" } }`; queues manual downloads and returns `queued`, `existing`, and the updated library |
| `GET /api/library` | Stars, downloads, monitor summary, public config, download-drive `storage`, and counts |
| `POST /api/stars` | Body `{ "anime_id": "20260336" }`; stars and records the baseline, optionally queues the latest episode |
| `DELETE /api/stars/{anime_id}` | Removes a star; download history is kept |
| `POST /api/monitor/check` | Runs an immediate check for new episodes and returns the summary + library |
| `POST /api/downloads/{job_id}/retry` | Re-queues a failed download |
| `GET /api/health` | Service and export availability, plus `snapshot_refresh` scheduler status (`running`, `next_refresh_at`, `last_refresh_finished_at`, `last_results`) |
| `GET /api/export.csv` | Download the current CSV export |
| `GET /` | Built React app, with SPA fallback for client-side routes |

Errors are JSON with an `error` field. Missing scrape exports return 503 with
an actionable message. Library mutations validate IDs and JSON bodies; retry
returns 409 unless the job is failed.

## Tests

### Python: scraper, config, source parser, downloader, library, web API

```bash
.venv/bin/python -m unittest discover -s backend/tests -t . -v
```

**163 offline tests** cover:

- domain extraction, tab discovery, and card parsing;
- daily recommendation pagination discovery, cover/episode parsing,
  de-duplication, separate feed settings, and recommendation API/CSV serving;
- full catalog page discovery/scheduling, rich metadata row parsing, source
  ordering by page/rank, de-duplication, separate feed settings, archive
  payload sorting/years, and catalog API/CSV serving;
- hourly snapshot next-boundary calculation, spider ordering and failure
  isolation, subprocess command/environment/timeout handling, log writes, and
  scheduler lifecycle;
- serving the last good snapshot while Scrapy is rewriting an export mid-crawl;
- `config.json` validation and path resolution;
- download-file safety and relative fallback when a state file moves between
  deployment paths;
- episode-label parsing, detail-page candidates, iframe/video resolution, and
  encrypted-player fallback contract;
- signed stream proxy URL verification, referer/user-agent/range forwarding,
  nested HLS playlist rewriting (variants, AES keys, init maps, segments), and
  proxy API integration;
- temporary session-scoped stream cache behavior: bytes visible while the
  background download is still running, cache-hit reads without an upstream
  request, playlist TTL/refresh fallback, concurrent download sharing,
  truncated download rejection, retry after upstream failure, live range
  streaming from a partially cached MP4, explicit session release (including
  in-progress worker cancellation), HMAC session binding, and startup cleanup;
- real AES-128 HLS decryption + ffmpeg remux against a local fixture server,
  master playlist fallback, direct MP4 downloads, partial cleanup, and errors;
- starring baseline behavior, new-episode detection, multiple updates, source
  fallback, folder/file naming, sanitization, retry, deduplication, existing
  files, restart/resume, baseline repair, and the background monitor/worker
  threads downloading automatically;
- detail metadata/source grouping, per-source episode lists, default
  playable-source choice, iframe watch resolution, direct stream resolution,
  and manual queueing from the chosen source (including failed-job requeue);
- complete-archive search: mobile API payload normalization, all-page
  aggregation, source order, de-duplication, the page safety cap, API error
  surfacing, query validation, weekly-match flags, in-memory caching, and
  detail/star/download resolution for anime outside the weekly catalog;
- JSON API flows, config validation, CSV export, health, and static serving.

### React: unit, component, lint, production build

```bash
npm --prefix frontend test
npm --prefix frontend run lint
npm --prefix frontend run build
```

**97 Vitest + Testing Library tests** cover catalog helpers, theme helpers,
watch-progress storage and resume rules, watch-history storage (including the
100-record cap, dedupe/move-to-front, progress updates, corrupt and blocked
storage), the watch-history page and deep-link continuation, the custom
**SitePlayer**
(play/pause, seeking, volume/mute, center play, fullscreen +
blocked-fullscreen fallback, iPhone native fullscreen/HLS paths, media errors, HLS recovery/retry, saving and
restoring an episode position, and arrow-key seeking/volume shortcuts), the
daily recommendations page, the full
catalog page, and the full App:
loading, day/search filtering, error/retry, starring/unstarring, toast
messages, the library drawer, download progress, failed-job retry, settings,
focus restoration, keyboard shortcuts, internal detail routing, metadata,
source/episode switching, related/recommended anime links and in-app
navigation, the responsive collapsible anime intro, downloads grid/watch
flows, unified greyed downloading/queued
cards with centered progress and live speed formatting,
playback-cache release on switch/page hide/unmount, iframe-free HLS + direct
video playback, episode selection,
manual download payloads, detail error/back flows, all-anime search from the
header, complete result rendering, non-weekly result detail/star actions,
no-results suggestions, search error recovery, and an untruncated large result
set; the recommendations nav link, pick filtering, starring a pick, opening a
pick, missing-export recovery, and retry; the catalog nav link, pagination,
metadata filters, URL-synced state, deep-link restoration, starring and
opening a title, missing-export recovery, and retry; theme normalization, saved/system
preference fallback, blocked storage,
theme-color/meta application, header toggle labels, persistence across a
simulated reload, dark-mode startup when the system prefers dark, and the
responsive header menu's expanded state, navigation, Escape close, and action
closing behavior, plus the back-to-top button's scroll visibility and click
behavior and recording history when playback starts.

### Browser E2E

With the backend/UI server running on port `8000`:

```bash
cd frontend
npx playwright install chromium
npm run test:e2e
```

**14 Playwright checks** (7 flows × desktop Chromium + Pixel 7 mobile) cover
browsing all 147 cards, day/search filtering, links, the keyboard
shortcut, the live anime-detail page (metadata, source switch, episode switch,
iframe-free custom HLS player, episode checkboxes, mocked manual-queue POST), the live
all-anime search (all result pages rendered, a non-weekly result opened in its
detail page and player), the live star → library → manual check → unstar
flow, and the dark-theme toggle (applied background, persisted across
navigation + reload, and switched back). The E2E runner uses one worker
because starring is real persisted state; it un-stars in a `finally` block to
clean up.

If Chromium reports missing system libraries on Linux/WSL, install them with
`npx playwright install-deps chromium` (requires administrator rights) or use
a machine that already has them.

## Visual previews

- `screenshots/hero-desktop.png` — editorial landing view
- `screenshots/catalog-desktop.png` / `catalog-mobile.png` — full catalog grid
- `screenshots/starred-catalog-desktop.png` — filled yellow star + toast
- `screenshots/library-drawer-desktop.png` / `library-drawer-mobile.png` —
  starred anime, downloads section, and live config summary
- `screenshots/starred-catalog-mobile.png` — mobile star controls
- `screenshots/search-idle-desktop.png` — all-anime search landing state
- `screenshots/search-results-desktop.png` — 88 live matches gathered from
  four result pages, with metadata, synopsis, stars, and weekly markers
- `screenshots/search-idle-mobile.png` / `search-cards-mobile.png` — mobile
  search form and complete result list
- `screenshots/anime-detail-desktop.png` — anime detail page with embedded
  HLS playback, synopsis, and per-source episode picker
- `screenshots/anime-select-downloads-desktop.png` /
  `anime-select-downloads-mobile.png` — episodes ticked for download
- `screenshots/anime-detail-mobile.png` / `anime-watch-mobile.png` — mobile
  detail and watch layout
- `screenshots/anime-watch-vip-desktop.png` — VIP 西瓜 source playing in the
  in-page native video player after its stream URL was resolved
- `screenshots/dark-home-desktop.png` — dark-theme landing page with the
  sun/moon theme toggle in the header
- `screenshots/dark-catalog-desktop.png` — dark catalog grid, filters, star
  controls, and episode badges
- `screenshots/dark-search-results-desktop.png` — all-anime search in dark
  mode (88 matches from four pages)
- `screenshots/dark-anime-detail-desktop.png` /
  `dark-select-downloads-desktop.png` — dark detail/watch page with selected
  source, player, and download checkboxes
- `screenshots/dark-library-drawer-desktop.png` — dark drawer with
  representative starred, downloading, queued, failed, and completed states
- `screenshots/dark-home-mobile.png` / `dark-search-cards-mobile.png` /
  `dark-anime-detail-mobile.png` — mobile dark layouts

## Project layout

```text
README.md
Dockerfile / docker-compose.yml / .dockerignore
deploy/
  anime-watcher.service        # systemd unit template (edit paths/user)
  nginx.conf                   # reverse-proxy site template
frontend/                      # All React/Vite source + tests + built UI
  src/
    App.jsx                    # Catalog + library orchestration and polling
    api.js                     # Fetch wrapper and API errors
    styles.css                 # Visual system, stars, drawer, responsive rules
    components/                # Header, Hero, cards, AnimeDetailPage, DownloadsPage, SitePlayer...
    lib/catalog.js             # Pure filtering/grouping/formatting helpers
    lib/theme.js               # Theme resolution, DOM application, persistence
    *.test.*                   # Vitest + Testing Library tests
  dist/                        # Production build served by backend (generated)
  scripts/resolve-player.mjs   # Optional Playwright fallback for VIP player
  e2e/catalog.spec.js          # Desktop + mobile Playwright flows
  package.json / vite.config.js / playwright.config.js
backend/                       # All backend source + tests + config + runtime data
  __init__.py
  config.json                  # User-editable download and monitor settings
  config.py                    # config.json loader + validation
  anime_source.py              # Detail playlists, iframe, direct video URL
  anime_detail.py              # Per-source episode groups + default source
  search.py                    # All-page mobile API search + rate-limit retries
  downloader.py                # HLS/AES/MP4 downloader + ffmpeg remux
  library.py                   # Stars, monitor, queue, worker, atomic state
  stream_proxy.py              # Signed media proxy + HLS playlist rewriting
  stream_cache.py              # Temporary session-scoped progressive cache
  server.py                    # JSON API + static frontend server
  requirements.txt             # Python dependencies
  scrapy.cfg
  anime_watcher/
    items.py                   # Scrapy item schema
    settings.py                # Throttling, robots, JSON + CSV feeds
    spiders/weekly_updates.py  # Domain discovery and weekly update parsing
    spiders/recommendations.py # Daily recommendations pagination spider
    spiders/catalog.py         # Full catalog page discovery + metadata parser
  tests/
    test_weekly_updates.py     # Spider tests
    test_recommendations.py    # Recommendation spider tests
    test_catalog.py            # Full catalog spider tests
    test_config.py             # Config validation tests
    test_anime_source.py       # Detail/player parsing tests
    test_downloader.py         # Fixture HLS/MP4 download tests
    test_library.py            # Star/monitor/worker/persistence tests
    test_library_api.py        # HTTP API star/download flow tests
    test_stream_proxy.py       # Signed proxy + HLS rewrite unit tests
    test_stream_cache.py       # Temporary session cache, release, concurrency/range tests
    test_search.py             # All-result search aggregation + API payload tests
    test_web_server.py         # Existing API/static serving tests
  data/
    weekly_anime.json          # Scrapy export (replaced by each crawl)
    weekly_anime.csv
    recommend_anime.json       # Daily recommendations export
    recommend_anime.csv
    catalog_anime.json         # Full catalog export (replaced by each crawl)
    catalog_anime.csv
    user_state.json            # Runtime stars/downloads (created on first run)
  downloads/                   # Runtime media output (created on first download)
  cache/                       # Runtime temporary playback sessions (safe to clear)
  .playwright-libs/            # Optional workspace-local browser libraries (ignored)
screenshots/                   # Verified UI previews
```

## Latest verification

- Scrapy crawl: 2026-12-21 04:53 AEDT (2026-12-20 17:53 UTC)
  - latest domain `https://www.agedm.io`, `一周更新` at
    `https://www.agedm.io/update`
  - **147** unique anime cards across **7** day groups, no failed requests
- All **163** Python tests, **90** Vitest tests, and **14** live Playwright
  checks pass.
- Full catalog crawl: **5,762** unique anime across **241** source pages
  (24 cards per page, rich metadata parsed from every card).
- ESLint and the production Vite build pass.
- Browser audit: all 147 cards rendered, all 150 images loaded after scrolling,
  no console errors, no failed requests, no horizontal overflow at 320–1440px.
- Full real download verified: starring `战车椅子` with
  `download_latest_on_star: true` and `hls_download_concurrency: 12` produced
  `downloads/战车椅子/战车椅子-Episode-12.mp4` (159,369,723 bytes) in 72.4 s
  from source 4. ffmpeg probes it as a 24:57 H.264 720p + AAC file. The job
  state is `completed` with `progress: 1.0` and no error.
- Detail/watch verification in Chromium:
  - `/anime/20260336` rendered **zero provider iframes**; the site-owned
    **SitePlayer** lazy-loaded the `hls.js/light` chunk and played the default
    无尽 source through the signed same-origin proxy to `readyState 4` with
    advancing playback time and no media error.
  - Custom controls verified live: pause/resume, mute/unmute, seeking to 25 s,
    and browser fullscreen. Controls auto-hide during playback and return on
    pointer activity.
  - Native fullscreen and the blocked-fullscreen fallback were both verified
    live: when `requestFullscreen` rejects, the player fills the viewport as a
    fixed in-page fullscreen layer, locks page scrolling, shows an explanatory
    notice, switches the button to **Exit fullscreen**, and exits on Escape or
    a second click.
  - Switching to 红牛 loaded its AES-128 HLS key, init map, segments, and
    encrypted playback through the rewritten proxy URLs (`readyState 1+`,
    playing, no iframe). Switching to a region-blocked upstream source yields
    a clean player error state instead of a blank player.
  - The custom player and responsive controls passed at desktop 1440×1040 and
    mobile 390×844 with no console/page errors; horizontal overflow was 0.
- Temporary online cache verification:
  - Watching 无尽 episode 11 created one session directory containing three
    cached binary resources (~600 KB) plus a still-growing `.part` file while
    playback continued.
  - Switching to 红牛 deleted the old session directory immediately, then
    created a new 红牛 session with three cached resources (~1.76 MB),
    including its AES-128 key; playback still reached a playable state.
  - Switching episodes deleted the 红牛 session and created a third session
    (~1.86 MB) for the selected episode.
  - Navigating back to the weekly index left **zero** active cache sessions.
  - A separate detail tab closed via page navigation released its session
    through the `pagehide` beacon and also left **zero** active sessions.
  - No console/page errors occurred, and existing stars/downloads were kept.
- Downloads page queue verification:
  - With two completed anime plus a `downloading` job for the first and a
    `queued` job for the second, `/downloads` still rendered exactly **two**
    cards (no duplicate spots) on desktop and mobile. Both were
    desaturated/darkened (`grayscale(0.95) brightness(0.58)`) with centered
    overlays; the downloading card reported `aria-valuenow=42` and
    `42% · 1.2 MB/s`, the queued card showed `QUEUED / Waiting`, and the
    Section header count stayed 2.
  - A live polling check advanced the card from `4% · 1.5 MB/s` to
    `7% · 1.9 MB/s` as bytes increased, with the speed shown directly under
    the centered progress line.
  - Clicking through the greyed downloading card still opened the
    player-first watch view at
    `/downloads?anime=20260336&episode=preview-dragon-13`, loaded the
    already-downloaded episode, and offered its episode list; **All downloads**
    returned to the same two-card grid. No console errors or horizontal
    overflow occurred.
  - The watch view’s episode picker then showed the two playable saved
    episodes plus a disabled-looking downloading tile for `第14集` with
    `42% · 1.2 MB/s` and a `42` progressbar; the other anime showed its queued
    `第13集` tile with `Queued · Waiting`. Both appeared on desktop and mobile
    with no overflow or console errors.
- Related/recommended anime verification:
  - `/api/anime/20220203` (`鬼灭之刃 第三季(锻刀村篇)`) returned **12**
    `related_animes` and **12** `recommended_animes` parsed from the source
    detail page; other titles such as `愚者之夜` correctly returned only the
    recommendation list.
  - `/anime/20220203` rendered both sections at desktop 1440px and mobile
    390px with zero horizontal overflow. Clicking `鬼灭之刃` navigated in-app
    to `/anime/20190026`; clicking the first recommendation navigated in-app
    to `/anime/20160189` (`未来卡 搭档对战 第三季`), and both destination
    pages rendered their own sections.
- Responsive watch-page verification:
  - On live `/anime/20260336` at 390px and 700px the order was player →
    collapsed **Anime info — Introduction** panel →
    video-source/episode picker → related sections. The toggle reported
    `aria-expanded=false` and the poster/title/synopsis/About this anime
    content was `display:none`.
  - Clicking the toggle expanded the poster, title, synopsis, About this
    anime metadata, facts, and actions between the player and the selection
    panel, then clicking again collapsed it. Desktop 1440px kept the toggle
    hidden and the original poster-left hero above the player; mobile/tablet
    had 0px overflow and no console errors.
- VIP default-source verification:
  - After switching `preferred_source_order` to
    `[1, 4, 5, 2, 3, 6]`, `/api/anime/20260336` returned
    `default_source_id: 1` for `西瓜` with `badge: "VIP"` while keeping the
    source list in page order.
  - Live desktop and mobile detail pages highlighted **VIP 西瓜** with
    `aria-pressed=true` and loaded the player title `… via 西瓜` through the
    signed stream proxy; the remaining sources stayed selectable.
- All-anime search verification:
  - live API search returned **18/18** matches for `龙珠` (1 page), **88/88**
    for `异世界` (4 pages), and **1418/1418** for `的` (60 pages,
    `truncated: false`) — the broad query waited through the source's 60-second
    `Retry-After` window and resumed automatically.
  - `/search?q=异世界` rendered all **88** cards in Chromium; clicking a
    non-weekly match opened its `/anime/<id>` detail page with synopsis,
    source picker, and player. `/api/anime/20240185` (`龙珠大魔`, outside the
    weekly list) returned 6 sources (default 无尽) and loaded its detail page.
  - `/search?q=的` rendered all **1,418** cards from 60 pages in about 4.5 s;
    clicking the last card opened `/anime/20090020` (`11eyes`), whose detail
    payload returned its 12-episode source.
  - No console/page errors and no horizontal overflow on the search page at
    320, 390, 768, 900, 1024, and 1440 px.
- Theme and dark-mode verification:
  - Launching Chromium with `prefers-color-scheme: dark` and no saved
    preference rendered the dark theme immediately (`data-theme="dark"`,
    `localStorage` still empty); the header showed **Switch to light theme**.
  - Clicking the toggle persisted `dark`, applied the dark body/background
    colors, survived navigation to `/search` and a full reload, then restored
    the light theme and saved `light` when toggled back.
  - Dark-mode overflow audit on home, search, and detail pages at 320, 390,
    768, 900, 1024, and 1440 px: **0 px** horizontal overflow at every size,
    with no console or page errors.
  - Captured dark previews for landing, catalog, search results, detail/
    download selection, library drawer, footer, and mobile layouts.
