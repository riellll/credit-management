interface Props {
  id: string;
  /** The id of the text that says why the row was not added. */
  describedBy: string;
  adding: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}

/** For a row that was skipped, as the user already has an equal one. */
export default function AddAnywayButton({ id, describedBy, adding, disabled, onClick, className = "" }: Props) {
  return (
    <button
      type="button"
      id={id}
      aria-describedby={describedBy}
      disabled={adding || disabled}
      onClick={onClick}
      // Holding Enter down presses a button again and again, and each press counts.
      onKeyDown={(e) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); }}
      className={`shrink-0 px-3 py-1.5 rounded-md transition-all disabled:opacity-60 ${className}`}
      style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-primary)", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
    >
      {adding ? "Adding…" : "Add anyway"}
    </button>
  );
}
