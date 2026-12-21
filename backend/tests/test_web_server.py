from __future__ import annotations

import json
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

from backend.server import build_catalog_payload, create_server


def sample_items() -> list[dict]:
    return [
        {
            "title": "First Show",
            "detail_url": "https://example.test/detail/1",
            "episode": "第1集",
            "cover_url": "https://example.test/1.jpg",
            "update_day": "今天 (月曜日)",
            "source_domain": "https://example.test",
            "scraped_at": "2026-12-20T17:00:00+00:00",
        },
        {
            "title": "Second Show",
            "detail_url": "https://example.test/detail/2",
            "episode": "PV",
            "cover_url": "https://example.test/2.jpg",
            "update_day": "今天 (月曜日)",
            "source_domain": "https://example.test",
            "scraped_at": "2026-12-20T17:00:00+00:00",
        },
        {
            "title": "Third Show",
            "detail_url": "https://example.test/detail/3",
            "episode": "第8集",
            "cover_url": "https://example.test/3.jpg",
            "update_day": "昨天 (日曜日)",
            "source_domain": "https://example.test",
            "scraped_at": "2026-12-20T17:00:00+00:00",
        },
    ]


class CatalogPayloadTests(unittest.TestCase):
    def test_summarises_days_in_source_order(self):
        payload = build_catalog_payload(sample_items())
        meta = payload["meta"]

        self.assertEqual(meta["count"], 3)
        self.assertEqual(meta["day_count"], 2)
        self.assertEqual(
            meta["days"],
            [
                {"label": "今天 (月曜日)", "count": 2},
                {"label": "昨天 (日曜日)", "count": 1},
            ],
        )
        self.assertEqual(meta["source_domain"], "https://example.test")
        self.assertEqual(meta["scraped_at"], "2026-12-20T17:00:00+00:00")
        self.assertEqual(payload["items"], sample_items())

    def test_empty_catalog(self):
        payload = build_catalog_payload([])
        self.assertEqual(payload["items"], [])
        self.assertEqual(payload["meta"]["count"], 0)
        self.assertEqual(payload["meta"]["days"], [])
        self.assertIsNone(payload["meta"]["scraped_at"])

    def test_rejects_unexpected_json_shapes(self):
        with self.assertRaises(ValueError):
            build_catalog_payload({"not": "a list"})  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            build_catalog_payload(["not", "objects"])  # type: ignore[list-item]


class WebServerTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        root = Path(self.temp_dir.name)
        self.dist = root / "dist"
        (self.dist / "assets").mkdir(parents=True)
        (self.dist / "index.html").write_text(
            "<!doctype html><title>animeWatcher test</title><div id='root'></div>",
            encoding="utf-8",
        )
        (self.dist / "assets" / "app.js").write_text(
            "window.__ready = true;", encoding="utf-8"
        )
        self.data_path = root / "weekly_anime.json"
        self.data_path.write_text(
            json.dumps(sample_items(), ensure_ascii=False), encoding="utf-8"
        )
        self.csv_path = root / "weekly_anime.csv"
        self.csv_path.write_text(
            "title,episode\nFirst Show,第1集\n", encoding="utf-8"
        )
        self.config_path = root / "config.json"
        self.config_path.write_text(
            json.dumps(
                {
                    "download_dir": str(root / "downloads"),
                    "state_file": str(root / "user_state.json"),
                    "check_interval_minutes": 15,
                }
            ),
            encoding="utf-8",
        )

        self.server = create_server(
            "127.0.0.1",
            0,
            dist_dir=self.dist,
            data_path=self.data_path,
            csv_path=self.csv_path,
            config_path=self.config_path,
            start_background=False,
            log_requests=False,
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        self.temp_dir.cleanup()

    def get(self, path: str):
        return urlopen(self.base + path, timeout=5)

    def test_api_returns_items_and_meta(self):
        with self.get("/api/anime") as response:
            self.assertEqual(response.status, 200)
            self.assertTrue(
                response.headers["Content-Type"].startswith("application/json")
            )
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")
            payload = json.load(response)

        self.assertEqual(payload["meta"]["count"], 3)
        self.assertEqual(payload["items"][0]["title"], "First Show")

    def test_health_reports_data_availability(self):
        with self.get("/api/health") as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(json.load(response)["status"], "ok")

        self.data_path.unlink()
        with self.assertRaises(HTTPError) as caught:
            self.get("/api/health")
        error = caught.exception
        try:
            self.assertEqual(error.code, 503)
            self.assertFalse(json.load(error)["data_available"])
        finally:
            error.close()

    def test_missing_data_returns_actionable_error(self):
        self.data_path.unlink()
        with self.assertRaises(HTTPError) as caught:
            self.get("/api/anime")
        error = caught.exception
        try:
            self.assertEqual(error.code, 503)
            self.assertIn("scrapy crawl", json.load(error)["error"])
        finally:
            error.close()

    def test_csv_download(self):
        with self.get("/api/export.csv") as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers["Content-Type"], "text/csv; charset=utf-8")
            self.assertIn(
                'attachment; filename="weekly_anime.csv"',
                response.headers["Content-Disposition"],
            )
            self.assertEqual(
                response.read().decode("utf-8"),
                "title,episode\nFirst Show,第1集\n",
            )

    def test_unknown_api_route_is_json_404(self):
        with self.assertRaises(HTTPError) as caught:
            self.get("/api/nope")
        error = caught.exception
        try:
            self.assertEqual(error.code, 404)
            self.assertEqual(json.load(error), {"error": "API route not found"})
        finally:
            error.close()

    def test_library_starts_empty_with_public_config(self):
        with self.get("/api/library") as response:
            self.assertEqual(response.status, 200)
            payload = json.load(response)

        self.assertEqual(payload["stars"], [])
        self.assertEqual(payload["downloads"], [])
        self.assertEqual(payload["summary"]["star_count"], 0)
        self.assertEqual(payload["monitor"]["running"], False)
        self.assertEqual(
            payload["config"]["download_dir"], str(self.temp_path("downloads"))
        )
        self.assertEqual(payload["config"]["filename_template"], "{anime_name}-Episode-{episode}")

    def temp_path(self, name: str) -> Path:
        return (Path(self.temp_dir.name) / name).resolve()

    def test_library_routes_reject_wrong_methods(self):
        with self.assertRaises(HTTPError) as caught:
            self.get("/api/stars")
        error = caught.exception
        try:
            self.assertEqual(error.code, 405)
            self.assertEqual(json.load(error), {"error": "Method not allowed"})
        finally:
            error.close()

        with self.assertRaises(HTTPError) as caught:
            urlopen(
                self.base + "/api/anime",
                data=b"{}",
                timeout=5,
            )
        error = caught.exception
        try:
            self.assertEqual(error.code, 404)
        finally:
            error.close()

    def test_serves_index_assets_and_spa_fallback(self):
        with self.get("/") as response:
            self.assertIn("animeWatcher test", response.read().decode("utf-8"))
            self.assertEqual(response.headers["Cache-Control"], "no-store")

        with self.get("/assets/app.js") as response:
            self.assertEqual(response.read(), b"window.__ready = true;")
            self.assertEqual(
                response.headers["Cache-Control"],
                "public, max-age=31536000, immutable",
            )

        with self.get("/some/client/route") as response:
            self.assertIn("animeWatcher test", response.read().decode("utf-8"))

        with self.assertRaises(HTTPError) as caught:
            self.get("/assets/missing.js")
        error = caught.exception
        try:
            self.assertEqual(error.code, 404)
            error.read()
        finally:
            error.close()

    def test_missing_frontend_build_returns_helpful_503(self):
        (self.dist / "index.html").unlink()
        with self.assertRaises(HTTPError) as caught:
            self.get("/")
        error = caught.exception
        try:
            self.assertEqual(error.code, 503)
            self.assertIn("npm --prefix frontend run build", error.read().decode())
        finally:
            error.close()


if __name__ == "__main__":
    unittest.main()
