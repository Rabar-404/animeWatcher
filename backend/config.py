"""Configuration loading and validation for animeWatcher."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from string import Formatter
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BACKEND_ROOT = Path(__file__).resolve().parent
DEFAULT_CONFIG_PATH = BACKEND_ROOT / "config.json"

DEFAULT_CONFIG: dict[str, Any] = {
    "download_dir": "./downloads",
    "cache_dir": "./cache",
    "state_file": "./data/user_state.json",
    "check_interval_minutes": 15,
    "download_latest_on_star": False,
    "preferred_source_order": [1, 4, 5, 2, 3, 6],
    "request_timeout_seconds": 30,
    "hls_download_concurrency": 4,
    "filename_template": "{anime_name}-Episode-{episode}",
    "ffmpeg_path": "",
    "user_agent": "animeWatcher/1.1 (Scrapy + React anime tracker)",
}


class ConfigError(ValueError):
    """Raised when config.json is missing a required value or is malformed."""


@dataclass(frozen=True)
class AppConfig:
    download_dir: Path
    cache_dir: Path
    state_file: Path
    check_interval_minutes: float
    download_latest_on_star: bool
    preferred_source_order: tuple[int, ...]
    request_timeout_seconds: float
    hls_download_concurrency: int
    filename_template: str
    ffmpeg_path: str
    user_agent: str

    def public_dict(self) -> dict[str, Any]:
        """Settings that are safe and useful to show in the frontend."""
        return {
            "download_dir": str(self.download_dir),
            "cache_dir": str(self.cache_dir),
            "check_interval_minutes": self.check_interval_minutes,
            "download_latest_on_star": self.download_latest_on_star,
            "preferred_source_order": list(self.preferred_source_order),
            "request_timeout_seconds": self.request_timeout_seconds,
            "hls_download_concurrency": self.hls_download_concurrency,
            "filename_template": self.filename_template,
        }


def _as_positive_number(key: str, value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ConfigError(f"{key!r} must be a number")
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        raise ConfigError(f"{key!r} must be greater than zero")
    return number


def _resolve_path(value: str, base_dir: Path) -> Path:
    candidate = Path(value).expanduser()
    if not candidate.is_absolute():
        candidate = base_dir / candidate
    return candidate.resolve()


def _validate_template(template: Any) -> str:
    if not isinstance(template, str) or not template.strip():
        raise ConfigError("'filename_template' must be a non-empty string")
    if any(char in template for char in ("/", "\\", "\x00")):
        raise ConfigError("'filename_template' must not contain path separators")

    try:
        parsed = list(Formatter().parse(template))
    except ValueError as exc:
        raise ConfigError(f"'filename_template' is not valid: {exc}") from exc

    fields = []
    for _, field_name, format_spec, conversion in parsed:
        if field_name is None:
            continue
        if format_spec or conversion:
            raise ConfigError(
                "'filename_template' only supports the plain {anime_name} and {episode} placeholders"
            )
        fields.append(field_name)

    if sorted(fields) != ["anime_name", "episode"]:
        raise ConfigError(
            "'filename_template' must contain each of {anime_name} and {episode} exactly once"
        )
    return template


def _validate_source_order(value: Any) -> tuple[int, ...]:
    if not isinstance(value, list) or not value:
        raise ConfigError("'preferred_source_order' must be a non-empty list of source IDs")
    result: list[int] = []
    for source_id in value:
        if isinstance(source_id, bool) or not isinstance(source_id, int) or source_id <= 0:
            raise ConfigError(
                "'preferred_source_order' entries must be positive integers"
            )
        if source_id not in result:
            result.append(source_id)
    return tuple(result)


def _validate_hls_concurrency(value: Any) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ConfigError("'hls_download_concurrency' must be an integer")
    if not 1 <= value <= 16:
        raise ConfigError("'hls_download_concurrency' must be between 1 and 16")
    return value


def load_config(path: Path | str = DEFAULT_CONFIG_PATH) -> AppConfig:
    """Load config.json, validate it, and resolve paths relative to that file."""
    config_path = Path(path).expanduser().resolve()
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ConfigError(f"Config file not found: {config_path}") from exc
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ConfigError(f"Could not read config file {config_path}: {exc}") from exc

    if not isinstance(raw, dict):
        raise ConfigError("config.json must contain a JSON object")
    unknown = sorted(set(raw) - set(DEFAULT_CONFIG))
    if unknown:
        raise ConfigError(f"Unknown config key(s): {', '.join(unknown)}")
    values = {**DEFAULT_CONFIG, **raw}
    base_dir = config_path.parent

    for key in ("download_dir", "cache_dir", "state_file"):
        if not isinstance(values[key], str) or not values[key].strip():
            raise ConfigError(f"{key!r} must be a non-empty path string")

    download_latest = values["download_latest_on_star"]
    if not isinstance(download_latest, bool):
        raise ConfigError("'download_latest_on_star' must be true or false")

    ffmpeg_path = values["ffmpeg_path"]
    if not isinstance(ffmpeg_path, str):
        raise ConfigError("'ffmpeg_path' must be a string (empty means auto-detect)")

    user_agent = values["user_agent"]
    if not isinstance(user_agent, str) or not user_agent.strip():
        raise ConfigError("'user_agent' must be a non-empty string")

    return AppConfig(
        download_dir=_resolve_path(values["download_dir"], base_dir),
        cache_dir=_resolve_path(values["cache_dir"], base_dir),
        state_file=_resolve_path(values["state_file"], base_dir),
        check_interval_minutes=_as_positive_number(
            "check_interval_minutes", values["check_interval_minutes"]
        ),
        download_latest_on_star=download_latest,
        preferred_source_order=_validate_source_order(
            values["preferred_source_order"]
        ),
        request_timeout_seconds=_as_positive_number(
            "request_timeout_seconds", values["request_timeout_seconds"]
        ),
        hls_download_concurrency=_validate_hls_concurrency(
            values["hls_download_concurrency"]
        ),
        filename_template=_validate_template(values["filename_template"]),
        ffmpeg_path=ffmpeg_path.strip(),
        user_agent=user_agent.strip(),
    )


def config_warnings(config: AppConfig) -> list[str]:
    """Return non-fatal warnings shown in logs when configuration looks unusual."""
    warnings = []
    if config.download_dir.exists() and not config.download_dir.is_dir():
        warnings.append(
            f"download_dir exists but is not a directory: {config.download_dir}"
        )
    return warnings
