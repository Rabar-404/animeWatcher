"""Signed same-origin proxy for upstream video streams and HLS playlists."""

from __future__ import annotations

import hashlib
import hmac
import mimetypes
import re
import secrets
from typing import Any
from urllib.parse import quote, urljoin, urlsplit

import requests

_PROXY_PATH = "/api/stream/proxy"
_URI_ATTRIBUTE_RE = re.compile(r'URI="([^"]+)"')
_MAX_PLAYLIST_BYTES = 4 * 1024 * 1024


class StreamProxyError(Exception):
    """The upstream media request failed or returned an unusable response."""


def _valid_http_url(value: Any) -> bool:
    if not isinstance(value, str) or not value.strip():
        return False
    try:
        parsed = urlsplit(value)
    except ValueError:
        return False
    return parsed.scheme.lower() in {"http", "https"} and bool(parsed.netloc)


class StreamProxy:
    """Create tamper-proof proxy URLs and fetch their upstream media."""

    def __init__(
        self,
        *,
        user_agent: str,
        timeout: float = 30.0,
        secret: bytes | None = None,
    ):
        self.user_agent = user_agent
        self.timeout = float(timeout)
        self.secret = secret or secrets.token_bytes(32)

    def _signature(self, url: str, referer: str, session_id: str = "") -> str:
        message = f"{url}\n{referer}\n{session_id}".encode("utf-8")
        return hmac.new(self.secret, message, hashlib.sha256).hexdigest()

    def build_url(self, url: str, referer: str = "", session_id: str = "") -> str:
        """Return a signed same-origin proxy URL for one upstream resource."""
        if not _valid_http_url(url):
            raise StreamProxyError("The upstream video URL is not HTTP(S)")
        referer = referer if isinstance(referer, str) else ""
        session_id = session_id if isinstance(session_id, str) else ""
        signature = self._signature(url, referer, session_id)
        return (
            f"{_PROXY_PATH}?url={quote(url, safe='')}"
            f"&ref={quote(referer, safe='')}&sid={quote(session_id, safe='')}"
            f"&sig={signature}"
        )

    def verify(
        self,
        url: str,
        referer: str,
        signature: str,
        session_id: str = "",
    ) -> bool:
        if not _valid_http_url(url) or not isinstance(signature, str):
            return False
        expected = self._signature(
            url,
            referer if isinstance(referer, str) else "",
            session_id if isinstance(session_id, str) else "",
        )
        return hmac.compare_digest(expected, signature)

    def open(
        self,
        url: str,
        referer: str = "",
        *,
        range_header: str | None = None,
        method: str = "GET",
    ) -> requests.Response:
        """Open an upstream media resource with the correct player headers."""
        if not _valid_http_url(url):
            raise StreamProxyError("The upstream video URL is not HTTP(S)")
        headers = {
            "User-Agent": self.user_agent,
            "Accept": "*/*",
            "Accept-Encoding": "identity",
        }
        if referer:
            headers["Referer"] = referer
        if range_header:
            headers["Range"] = range_header
        try:
            response = requests.request(
                method,
                url,
                headers=headers,
                timeout=self.timeout,
                stream=True,
                allow_redirects=True,
            )
        except requests.RequestException as exc:
            raise StreamProxyError(f"Could not reach the video server: {exc}") from exc
        if response.status_code >= 400:
            status = response.status_code
            response.close()
            raise StreamProxyError(
                f"The video server returned HTTP {status}"
            )
        return response

    @staticmethod
    def is_playlist(response: requests.Response, url: str) -> bool:
        content_type = response.headers.get("Content-Type", "").lower()
        path = urlsplit(response.url or url).path.lower()
        return (
            "mpegurl" in content_type
            or path.endswith(".m3u8")
            or path.endswith(".m3u")
        )

    @staticmethod
    def is_playlist_url(url: str) -> bool:
        path = urlsplit(str(url or "")).path.lower()
        return path.endswith(".m3u8") or path.endswith(".m3u")

    @staticmethod
    def content_type(response: requests.Response, url: str) -> str:
        header = response.headers.get("Content-Type", "").split(";")[0].strip()
        if header:
            return header
        guessed = mimetypes.guess_type(urlsplit(url).path)[0]
        return guessed or "application/octet-stream"

    def read_playlist_source(self, response: requests.Response) -> str:
        """Read the raw text of an HLS playlist with a size guard."""
        chunks: list[bytes] = []
        total = 0
        try:
            for chunk in response.iter_content(chunk_size=32 * 1024):
                if not chunk:
                    continue
                total += len(chunk)
                if total > _MAX_PLAYLIST_BYTES:
                    raise StreamProxyError("The HLS playlist is unexpectedly large")
                chunks.append(chunk)
        except requests.RequestException as exc:
                raise StreamProxyError(
                    f"Could not read the HLS playlist: {exc}"
                ) from exc
        return b"".join(chunks).decode("utf-8", errors="replace")

    def rewrite_playlist(
        self,
        text: str,
        *,
        base_url: str,
        referer: str = "",
        session_id: str = "",
    ) -> str:
        """Rewrite every resource URI in an HLS playlist through the proxy."""
        lines: list[str] = []
        for raw_line in text.splitlines():
            line = raw_line.strip()
            if not line:
                lines.append("")
                continue
            if line.startswith("#"):
                if 'URI="' in line:
                    line = _URI_ATTRIBUTE_RE.sub(
                        lambda match: 'URI="'
                        + self.build_url(
                            urljoin(base_url, match.group(1)),
                            referer,
                            session_id,
                        )
                        + '"',
                        line,
                    )
                lines.append(line)
                continue
            lines.append(
                self.build_url(urljoin(base_url, line), referer, session_id)
            )
        return "\n".join(lines) + "\n"

    def read_playlist(
        self,
        response: requests.Response,
        *,
        base_url: str,
        referer: str = "",
        session_id: str = "",
    ) -> str:
        """Read an HLS playlist and rewrite every resource URI through the proxy."""
        return self.rewrite_playlist(
            self.read_playlist_source(response),
            base_url=base_url,
            referer=referer,
            session_id=session_id,
        )
