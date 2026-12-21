import { useEffect, useRef, useState } from "react";
import {
  Compass,
  FolderDown,
  History,
  LibraryBig,
  Menu,
  Moon,
  Search,
  Sparkles,
  Star,
  Sun,
  X,
} from "lucide-react";

export default function Header({
  meta,
  starredCount = 0,
  activePage = "home",
  onOpenLibrary,
  onGoHome,
  onOpenCatalog,
  onOpenHistory,
  onOpenRecommendations,
  onOpenSearch,
  onGoDownloads,
  theme = "light",
  onToggleTheme,
}) {
  const dark = theme === "dark";
  const themeLabel = dark ? "Switch to light theme" : "Switch to dark theme";
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const toggleRef = useRef(null);

  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") setMobileMenuOpen(false);
    }
    function handlePointerDown(event) {
      const target = event.target;
      if (
        menuRef.current?.contains(target) ||
        toggleRef.current?.contains(target)
      ) {
        return;
      }
      setMobileMenuOpen(false);
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [mobileMenuOpen]);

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
    setMobileMenuOpen(false);
    handleInternalNavigation(event, onGoHome);
  }

  function handleDownloadsClick(event) {
    setMobileMenuOpen(false);
    handleInternalNavigation(event, onGoDownloads);
  }

  function handleRecommendationsClick(event) {
    setMobileMenuOpen(false);
    handleInternalNavigation(event, onOpenRecommendations);
  }

  function handleCatalogClick(event) {
    setMobileMenuOpen(false);
    handleInternalNavigation(event, onOpenCatalog);
  }

  function handleHistoryClick(event) {
    setMobileMenuOpen(false);
    handleInternalNavigation(event, onOpenHistory);
  }

  function handleSearchClick() {
    setMobileMenuOpen(false);
    onOpenSearch?.();
  }

  function handleLibraryClick() {
    setMobileMenuOpen(false);
    onOpenLibrary?.();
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
              className={`nav-link${activePage === "catalog" ? " nav-link--active" : ""}`}
              href="/catalog"
              aria-current={activePage === "catalog" ? "page" : undefined}
              onClick={handleCatalogClick}
            >
              Catalog
            </a>
            <a
              className={`nav-link${activePage === "recommendations" ? " nav-link--active" : ""}`}
              href="/recommendations"
              aria-current={activePage === "recommendations" ? "page" : undefined}
              onClick={handleRecommendationsClick}
            >
              Recommendations
            </a>
            <a
              className={`nav-link${activePage === "downloads" ? " nav-link--active" : ""}`}
              href="/downloads"
              aria-current={activePage === "downloads" ? "page" : undefined}
              onClick={handleDownloadsClick}
            >
              Downloads
            </a>
            <a
              className={`nav-link${activePage === "history" ? " nav-link--active" : ""}`}
              href="/history"
              aria-current={activePage === "history" ? "page" : undefined}
              onClick={handleHistoryClick}
            >
              History
            </a>
          </nav>
        )}

        <div
          className={`header-actions${mobileMenuOpen ? " is-open" : ""}`}
          id="header-actions-menu"
          ref={menuRef}
        >
          {meta && (
            <>
              <a
                className={`header-catalog${activePage === "catalog" ? " is-active" : ""}`}
                href="/catalog"
                aria-label="Full catalog"
                title="Full catalog"
                aria-current={activePage === "catalog" ? "page" : undefined}
                onClick={handleCatalogClick}
              >
                <LibraryBig size={17} aria-hidden="true" />
                <span className="header-menu-label">Catalog</span>
              </a>
              <a
                className={`header-recommendations${activePage === "recommendations" ? " is-active" : ""}`}
                href="/recommendations"
                aria-label="Daily recommendations"
                title="Daily recommendations"
                aria-current={
                  activePage === "recommendations" ? "page" : undefined
                }
                onClick={handleRecommendationsClick}
              >
                <Compass size={17} aria-hidden="true" />
                <span className="header-menu-label">Recommendations</span>
              </a>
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
                <span className="header-menu-label">Downloads</span>
              </a>
              <a
                className={`header-history${activePage === "history" ? " is-active" : ""}`}
                href="/history"
                aria-label="Watch history"
                title="Watch history"
                aria-current={activePage === "history" ? "page" : undefined}
                onClick={handleHistoryClick}
              >
                <History size={17} aria-hidden="true" />
                <span className="header-menu-label">History</span>
              </a>
              <button
                type="button"
                className="header-search"
                aria-label="Search all anime"
                onClick={handleSearchClick}
              >
                <Search size={16} aria-hidden="true" />
                <span className="header-label">Search</span>
              </button>
              <button
                type="button"
                className={`header-library${starredCount > 0 ? " has-stars" : ""}`}
                aria-label={`Open starred library (${starredCount} starred)`}
                aria-haspopup="dialog"
                onClick={handleLibraryClick}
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
              <span className="header-menu-label">
                {dark ? "Light theme" : "Dark theme"}
              </span>
            </button>
          )}
        </div>

        {meta && (
          <button
            type="button"
            ref={toggleRef}
            className={`header-menu-toggle${mobileMenuOpen ? " is-open" : ""}`}
            aria-label={
              mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"
            }
            aria-expanded={mobileMenuOpen}
            aria-controls="header-actions-menu"
            onClick={() => setMobileMenuOpen((open) => !open)}
          >
            {mobileMenuOpen ? (
              <X size={18} aria-hidden="true" />
            ) : (
              <Menu size={20} aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    </header>
  );
}
