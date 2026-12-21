import { ArrowUpRight } from "lucide-react";
import {
  classifyEpisode,
  displayEpisode,
  getAnimeId,
} from "../lib/catalog.js";
import Poster from "./Poster.jsx";
import StarToggle from "./StarToggle.jsx";

export default function AnimeCard({
  item,
  priority = false,
  starred = false,
  starBusy = false,
  onToggleStar,
  onOpenAnime,
  meta = "",
}) {
  const episode = displayEpisode(item.episode) || "—";
  const kind = classifyEpisode(item.episode);
  const animeId = getAnimeId(item.detail_url);
  const internalUrl = animeId ? `/anime/${animeId}` : item.detail_url;

  return (
    <article className={`anime-card${starred ? " is-starred" : ""}`}>
      <a
        className="anime-card__link"
        href={internalUrl}
        aria-label={
          animeId
            ? `${item.title} — ${episode}. View anime details`
            : `${item.title} — ${episode}. Open detail page (opens in a new tab)`
        }
        {...(animeId
          ? {
              onClick: (event) => {
                if (
                  onOpenAnime &&
                  event.button === 0 &&
                  !event.metaKey &&
                  !event.ctrlKey &&
                  !event.shiftKey &&
                  !event.altKey
                ) {
                  event.preventDefault();
                  onOpenAnime(animeId);
                }
              },
            }
          : { target: "_blank", rel: "noopener noreferrer" })}
      >
        <div className="anime-card__visual">
          <Poster
            item={item}
            alt={`${item.title} cover`}
            loading={priority ? "eager" : "lazy"}
            priority={priority}
          />
          <span className={`episode-badge episode-badge--${kind}`}>
            {episode}
          </span>
          <span className="card-open" aria-hidden="true">
            <ArrowUpRight size={17} />
          </span>
        </div>
        <div className="anime-card__body">
          {animeId && <p className="anime-card__id">No. {animeId}</p>}
          <h3 className="anime-card__title">{item.title}</h3>
          {meta && <p className="anime-card__meta">{meta}</p>}
        </div>
      </a>
      <StarToggle
        title={item.title}
        starred={starred}
        busy={starBusy}
        onToggle={() => onToggleStar?.(item)}
      />
    </article>
  );
}
