import { Sparkles } from "lucide-react";
import { formatTimestamp, stripProtocol } from "../lib/catalog.js";

export default function Footer({ meta }) {
  const source = meta.source_domain;
  const snapshot = formatTimestamp(meta.scraped_at);

  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div>
          <a className="footer-brand" href="#top">
            <Sparkles size={17} aria-hidden="true" />
            Anime Watcher
          </a>
          <p className="footer-tagline">
            A clearer view of the weekly anime drop.
          </p>
        </div>
        <div className="footer-info">
          <p>
            {source ? (
              <>
                Source:{" "}
                <a href={source} target="_blank" rel="noopener noreferrer">
                  {stripProtocol(source)}
                </a>
              </>
            ) : (
              "Source unavailable"
            )}{" "}
            · {meta.count} titles across {meta.day_count} days
          </p>
          <p>
            Snapshot {snapshot.full} · Scraped with Scrapy · Built with React
          </p>
        </div>
      </div>
    </footer>
  );
}

