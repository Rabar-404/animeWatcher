"""Temporary progressive disk cache for online playback sessions."""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import shutil
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from backend.stream_proxy import StreamProxy

_SESSION_RE = re.compile(r"^[0-9a-f]{32}$")


class StreamCacheError(Exception):
    """A stream resource could not be cached or read."""


@dataclass(frozen=True)
class PlaylistCacheResult:
    text: str
    base_url: str


@dataclass(frozen=True)
class CachedBinary:
    path: Path
    content_type: str
    total_size: int
    final_url: str


class ProgressiveDownload:
    """Shared state for one upstream file being cached while it is streamed."""

    def __init__(
        self,
        *,
        session_id: str,
        key: str,
        temp_path: Path,
        final_path: Path,
    ):
        self.session_id = session_id
        self.key = key
        self.temp_path = temp_path
        self.final_path = final_path
        self.condition = threading.Condition()
        self.headers_ready = False
        self.content_type = "application/octet-stream"
        self.total_size: int | None = None
        self.final_url = ""
        self.downloaded = 0
        self.complete = False
        self.error: str | None = None

    def wait_for_headers(self, timeout: float) -> dict[str, object]:
        with self.condition:
            ready = self.condition.wait_for(
                lambda: self.headers_ready or self.error is not None,
                timeout=timeout,
            )
            if self.error:
                raise StreamCacheError(self.error)
            if not ready or not self.headers_ready:
                raise StreamCacheError("Timed out waiting for the upstream video")
            return {
                "content_type": self.content_type,
                "total_size": self.total_size,
                "complete": self.complete,
                "path": self.final_path if self.complete else self.temp_path,
            }

    def iter_range(self, start: int, end: int | None = None, timeout: float = 30.0):
        """Yield bytes from ``start`` while the background cache keeps growing."""
        with self.condition:
            self.condition.wait_for(
                lambda: self.headers_ready or self.error is not None,
                timeout=timeout,
            )
            if self.error and not self.headers_ready:
                return
            candidates = (
                (self.final_path, self.temp_path)
                if self.complete
                else (self.temp_path, self.final_path)
            )
        handle = None
        for candidate in candidates:
            try:
                handle = candidate.open("rb")
                break
            except FileNotFoundError:
                continue
            except OSError:
                return
        if handle is None:
            return
        try:
            offset = start
            while True:
                with self.condition:
                    has_progress = self.condition.wait_for(
                        lambda: self.downloaded > offset
                        or self.complete
                        or self.error is not None,
                        timeout=timeout,
                    )
                    downloaded = self.downloaded
                    complete = self.complete
                    failed = self.error is not None
                if not has_progress:
                    return
                limit = downloaded if end is None else min(downloaded, end + 1)
                if offset < limit:
                    handle.seek(offset)
                    chunk = handle.read(min(64 * 1024, limit - offset))
                    if not chunk:
                        if complete or failed:
                            return
                        continue
                    offset += len(chunk)
                    yield chunk
                    if end is not None and offset > end:
                        return
                    continue
                if complete or failed:
                    return
        finally:
            handle.close()


class StreamCache:
    """Session-scoped temporary cache for playlists and progressive binary streams."""

    def __init__(
        self,
        root: Path | str,
        proxy: StreamProxy,
        *,
        playlist_ttl_seconds: float = 300.0,
        session_ttl_seconds: float = 3600.0,
    ):
        self.root = Path(root)
        self.sessions_dir = self.root / "sessions"
        self.proxy = proxy
        self.playlist_ttl_seconds = float(playlist_ttl_seconds)
        self.session_ttl_seconds = float(session_ttl_seconds)
        self._lock = threading.RLock()
        self._sessions: dict[str, dict[str, float]] = {}
        self._downloads: dict[tuple[str, str], ProgressiveDownload] = {}
        self._playlist_locks: dict[tuple[str, str], threading.Lock] = {}

        # Playback cache is temporary: never reuse entries from a previous run.
        shutil.rmtree(self.sessions_dir, ignore_errors=True)
        shutil.rmtree(self.root / "streams", ignore_errors=True)
        self.sessions_dir.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _valid_session_id(session_id: object) -> bool:
        return isinstance(session_id, str) and bool(
            _SESSION_RE.fullmatch(session_id)
        )

    @staticmethod
    def _key(url: str) -> str:
        return hashlib.sha256(url.encode("utf-8")).hexdigest()

    def _paths(self, session_id: str, key: str) -> tuple[Path, Path, Path]:
        folder = self.sessions_dir / session_id
        return (
            folder / f"{key}.bin",
            folder / f"{key}.part",
            folder / f"{key}.json",
        )

    def _session_active_locked(self, session_id: str) -> bool:
        return session_id in self._sessions

    def _touch_session_locked(self, session_id: str) -> bool:
        entry = self._sessions.get(session_id)
        if entry is None:
            return False
        entry["last_access"] = time.monotonic()
        return True

    def _get_active_session(self, session_id: str) -> None:
        if not self._valid_session_id(session_id):
            raise StreamCacheError("Invalid playback cache session")
        with self._lock:
            if not self._touch_session_locked(session_id):
                raise StreamCacheError("The playback cache session has ended")

    def _session_active(self, session_id: str) -> bool:
        with self._lock:
            return self._session_active_locked(session_id)

    def create_session(self) -> str:
        """Create a fresh temporary cache session for one playing video."""
        with self._lock:
            now = time.monotonic()
            active_download_sessions = {
                session_id for session_id, _key in self._downloads
            }
            expired = [
                session_id
                for session_id, entry in self._sessions.items()
                if now - entry["last_access"] > self.session_ttl_seconds
                and session_id not in active_download_sessions
            ]
        for session_id in expired:
            self.release_session(session_id)

        with self._lock:
            session_id = secrets.token_hex(16)
            while session_id in self._sessions:
                session_id = secrets.token_hex(16)
            self._sessions[session_id] = {"last_access": time.monotonic()}
            try:
                (self.sessions_dir / session_id).mkdir(
                    parents=True, exist_ok=True
                )
            except OSError as exc:
                self._sessions.pop(session_id, None)
                raise StreamCacheError(
                    f"Could not create the playback cache folder: {exc}"
                ) from exc
            return session_id

    def release_session(self, session_id: str) -> bool:
        """Delete every cached file for one session and cancel its downloaders."""
        if not self._valid_session_id(session_id):
            return False
        states: list[ProgressiveDownload] = []
        with self._lock:
            entry = self._sessions.pop(session_id, None)
            for state_key, state in list(self._downloads.items()):
                if state_key[0] == session_id:
                    self._downloads.pop(state_key, None)
                    states.append(state)
            for lock_key in list(self._playlist_locks):
                if lock_key[0] == session_id:
                    self._playlist_locks.pop(lock_key, None)

        for state in states:
            with state.condition:
                if state.error is None:
                    state.error = "Playback cache session ended"
                state.condition.notify_all()

        session_path = self.sessions_dir / session_id
        existed = entry is not None or session_path.exists()
        try:
            resolved_root = self.sessions_dir.resolve()
            resolved_path = session_path.resolve()
            resolved_path.relative_to(resolved_root)
            if resolved_path != resolved_root:
                shutil.rmtree(resolved_path, ignore_errors=True)
        except (OSError, ValueError):
            pass
        return existed

    @staticmethod
    def _read_meta(path: Path) -> dict[str, object] | None:
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            return None
        return raw if isinstance(raw, dict) else None

    @staticmethod
    def _write_json_atomic(path: Path, payload: dict[str, object]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(path.name + ".tmp")
        temporary.write_text(
            json.dumps(payload, ensure_ascii=False), encoding="utf-8"
        )
        os.replace(temporary, path)

    def _playlist_lock(self, session_id: str, key: str) -> threading.Lock:
        lock_key = (session_id, key)
        with self._lock:
            lock = self._playlist_locks.get(lock_key)
            if lock is None:
                lock = threading.Lock()
                self._playlist_locks[lock_key] = lock
            return lock

    def _cached_playlist(
        self, session_id: str, key: str, url: str
    ) -> tuple[str, str, float] | None:
        data_path, _temp_path, meta_path = self._paths(session_id, key)
        meta = self._read_meta(meta_path)
        if (
            not meta
            or meta.get("kind") != "playlist"
            or meta.get("url") != url
            or not data_path.is_file()
        ):
            return None
        try:
            text = data_path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            return None
        return (
            text,
            str(meta.get("final_url") or url),
            float(meta.get("cached_at") or 0),
        )

    def get_playlist(
        self, url: str, referer: str, session_id: str
    ) -> PlaylistCacheResult:
        self._get_active_session(session_id)
        key = self._key(url)
        with self._playlist_lock(session_id, key):
            if not self._session_active(session_id):
                raise StreamCacheError("The playback cache session has ended")
            cached = self._cached_playlist(session_id, key, url)
            now = time.time()
            if cached and now - cached[2] < self.playlist_ttl_seconds:
                return PlaylistCacheResult(text=cached[0], base_url=cached[1])

            response = None
            try:
                response = self.proxy.open(url, referer, method="GET")
                if not self.proxy.is_playlist(response, url):
                    raise StreamCacheError(
                        "The upstream server did not return an HLS playlist"
                    )
                text = self.proxy.read_playlist_source(response)
                base_url = response.url or url
                content_type = self.proxy.content_type(response, base_url)
            except Exception:
                # A stale cached VOD playlist is still better than a blank player.
                if cached and self._session_active(session_id):
                    return PlaylistCacheResult(text=cached[0], base_url=cached[1])
                raise
            finally:
                if response is not None:
                    response.close()

            if not self._session_active(session_id):
                raise StreamCacheError("The playback cache session has ended")

            data_path, _temp_path, meta_path = self._paths(session_id, key)
            data_path.parent.mkdir(parents=True, exist_ok=True)
            temporary = data_path.with_name(data_path.name + ".tmp")
            temporary.write_text(text, encoding="utf-8")
            os.replace(temporary, data_path)
            self._write_json_atomic(
                meta_path,
                {
                    "kind": "playlist",
                    "url": url,
                    "final_url": base_url,
                    "content_type": content_type,
                    "cached_at": time.time(),
                },
            )
            return PlaylistCacheResult(text=text, base_url=base_url)

    def is_cached_playlist(self, url: str, session_id: str) -> bool:
        if not self._valid_session_id(session_id):
            return False
        with self._lock:
            if session_id not in self._sessions:
                return False
        meta = self._read_meta(self._paths(session_id, self._key(url))[2])
        return bool(meta and meta.get("kind") == "playlist")

    def _complete_binary(
        self, session_id: str, key: str, url: str
    ) -> CachedBinary | None:
        data_path, _temp_path, meta_path = self._paths(session_id, key)
        meta = self._read_meta(meta_path)
        if (
            not meta
            or meta.get("kind") != "binary"
            or meta.get("url") != url
            or not data_path.is_file()
        ):
            return None
        try:
            size = data_path.stat().st_size
        except OSError:
            return None
        expected_size = meta.get("total_size")
        if not isinstance(expected_size, int) or expected_size != size:
            return None
        return CachedBinary(
            path=data_path,
            content_type=str(
                meta.get("content_type") or "application/octet-stream"
            ),
            total_size=size,
            final_url=str(meta.get("final_url") or url),
        )

    def get_binary(
        self, url: str, referer: str, session_id: str
    ) -> CachedBinary | ProgressiveDownload:
        self._get_active_session(session_id)
        key = self._key(url)
        state_key = (session_id, key)
        with self._lock:
            if not self._session_active_locked(session_id):
                raise StreamCacheError("The playback cache session has ended")
            cached = self._complete_binary(session_id, key, url)
            if cached is not None:
                return cached
            state = self._downloads.get(state_key)
            if state is not None and state.error is None:
                return state
            if state is not None:
                self._downloads.pop(state_key, None)
            data_path, temp_path, _meta_path = self._paths(session_id, key)
            state = ProgressiveDownload(
                session_id=session_id,
                key=key,
                temp_path=temp_path,
                final_path=data_path,
            )
            self._downloads[state_key] = state
            worker = threading.Thread(
                target=self._download_worker,
                args=(url, referer, state, session_id),
                name=f"stream-cache-{key[:8]}",
                daemon=True,
            )
            worker.start()
            return state

    def _download_worker(
        self,
        url: str,
        referer: str,
        state: ProgressiveDownload,
        session_id: str,
    ) -> None:
        response = None
        file_handle = None
        state_key = (session_id, state.key)
        try:
            if not self._session_active(session_id):
                raise StreamCacheError("Playback cache session ended")
            response = self.proxy.open(url, referer, method="GET")
            if not self._session_active(session_id):
                raise StreamCacheError("Playback cache session ended")
            raw_length = response.headers.get("Content-Length", "")
            total_size = int(raw_length) if raw_length.isdigit() else None
            content_type = self.proxy.content_type(response, response.url or url)
            final_url = response.url or url
            state.temp_path.parent.mkdir(parents=True, exist_ok=True)
            file_handle = state.temp_path.open("wb")
            with state.condition:
                state.content_type = content_type
                state.total_size = total_size
                state.final_url = final_url
                state.headers_ready = True
                state.condition.notify_all()

            downloaded = 0
            for chunk in response.iter_content(chunk_size=64 * 1024):
                if not chunk:
                    continue
                if not self._session_active(session_id):
                    raise StreamCacheError("Playback cache session ended")
                file_handle.write(chunk)
                file_handle.flush()
                downloaded += len(chunk)
                with state.condition:
                    state.downloaded = downloaded
                    state.condition.notify_all()
            file_handle.close()
            file_handle = None

            if total_size is not None and downloaded != total_size:
                raise StreamCacheError(
                    f"Upstream stream ended early ({downloaded} of {total_size} bytes)"
                )
            if not self._session_active(session_id):
                raise StreamCacheError("Playback cache session ended")
            os.replace(state.temp_path, state.final_path)
            _data_path, _temp_path, meta_path = self._paths(
                session_id, state.key
            )
            self._write_json_atomic(
                meta_path,
                {
                    "kind": "binary",
                    "url": url,
                    "final_url": final_url,
                    "content_type": content_type,
                    "total_size": downloaded,
                    "cached_at": time.time(),
                },
            )
            with state.condition:
                state.total_size = downloaded
                state.downloaded = downloaded
                state.complete = True
                state.condition.notify_all()
        except Exception as exc:
            with state.condition:
                state.error = str(exc) or exc.__class__.__name__
                state.condition.notify_all()
        finally:
            if file_handle is not None:
                try:
                    file_handle.close()
                except OSError:
                    pass
            if response is not None:
                response.close()
            with self._lock:
                if self._downloads.get(state_key) is state:
                    del self._downloads[state_key]
