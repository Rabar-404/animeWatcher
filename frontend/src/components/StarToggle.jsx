import { LoaderCircle, Star } from "lucide-react";

export default function StarToggle({
  title,
  starred,
  busy,
  onToggle,
  className = "",
}) {
  const label = busy ? `Updating ${title}` : starred ? `Unstar ${title}` : `Star ${title}`;

  return (
    <button
      type="button"
      className={`star-toggle${starred ? " is-starred" : ""}${busy ? " is-busy" : ""}${className ? ` ${className}` : ""}`}
      aria-label={label}
      aria-pressed={starred}
      title={starred ? "Remove from your starred anime" : "Star this anime"}
      disabled={busy}
      onClick={onToggle}
    >
      {busy ? (
        <LoaderCircle className="spin-icon" size={17} aria-hidden="true" />
      ) : (
        <Star
          size={17}
          strokeWidth={2.1}
          fill={starred ? "currentColor" : "none"}
          aria-hidden="true"
        />
      )}
    </button>
  );
}
