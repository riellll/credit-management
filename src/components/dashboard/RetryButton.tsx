"use client";

import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface RetryProps {
  /** Resolves with `isSuccess` when the new attempt worked. */
  onRetry: (options: { cancelRefetch: boolean }) => Promise<{ isSuccess: boolean }>;
  /** An attempt is under way, by a press or by itself. */
  retrying: boolean;
  /** The page's heading, which needs `tabIndex={-1}` to take focus. */
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}

/** "Try again" for a page whose transactions could not be loaded or refreshed. */
export default function RetryButton({ onRetry, retrying, headingRef }: RetryProps) {
  // The button goes away once the data is in, which would send keyboard focus
  // back to the top of the document. Left alone if the user has moved on.
  const handleRetry = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const button = e.currentTarget;
    const byKeyboard = button.matches(":focus-visible");
    // Joins an attempt already under way rather than starting it over, so a
    // press during an automatic retry still counts for the focus below.
    const { isSuccess } = await onRetry({ cancelRefetch: false });
    const focused = document.activeElement;
    const heading = headingRef.current;
    if (!isSuccess || !heading || (focused !== button && focused !== document.body)) return;
    // After a tap that focused nothing, as on iPhones, browsers outline it too.
    heading.style.outline = byKeyboard ? "" : "none";
    // With a mouse or a finger, stay where the page was scrolled to.
    heading.focus({ preventScroll: !byKeyboard });
  };

  // Not `disabled` while working: that would drop keyboard focus.
  return (
    <Button
      onClick={handleRetry}
      aria-disabled={retrying}
      className="bg-[#36B76B] text-white hover:bg-[#2da55e] aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
    >
      <RefreshCw aria-hidden="true" className={retrying ? "animate-spin" : undefined} />
      {retrying ? "Trying again…" : "Try again"}
    </Button>
  );
}
