"""Shape detail-page data for the React watch page."""

from __future__ import annotations

from typing import Any

from backend.anime_source import (
    AnimeDetails,
    EpisodeCandidate,
    get_anime_id,
)


def find_episode_candidate(
    details: AnimeDetails, source_id: int, episode: int
) -> EpisodeCandidate | None:
    """Return the active listing for a source/episode pair."""
    matches = [
        candidate
        for candidate in details.episodes
        if candidate.source_id == source_id and candidate.number == episode
    ]
    return matches[-1] if matches else None


def build_anime_detail_payload(
    item: dict[str, Any],
    details: AnimeDetails,
    *,
    preferred_source_order: tuple[int, ...] | list[int],
    is_starred: bool,
) -> dict[str, Any]:
    """Build anime info, source choices, and per-source episode lists."""
    grouped: dict[int, dict[str, Any]] = {}
    for candidate in details.episodes:
        entry = grouped.setdefault(
            candidate.source_id,
            {
                "pane_id": candidate.pane_id,
                "episodes": {},
            },
        )
        # Match candidates_for_episode(): a later entry for the same source and
        # number wins (for example a finalized release over an earlier link).
        entry["episodes"][candidate.number] = candidate

    sources: list[dict[str, Any]] = []
    for source_id, entry in grouped.items():
        ordered_episodes = sorted(
            entry["episodes"].values(), key=lambda candidate: candidate.number
        )
        sources.append(
            {
                "source_id": source_id,
                "pane_id": entry["pane_id"],
                "name": details.source_names.get(source_id)
                or entry["pane_id"]
                or f"Source {source_id}",
                "badge": details.source_badges.get(source_id, ""),
                "episode_count": len(ordered_episodes),
                "latest_episode": ordered_episodes[-1].number,
                "episodes": [
                    {"number": candidate.number, "label": candidate.label}
                    for candidate in ordered_episodes
                ],
            }
        )

    by_source_id = {source["source_id"]: source for source in sources}
    latest = details.latest_episode
    default_source_id: int | None = None
    preferred_sources = [
        by_source_id[source_id]
        for source_id in preferred_source_order
        if source_id in by_source_id
    ]
    for source in preferred_sources:
        if source["episodes"]:
            default_source_id = source["source_id"]
            break
    if default_source_id is None:
        for source in sources:
            if source["episodes"]:
                default_source_id = source["source_id"]
                break
    if default_source_id is None:
        for source in preferred_sources:
            if any(episode["number"] == latest for episode in source["episodes"]):
                default_source_id = source["source_id"]
                break
    if default_source_id is None:
        for source in sources:
            if any(episode["number"] == latest for episode in source["episodes"]):
                default_source_id = source["source_id"]
                break
    if default_source_id is None and sources:
        default_source_id = sources[0]["source_id"]

    anime = {
        "anime_id": details.anime_id or get_anime_id(item.get("detail_url")),
        "title": item.get("title") or details.title,
        "detail_url": item.get("detail_url") or details.detail_url,
        "cover_url": item.get("cover_url") or details.cover_url or "",
        "source_domain": item.get("source_domain") or "",
        "update_day": item.get("update_day") or "",
        "listing_episode": item.get("episode") or "",
        "scraped_at": item.get("scraped_at"),
        "latest_episode": latest,
        "latest_label": details.latest_label or item.get("episode") or "",
        "description": details.description,
        "metadata": details.metadata,
        "is_starred": bool(is_starred),
    }
    return {
        "anime": anime,
        "sources": sources,
        "default_source_id": default_source_id,
        "related_animes": list(details.related_animes),
        "recommended_animes": list(details.recommended_animes),
    }
