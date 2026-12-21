"""Download HLS or direct video media to a playable local MP4 file."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import time
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Callable
from urllib.parse import urljoin, urlsplit

import requests
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

from backend.anime_source import DEFAULT_USER_AGENT

ProgressCallback = Callable[[float | None, int, int | None], None]
_RETRYABLE_STATUS = {408, 425, 429, 500, 502, 503, 504, 522, 524}
_ATTRIBUTE_RE = re.compile(r'([A-Z0-9-]+)=("[^"]*"|[^,]*)')


class DownloadError(Exception):
    """Raised when a source cannot be downloaded or remuxed."""


@dataclass(frozen=True)
class DownloadResult:
    bytes_written: int


@dataclass(frozen=True)
class _Segment:
    url: str
    key_url: str | None
    iv: bytes | None
    init_url: str | None
    init_range: tuple[int, int] | None
    byte_range: tuple[int, int] | None


def _noop_progress(_fraction: float | None, _downloaded: int, _total: int | None) -> None:
    return None


def _media_headers(referer: str | None, user_agent: str) -> dict[str, str]:
    headers = {
        "User-Agent": user_agent,
        "Accept": "*/*",
    }
    if referer:
        headers["Referer"] = referer
    return headers


def _get_response(
    url: str,
    headers: dict[str, str],
    timeout: float,
    *,
    stream: bool = False,
    attempts: int = 3,
) -> requests.Response:
    last_error: Exception | None = None
    for attempt in range(attempts):
        try:
            response = requests.get(
                url,
                headers=headers,
                timeout=timeout,
                stream=stream,
            )
        except requests.RequestException as exc:
            last_error = exc
            if attempt + 1 < attempts:
                time.sleep(0.4 * (attempt + 1))
                continue
            raise DownloadError(f"Could not fetch {url}: {exc}") from exc

        if response.status_code in {200, 206}:
            return response

        status = response.status_code
        reason = response.reason
        response.close()
        if status in _RETRYABLE_STATUS and attempt + 1 < attempts:
            time.sleep(0.4 * (attempt + 1))
            continue
        raise DownloadError(f"HTTP {status} {reason} while fetching {url}")

    raise DownloadError(f"Could not fetch {url}: {last_error}")


def _get_bytes(
    url: str,
    headers: dict[str, str],
    timeout: float,
    byte_range: tuple[int, int] | None = None,
) -> bytes:
    request_headers = dict(headers)
    if byte_range is not None:
        request_headers["Range"] = f"bytes={byte_range[0]}-{byte_range[1]}"

    response = _get_response(url, request_headers, timeout)
    try:
        data = response.content
        if byte_range is not None and response.status_code == 200 and len(data) > byte_range[1] - byte_range[0]:
            # Some CDNs ignore Range; slicing still produces a valid segment.
            data = data[byte_range[0] : byte_range[1] + 1]
        return data
    finally:
        response.close()


def _get_playlist_text(
    url: str, headers: dict[str, str], timeout: float
) -> str:
    data = _get_bytes(url, headers, timeout)
    text = data.decode("utf-8-sig", errors="replace")
    if not text.lstrip().startswith("#EXTM3U"):
        content_type = ""
        try:
            response = requests.head(url, headers=headers, timeout=timeout, allow_redirects=True)
            content_type = response.headers.get("content-type", "")
        except requests.RequestException:
            pass
        raise DownloadError(
            f"Expected an HLS playlist at {url}, received {content_type or 'non-playlist data'}"
        )
    return text


def _parse_attribute_list(text: str) -> dict[str, str]:
    attributes: dict[str, str] = {}
    for match in _ATTRIBUTE_RE.finditer(text):
        value = match.group(2).strip()
        if len(value) >= 2 and value[0] == value[-1] == '"':
            value = value[1:-1]
        attributes[match.group(1)] = value
    return attributes


def _parse_iv(value: str) -> bytes:
    raw = value.strip()
    if raw.lower().startswith("0x"):
        raw = raw[2:]
    if not raw or len(raw) > 32:
        raise DownloadError(f"Invalid HLS AES IV: {value!r}")
    if len(raw) % 2:
        raw = "0" + raw
    try:
        parsed = bytes.fromhex(raw)
    except ValueError as exc:
        raise DownloadError(f"Invalid HLS AES IV: {value!r}") from exc
    return parsed.rjust(16, b"\x00")


def _parse_byterange(value: str) -> tuple[int, int | None]:
    raw = value.strip().strip('"')
    length_text, offset_text = (raw.split("@", 1) + [None])[:2]
    try:
        length = int(length_text)
        offset = int(offset_text) if offset_text is not None else None
    except ValueError as exc:
        raise DownloadError(f"Invalid HLS byte range: {value!r}") from exc
    if length <= 0 or (offset is not None and offset < 0):
        raise DownloadError(f"Invalid HLS byte range: {value!r}")
    return length, offset


def _apply_byte_range(
    url: str,
    spec: tuple[int, int | None] | None,
    cache: dict[str, int],
) -> tuple[int, int] | None:
    if spec is None:
        return None
    length, explicit_offset = spec
    offset = explicit_offset if explicit_offset is not None else cache.get(url, 0)
    cache[url] = offset + length
    return offset, offset + length - 1


def _parse_master_variants(text: str, base_url: str) -> list[tuple[int, str]]:
    lines = text.splitlines()
    variants: list[tuple[int, str]] = []
    index = 0
    while index < len(lines):
        line = lines[index].strip()
        if line.startswith("#EXT-X-STREAM-INF:"):
            attrs = _parse_attribute_list(line.split(":", 1)[1])
            try:
                bandwidth = int(attrs.get("BANDWIDTH") or attrs.get("AVERAGE-BANDWIDTH") or 0)
            except ValueError:
                bandwidth = 0
            index += 1
            while index < len(lines) and (
                not lines[index].strip() or lines[index].lstrip().startswith("#")
            ):
                index += 1
            if index < len(lines):
                variants.append((bandwidth, urljoin(base_url, lines[index].strip())))
        index += 1
    return variants


def _parse_media_playlist(text: str, base_url: str) -> list[_Segment]:
    media_sequence = 0
    current_key: tuple[str, bytes | None] | None = None
    current_init: tuple[str, tuple[int, int] | None] | None = None
    pending_range: tuple[int, int | None] | None = None
    range_cache: dict[str, int] = {}
    segments: list[_Segment] = []

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-MEDIA-SEQUENCE:"):
            try:
                media_sequence = int(line.split(":", 1)[1].strip())
            except ValueError as exc:
                raise DownloadError(f"Invalid HLS media sequence: {line!r}") from exc
            continue
        if line.startswith("#EXT-X-KEY:"):
            attrs = _parse_attribute_list(line.split(":", 1)[1])
            method = attrs.get("METHOD", "NONE").upper()
            if method == "NONE":
                current_key = None
            elif method == "AES-128":
                uri = attrs.get("URI")
                if not uri:
                    raise DownloadError("HLS AES-128 key is missing a URI")
                iv_attr = attrs.get("IV")
                current_key = (
                    urljoin(base_url, uri),
                    _parse_iv(iv_attr) if iv_attr else None,
                )
            else:
                raise DownloadError(
                    f"Unsupported HLS encryption method: {method}"
                )
            continue
        if line.startswith("#EXT-X-MAP:"):
            attrs = _parse_attribute_list(line.split(":", 1)[1])
            uri = attrs.get("URI")
            if not uri:
                raise DownloadError("HLS map is missing a URI")
            init_url = urljoin(base_url, uri)
            init_range = _apply_byte_range(
                init_url,
                _parse_byterange(attrs["BYTERANGE"]) if attrs.get("BYTERANGE") else None,
                range_cache,
            )
            current_init = (init_url, init_range)
            continue
        if line.startswith("#EXT-X-BYTERANGE:"):
            pending_range = _parse_byterange(line.split(":", 1)[1])
            continue
        if line.startswith("#"):
            continue

        segment_url = urljoin(base_url, line)
        segment_index = len(segments)
        iv = None
        key_url = None
        if current_key is not None:
            key_url, explicit_iv = current_key
            iv = explicit_iv or (media_sequence + segment_index).to_bytes(16, "big")

        segments.append(
            _Segment(
                url=segment_url,
                key_url=key_url,
                iv=iv,
                init_url=current_init[0] if current_init else None,
                init_range=current_init[1] if current_init else None,
                byte_range=_apply_byte_range(segment_url, pending_range, range_cache),
            )
        )
        pending_range = None

    if not segments:
        raise DownloadError("HLS media playlist contains no segments")
    return segments


def _fetch_media_playlist(
    url: str,
    headers: dict[str, str],
    timeout: float,
    *,
    depth: int = 0,
) -> tuple[str, str]:
    if depth > 3:
        raise DownloadError("HLS master playlist nesting is too deep")
    text = _get_playlist_text(url, headers, timeout)
    if "#EXT-X-STREAM-INF" in text:
        variants = sorted(
            _parse_master_variants(text, url), key=lambda item: item[0], reverse=True
        )
        if not variants:
            raise DownloadError("HLS master playlist has no variant streams")
        errors = []
        for _bandwidth, variant_url in variants:
            try:
                return _fetch_media_playlist(
                    variant_url, headers, timeout, depth=depth + 1
                )
            except DownloadError as exc:
                errors.append(str(exc))
        raise DownloadError(
            "No HLS variant could be loaded: " + "; ".join(errors)
        )
    if "#EXTINF" not in text:
        raise DownloadError("HLS playlist contains no media segments")
    return text, url


def _decrypt_aes128(data: bytes, key: bytes, iv: bytes) -> bytes:
    if len(key) != 16:
        raise DownloadError(f"HLS AES key must be 16 bytes, got {len(key)}")
    if len(iv) != 16:
        raise DownloadError("HLS AES IV must be 16 bytes")
    if not data or len(data) % 16:
        raise DownloadError("Encrypted HLS segment is not block-aligned")
    decryptor = Cipher(algorithms.AES(key), modes.CBC(iv)).decryptor()
    try:
        plain = decryptor.update(data) + decryptor.finalize()
    except Exception as exc:  # cryptography raises several backend-specific types
        raise DownloadError(f"Could not decrypt HLS segment: {exc}") from exc
    padding = plain[-1]
    if padding < 1 or padding > 16 or plain[-padding:] != bytes([padding]) * padding:
        raise DownloadError("HLS segment has invalid AES padding")
    return plain[:-padding]


def _fetch_hls_segment(
    segment: _Segment,
    key: bytes | None,
    headers: dict[str, str],
    timeout: float,
) -> bytes:
    data = _get_bytes(segment.url, headers, timeout, segment.byte_range)
    if segment.key_url:
        if key is None or segment.iv is None:
            raise DownloadError("Encrypted HLS segment is missing its key or IV")
        data = _decrypt_aes128(data, key, segment.iv)
    return data


def resolve_ffmpeg(configured_path: str = "") -> str:
    """Locate ffmpeg, using the configured value, PATH, or bundled binary."""
    if configured_path:
        expanded = Path(configured_path).expanduser()
        if expanded.is_file():
            return str(expanded)
        found = shutil.which(configured_path)
        if found:
            return found
        raise DownloadError(f"Configured ffmpeg_path was not found: {configured_path}")

    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception as exc:
        raise DownloadError(
            "ffmpeg was not found. Install imageio-ffmpeg or set 'ffmpeg_path' in config.json."
        ) from exc


def _remux_ts_to_mp4(
    ts_path: Path, mp4_path: Path, ffmpeg_path: str, timeout: float
) -> None:
    executable = resolve_ffmpeg(ffmpeg_path)
    command = [
        executable,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-i",
        str(ts_path),
        "-map",
        "0:v?",
        "-map",
        "0:a?",
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        str(mp4_path),
    ]
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise DownloadError(f"ffmpeg could not run: {exc}") from exc
    if result.returncode != 0 or not mp4_path.is_file() or mp4_path.stat().st_size == 0:
        detail = (result.stderr or result.stdout or "unknown ffmpeg error").strip()
        raise DownloadError(f"ffmpeg could not remux the HLS stream: {detail[-600:]}")


def _download_hls(
    url: str,
    destination: Path,
    *,
    headers: dict[str, str],
    timeout: float,
    ffmpeg_path: str,
    concurrency: int,
    progress_callback: ProgressCallback,
) -> DownloadResult:
    media_text, media_url = _fetch_media_playlist(url, headers, timeout)
    segments = _parse_media_playlist(media_text, media_url)
    destination.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(
        prefix=".animewatcher-", dir=str(destination.parent)
    ) as tmp_dir:
        ts_path = Path(tmp_dir) / "stream.ts"
        mp4_path = Path(tmp_dir) / "episode.mp4"
        key_cache: dict[str, bytes] = {}
        for segment in segments:
            if segment.key_url and segment.key_url not in key_cache:
                key_cache[segment.key_url] = _get_bytes(
                    segment.key_url, headers, timeout
                )
        active_init: tuple[str | None, tuple[int, int] | None] = (None, None)
        bytes_written = 0

        with ts_path.open("wb") as output:
            workers = max(1, min(int(concurrency), len(segments)))
            executor = ThreadPoolExecutor(
                max_workers=workers,
                thread_name_prefix="anime-hls",
            )
            pending: dict[int, Future[bytes]] = {}
            next_to_submit = 0
            window = workers * 2
            try:
                for index, segment in enumerate(segments):
                    while next_to_submit < len(segments) and len(pending) < window:
                        next_segment = segments[next_to_submit]
                        pending[next_to_submit] = executor.submit(
                            _fetch_hls_segment,
                            next_segment,
                            key_cache.get(next_segment.key_url),
                            headers,
                            timeout,
                        )
                        next_to_submit += 1

                    segment_data = pending.pop(index).result()
                    init_signature = (segment.init_url, segment.init_range)
                    if init_signature != active_init:
                        if segment.init_url:
                            init_data = _get_bytes(
                                segment.init_url,
                                headers,
                                timeout,
                                segment.init_range,
                            )
                            output.write(init_data)
                            bytes_written += len(init_data)
                        active_init = init_signature

                    output.write(segment_data)
                    bytes_written += len(segment_data)
                    progress_callback(
                        0.94 * (index + 1) / len(segments), bytes_written, None
                    )
            except Exception:
                for future in pending.values():
                    future.cancel()
                raise
            finally:
                executor.shutdown(wait=True, cancel_futures=True)

        progress_callback(0.96, bytes_written, None)
        _remux_ts_to_mp4(
            ts_path,
            mp4_path,
            ffmpeg_path,
            timeout=max(120.0, timeout * 4),
        )
        output_size = mp4_path.stat().st_size
        os.replace(mp4_path, destination)
        progress_callback(1.0, output_size, output_size)
        return DownloadResult(bytes_written=output_size)


def _download_direct(
    url: str,
    destination: Path,
    *,
    headers: dict[str, str],
    timeout: float,
    progress_callback: ProgressCallback,
) -> DownloadResult:
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        prefix=".animewatcher-", dir=str(destination.parent)
    ) as tmp_dir:
        part_path = Path(tmp_dir) / "download.part"
        bytes_written = 0
        try:
            response = _get_response(url, headers, timeout, stream=True)
            with response:
                content_type = response.headers.get("content-type", "").lower()
                if "text/html" in content_type or "application/json" in content_type:
                    raise DownloadError(
                        f"The media URL returned {content_type}, not video"
                    )
                try:
                    total = int(response.headers.get("Content-Length", ""))
                except ValueError:
                    total = None
                if total is not None and total <= 0:
                    total = None

                progress_callback(0.0, 0, total)
                with part_path.open("wb") as output:
                    try:
                        for chunk in response.iter_content(chunk_size=262144):
                            if not chunk:
                                continue
                            output.write(chunk)
                            bytes_written += len(chunk)
                            fraction = (
                                min(0.97, bytes_written / total * 0.97)
                                if total
                                else None
                            )
                            progress_callback(fraction, bytes_written, total)
                    except requests.RequestException as exc:
                        raise DownloadError(
                            f"Download interrupted: {exc}"
                        ) from exc
        except requests.RequestException as exc:
            raise DownloadError(f"Could not fetch {url}: {exc}") from exc

        if bytes_written == 0:
            raise DownloadError("The media server returned an empty file")
        if total is not None and bytes_written < total:
            raise DownloadError(
                f"Incomplete media download: got {bytes_written} of {total} bytes"
            )
        os.replace(part_path, destination)
        progress_callback(1.0, bytes_written, total or bytes_written)
        return DownloadResult(bytes_written=bytes_written)


def download_media(
    url: str,
    destination: Path | str,
    *,
    referer: str | None = None,
    timeout: float = 30,
    user_agent: str = DEFAULT_USER_AGENT,
    ffmpeg_path: str = "",
    hls_concurrency: int = 4,
    progress_callback: ProgressCallback | None = None,
) -> DownloadResult:
    """Download an HLS playlist or direct video URL into ``destination``.

    HLS is decrypted segment-by-segment when necessary and remuxed into MP4
    with ffmpeg. Files are written to temporary locations and atomically moved
    into place only after a complete download succeeds.
    """
    target = Path(destination)
    target.parent.mkdir(parents=True, exist_ok=True)
    headers = _media_headers(referer, user_agent)
    callback = progress_callback or _noop_progress
    path = urlsplit(url).path.lower()

    if path.endswith(".m3u8") or ".m3u8" in url.lower():
        return _download_hls(
            url,
            target,
            headers=headers,
            timeout=timeout,
            ffmpeg_path=ffmpeg_path,
            concurrency=hls_concurrency,
            progress_callback=callback,
        )
    return _download_direct(
        url,
        target,
        headers=headers,
        timeout=timeout,
        progress_callback=callback,
    )
