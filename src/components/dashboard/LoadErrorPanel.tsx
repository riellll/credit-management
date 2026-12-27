"use client";

import { RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  /** Resolves with `data` when the new attempt worked. */
  onRetry: () => Promise<{ data: unknown }>;
  /** A new attempt is under way. */
  retrying: boolean;
  /** The page's heading, which needs `tabIndex={-1}` to take focus. */
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}

/** Stands in for a page's content when its transactions could not be loaded. */
export default function LoadErrorPanel({ onRetry, retrying, headingRef }: Props) {
  // The button goes away once the data is in, which would send keyboard focus
  // back to the top of the document. Left alone if the user has moved on.
  const handleRetry = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (retrying) return;
    const button = e.currentTarget;
    const byKeyboard = button.matches(":focus-visible");
    const { data } = await onRetry();
    const focused = document.activeElement;
    const heading = headingRef.current;
    if (data === undefined || !heading || (focused !== button && focused !== document.body)) return;
    // After a tap that focused nothing, as on iPhones, browsers outline it too.
    heading.style.outline = byKeyboard ? "" : "none";
    heading.focus();
  };

  return (
    <div
      role="alert"
      className="p-10 rounded-xl flex flex-col items-center gap-4 text-center max-sm:px-5"
      style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)" }}
    >
      <div
        className="flex items-center justify-center"
        style={{ width: "40px", height: "40px", borderRadius: "10px", backgroundColor: "rgba(239,68,68,0.08)" }}
      >
        <TriangleAlert size={20} color="#EF4444" aria-hidden="true" />
      </div>
      <div className="flex flex-col gap-1">
        <p style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-primary)" }}>Couldn&apos;t load your transactions</p>
        <p style={{ fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
          Nothing has been deleted. Please try again in a moment.
        </p>
      </div>
      {/* Not `disabled` while working: that would drop keyboard focus. */}
      <Button
        onClick={handleRetry}
        aria-disabled={retrying}
        className="bg-[#36B76B] text-white hover:bg-[#2da55e] aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
      >
        <RefreshCw aria-hidden="true" className={retrying ? "animate-spin" : undefined} />
        {retrying ? "Trying again…" : "Try again"}
      </Button>
    </div>
  );
}
