import { useState } from "react";
import { posterHue, posterInitials } from "../lib/catalog.js";

export default function Poster({
  item,
  alt,
  loading = "lazy",
  priority = false,
}) {
  const [failedSource, setFailedSource] = useState(null);
  const decorative = alt === "";
  const failed = !item.cover_url || failedSource === item.cover_url;

  if (failed) {
    return (
      <div
        className="poster poster--fallback"
        style={{ "--poster-hue": posterHue(item.title) }}
        {...(decorative
          ? { "aria-hidden": "true" }
          : {
              role: "img",
              "aria-label": alt || `${item.title} cover unavailable`,
            })}
      >
        <span className="poster__fallback-mark">
          {posterInitials(item.title)}
        </span>
        <span className="poster__fallback-label">Cover unavailable</span>
      </div>
    );
  }

  return (
    <img
      className="poster"
      src={item.cover_url}
      alt={decorative ? "" : alt || `${item.title} cover`}
      loading={loading}
      decoding="async"
      fetchPriority={priority ? "high" : "auto"}
      referrerPolicy="no-referrer"
      onError={() => setFailedSource(item.cover_url)}
    />
  );
}

