import { ArrowDown } from "lucide-react";
import { formatTimestamp } from "../lib/catalog.js";
import Poster from "./Poster.jsx";

export default function Hero({ items, meta }) {
  const featured = items.filter((item) => item.cover_url).slice(0, 3);
  const snapshot = formatTimestamp(meta.scraped_at);
  const posters = [
    { item: featured[1] || featured[0], className: "hero-poster--back", priority: false },
    { item: featured[0], className: "hero-poster--front", priority: true },
    { item: featured[2] || featured[0], className: "hero-poster--right", priority: false },
  ].filter(({ item }) => item);

  return (
    <section className="hero" aria-labelledby="hero-heading">
      <div className="hero-copy">
        <p className="hero-eyebrow">
          <span className="hero-eyebrow-dot" aria-hidden="true" />
          <span lang="zh-Hans-CN">一周更新</span>
          <span className="hero-eyebrow-slash" aria-hidden="true">
            /
          </span>
          Weekly anime index
        </p>

        <h1 id="hero-heading">
          This week,
          <br />
          <em>in motion.</em>
        </h1>

        <p className="hero-lede">
          Every series and premiere currently listed in the{" "}
          <span lang="zh-Hans-CN">一周更新</span> tab — a complete, cover-to-episode
          index of what just landed.
        </p>

        <dl className="hero-stats">
          <div>
            <dt>Listings</dt>
            <dd>{meta.count}</dd>
          </div>
          <div>
            <dt>Update days</dt>
            <dd>{String(meta.day_count).padStart(2, "0")}</dd>
          </div>
          <div className="hero-stats__snapshot">
            <dt>Latest snapshot</dt>
            <dd aria-label={snapshot.full}>
              <span>{snapshot.date}</span>
              <small>
                {snapshot.time}
                {snapshot.zone ? ` ${snapshot.zone}` : ""}
              </small>
            </dd>
          </div>
        </dl>

        <a className="hero-jump" href="#catalog">
          Browse the index
          <ArrowDown size={16} aria-hidden="true" />
        </a>
      </div>

      <div className="hero-art" aria-hidden="true">
        <div className="hero-art__halo" />
        <div className="hero-art__pattern" />
        {posters.map(({ item, className, priority }) => (
          <div className={`hero-poster ${className}`} key={className}>
            <Poster
              item={item}
              alt=""
              loading="eager"
              priority={priority}
            />
          </div>
        ))}
        <div className="hero-sticker">
          <span>Fresh this week</span>
          <strong>{meta.count}</strong>
          <span>
            titles · {meta.day_count} days
          </span>
        </div>
      </div>
    </section>
  );
}

