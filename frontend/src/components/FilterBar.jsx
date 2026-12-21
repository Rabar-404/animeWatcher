import { Search, X } from "lucide-react";
import { splitDayLabel } from "../lib/catalog.js";

export default function FilterBar({
  days,
  total,
  selectedDay,
  onSelectDay,
  query,
  onQueryChange,
  searchRef,
}) {
  return (
    <div className="filter-shell">
      <div className="filter-inner">
        <div className="day-tabs" role="group" aria-label="Filter by update day">
          <button
            type="button"
            className={`day-tab${selectedDay === "all" ? " is-active" : ""}`}
            aria-pressed={selectedDay === "all"}
            aria-label={`All update days: ${total} titles`}
            onClick={() => onSelectDay("all")}
          >
            <span>All days</span>
            <span className="tab-count" aria-hidden="true">
              {total}
            </span>
          </button>

          {days.map((day) => {
            const { main } = splitDayLabel(day.label);
            const active = selectedDay === day.label;
            return (
              <button
                type="button"
                key={day.label}
                className={`day-tab${active ? " is-active" : ""}`}
                aria-pressed={active}
                aria-label={`${day.label}: ${day.count} titles`}
                title={day.label}
                onClick={() => onSelectDay(day.label)}
              >
                <span>{main}</span>
                <span className="tab-count" aria-hidden="true">
                  {day.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="catalog-search" role="search">
          <Search className="catalog-search__icon" size={18} aria-hidden="true" />
          <label className="sr-only" htmlFor="catalog-search-input">
            Search anime titles and episodes
          </label>
          <input
            ref={searchRef}
            id="catalog-search-input"
            type="search"
            value={query}
            placeholder="Search titles, episodes…"
            autoComplete="off"
            spellCheck="false"
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) onQueryChange("");
            }}
          />
          {query ? (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear search"
              onClick={() => onQueryChange("")}
            >
              <X size={15} aria-hidden="true" />
            </button>
          ) : (
            <kbd aria-hidden="true">/</kbd>
          )}
        </div>
      </div>
    </div>
  );
}

