import AnimeCard from "./AnimeCard.jsx";
import { getAnimeId } from "../lib/catalog.js";

export default function DaySection({
  group,
  dayIndex,
  starredIds,
  pendingStarIds,
  onToggleStar,
  onOpenAnime,
}) {
  const headingId = `day-heading-${dayIndex}`;
  const countLabel = `${group.items.length} ${
    group.items.length === 1 ? "title" : "titles"
  }`;

  return (
    <section className="day-section" aria-labelledby={headingId}>
      <header className="day-header">
        <span className="day-index" aria-hidden="true">
          {String(dayIndex + 1).padStart(2, "0")}
        </span>
        <h2 className="day-title" id={headingId}>
          <span>{group.main}</span>
          {group.weekday && (
            <span className="day-weekday" lang="ja">
              {group.weekday}
            </span>
          )}
        </h2>
        <span className="day-count">{countLabel}</span>
      </header>

      <div className="anime-grid">
        {group.items.map((item, index) => {
          const animeId = getAnimeId(item.detail_url);
          return (
            <AnimeCard
              key={item.detail_url}
              item={item}
              priority={dayIndex === 0 && index < 6}
              starred={starredIds?.has(animeId) ?? false}
              starBusy={pendingStarIds?.has(animeId) ?? false}
              onToggleStar={onToggleStar}
              onOpenAnime={onOpenAnime}
            />
          );
        })}
      </div>
    </section>
  );
}
