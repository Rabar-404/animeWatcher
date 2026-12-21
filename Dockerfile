# syntax=docker/dockerfile:1

# 1) Build the React frontend and keep its Playwright dependency for the
#    optional VIP-player resolver used by the backend.
FROM node:22-bookworm-slim AS frontend-build
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# 2) Runtime: Python API + built frontend + Node/Chromium for VIP playback.
FROM node:22-bookworm-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SCRAPY_SETTINGS_MODULE=backend.anime_watcher.settings \
    VIRTUAL_ENV=/opt/venv \
    PATH="/opt/venv/bin:$PATH" \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        python3 \
        python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/venv

COPY backend/requirements.txt /app/backend/requirements.txt
RUN python -m pip install --no-cache-dir --upgrade pip \
    && python -m pip install --no-cache-dir -r /app/backend/requirements.txt

COPY backend/ /app/backend/
COPY --from=frontend-build /build/frontend/dist /app/frontend/dist
COPY --from=frontend-build /build/frontend/scripts /app/frontend/scripts
COPY --from=frontend-build /build/frontend/package.json /app/frontend/package.json
COPY --from=frontend-build /build/frontend/node_modules /app/frontend/node_modules

# The default source is VIP 西瓜; install its browser resolver with Linux deps.
RUN cd /app/frontend && npx playwright install --with-deps chromium

EXPOSE 8000
VOLUME ["/app/backend/data", "/app/backend/downloads", "/app/backend/cache"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3)" || exit 1

CMD ["python", "-m", "backend.server", "--host", "0.0.0.0", "--port", "8000"]
