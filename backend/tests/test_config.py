from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from backend.config import (
    DEFAULT_CONFIG_PATH,
    ConfigError,
    load_config,
)


class ConfigTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)

    def tearDown(self):
        self.temp_dir.cleanup()

    def write_config(self, **overrides):
        payload = {
            "download_dir": "./media",
            "state_file": "./state/user.json",
            "check_interval_minutes": 5,
            "download_latest_on_star": False,
            "preferred_source_order": [1, 4, 5, 2, 3, 6],
            "request_timeout_seconds": 20,
            "filename_template": "{anime_name}-Episode-{episode}",
            "ffmpeg_path": "",
            "user_agent": "TestAgent/1.0",
        }
        payload.update(overrides)
        path = self.root / "config.json"
        path.write_text(json.dumps(payload), encoding="utf-8")
        return path

    def test_project_config_is_valid(self):
        config = load_config(DEFAULT_CONFIG_PATH)
        self.assertEqual(config.download_dir, (DEFAULT_CONFIG_PATH.parent / "downloads").resolve())
        self.assertEqual(config.cache_dir, (DEFAULT_CONFIG_PATH.parent / "cache").resolve())
        self.assertEqual(config.filename_template, "{anime_name}-Episode-{episode}")
        self.assertEqual(config.preferred_source_order, (1, 4, 5, 2, 3, 6))
        self.assertFalse(config.download_latest_on_star)

    def test_relative_paths_resolve_from_the_config_directory(self):
        config = load_config(self.write_config())
        self.assertEqual(config.download_dir, (self.root / "media").resolve())
        self.assertEqual(config.cache_dir, (self.root / "cache").resolve())
        self.assertEqual(config.state_file, (self.root / "state" / "user.json").resolve())

    def test_absolute_and_tilde_paths_are_supported(self):
        absolute = self.root / "absolute-downloads"
        config = load_config(self.write_config(download_dir=str(absolute)))
        self.assertEqual(config.download_dir, absolute.resolve())

        config = load_config(self.write_config(download_dir="~/anime-test"))
        self.assertEqual(config.download_dir, Path("~/anime-test").expanduser().resolve())

    def test_missing_values_use_documented_defaults(self):
        path = self.root / "config.json"
        path.write_text("{}", encoding="utf-8")
        config = load_config(path)
        self.assertEqual(config.check_interval_minutes, 15)
        self.assertEqual(config.download_dir, (self.root / "downloads").resolve())
        self.assertEqual(config.filename_template, "{anime_name}-Episode-{episode}")

    def test_unknown_keys_are_rejected_instead_of_silently_ignored(self):
        path = self.write_config(download_path="./typo")
        with self.assertRaisesRegex(ConfigError, "Unknown config key"):
            load_config(path)

    def test_paths_must_be_strings(self):
        for key in ("download_dir", "cache_dir", "state_file"):
            with self.subTest(key=key):
                with self.assertRaisesRegex(ConfigError, key):
                    load_config(self.write_config(**{key: 42}))

    def test_interval_and_timeout_must_be_positive_numbers(self):
        for key in ("check_interval_minutes", "request_timeout_seconds"):
            for value in (0, -1, "fast", True, None):
                with self.subTest(key=key, value=value):
                    with self.assertRaises(ConfigError):
                        load_config(self.write_config(**{key: value}))

    def test_bool_setting_requires_a_real_boolean(self):
        with self.assertRaisesRegex(ConfigError, "true or false"):
            load_config(self.write_config(download_latest_on_star="yes"))

    def test_source_order_is_validated_and_deduplicated(self):
        config = load_config(self.write_config(preferred_source_order=[5, 4, 5, 2]))
        self.assertEqual(config.preferred_source_order, (5, 4, 2))
        for bad in ([], "4,5", [0], [-1], ["4"], [True]):
            with self.subTest(bad=bad):
                with self.assertRaises(ConfigError):
                    load_config(self.write_config(preferred_source_order=bad))

    def test_hls_concurrency_is_bounded(self):
        config = load_config(self.write_config(hls_download_concurrency=8))
        self.assertEqual(config.hls_download_concurrency, 8)
        for bad in (0, 17, -1, True, 1.5, "4"):
            with self.subTest(bad=bad):
                with self.assertRaisesRegex(ConfigError, "hls_download_concurrency"):
                    load_config(self.write_config(hls_download_concurrency=bad))

    def test_filename_template_needs_both_placeholders(self):
        for bad in (
            "",
            "{anime_name}",
            "{episode}",
            "{anime_name}-Episode",
            "{anime_name}-Episode-{episode}-{extra}",
            "{anime_name}/episode-{episode}",
            "{anime_name}-{episode:03d}",
            "{anime_name}-{episode!s}",
        ):
            with self.subTest(template=bad):
                with self.assertRaises(ConfigError):
                    load_config(self.write_config(filename_template=bad))

    def test_empty_template_tokens_are_rejected(self):
        path = self.root / "config.json"
        path.write_text("{", encoding="utf-8")
        with self.assertRaises(ConfigError):
            load_config(path)

    def test_missing_and_malformed_files_have_clear_errors(self):
        with self.assertRaisesRegex(ConfigError, "not found"):
            load_config(self.root / "missing.json")
        (self.root / "bad.json").write_text("{not json", encoding="utf-8")
        with self.assertRaisesRegex(ConfigError, "Could not read"):
            load_config(self.root / "bad.json")
        (self.root / "list.json").write_text("[]", encoding="utf-8")
        with self.assertRaisesRegex(ConfigError, "JSON object"):
            load_config(self.root / "list.json")

    def test_public_dict_omits_internal_paths(self):
        config = load_config(self.write_config())
        public = config.public_dict()
        self.assertIn("download_dir", public)
        self.assertIn("filename_template", public)
        self.assertNotIn("state_file", public)
        self.assertNotIn("ffmpeg_path", public)


if __name__ == "__main__":
    unittest.main()
