import {
  ArrowUpRight,
  Download,
  FolderDown,
  Moon,
  Search,
  Sparkles,
  Star,
  Sun,
} from "lucide-react";

export default function Header({
  meta,
  starredCount = 0,
  activePage = "home",
  onOpenLibrary,
  onGoHome,
  onOpenSearch,
  onGoDownloads,
  theme = "light",
  onToggleTheme,
}) {
  const source = meta?.source_domain;
  const dark = theme === "dark";
  const themeLabel = dark ? "Switch to light theme" : "Switch to dark theme";

  function handleInternalNavigation(event, callback) {
    if (
      callback &&
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      event.preventDefault();
      callback();
    }
  }

  function handleHomeClick(event) {
    handleInternalNavigation(event, onGoHome);
  }

  function handleDownloadsClick(event) {
    handleInternalNavigation(event, onGoDownloads);
  }

  return (
    <header className="site-header">
      <div className="header-inner">
        <a
          className="brand"
          href="/"
          aria-label="Anime Watcher — back to top"
          onClick={handleHomeClick}
        >
          <span className="brand-mark" aria-hidden="true">
            <Sparkles size={18} strokeWidth={2.2} />
          </span>
          <span className="brand-word">Anime Watcher</span>
        </a>

        {meta && (
          <nav className="site-nav" aria-label="Primary">
            <a
              className={`nav-link${activePage === "home" ? " nav-link--active" : ""}`}
              href="/"
              aria-current={activePage === "home" ? "page" : undefined}
              onClick={handleHomeClick}
            >
              Weekly index
            </a>
            <a
              className={`nav-link${activePage === "downloads" ? " nav-link--active" : ""}`}
              href="/downloads"
              aria-current={activePage === "downloads" ? "page" : undefined}
              onClick={handleDownloadsClick}
            >
              Downloads
            </a>
            {source && (
              <a
                className="nav-link"
                href={source}
                target="_blank"
                rel="noopener noreferrer"
              >
                Source
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </nav>
        )}

        <div className="header-actions">
          {meta && (
            <>
              <a
                className={`header-downloads${activePage === "downloads" ? " is-active" : ""}`}
                href="/downloads"
                aria-label="Downloaded anime"
                title="Downloaded anime"
                aria-current={
                  activePage === "downloads" ? "page" : undefined
                }
                onClick={handleDownloadsClick}
              >
                <FolderDown size={17} aria-hidden="true" />
              </a>
              <button
                type="button"
                className="header-search"
                aria-label="Search all anime"
                onClick={onOpenSearch}
              >
                <Search size={16} aria-hidden="true" />
                <span className="header-label">Search</span>
              </button>
              <button
                type="button"
                className={`header-library${starredCount > 0 ? " has-stars" : ""}`}
                aria-label={`Open starred library (${starredCount} starred)`}
                aria-haspopup="dialog"
                onClick={onOpenLibrary}
              >
                <Star
                  size={16}
                  strokeWidth={2}
                  fill={starredCount > 0 ? "currentColor" : "none"}
                  aria-hidden="true"
                />
                <span className="header-label">Starred</span>
                <span className="header-count" aria-hidden="true">
                  {starredCount}
                </span>
              </button>
            </>
          )}
          {onToggleTheme && (
            <button
              type="button"
              className="header-theme"
              aria-label={themeLabel}
              title={themeLabel}
              onClick={onToggleTheme}
            >
              {dark ? (
                <Sun size={17} aria-hidden="true" />
              ) : (
                <Moon size={16} aria-hidden="true" />
              )}
            </button>
          )}
          {meta && (
            <>
              <a className="header-download" href="/api/export.csv" download>
                <Download size={16} aria-hidden="true" />
                <span>Download CSV</span>
              </a>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
