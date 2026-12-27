"use client";

import { TriangleAlert } from "lucide-react";
import RetryButton, { type RetryProps } from "@/components/dashboard/RetryButton";

interface Props extends RetryProps {
  /** The last refresh failed, so the data on screen may be old. */
  refreshFailed: boolean;
}

/**
 * Sits above a page's transactions when they could not be refreshed. Render it
 * at all times: screen readers only announce text added to a status element
 * that was already there.
 */
export default function RefreshErrorNotice({ refreshFailed, ...retry }: Props) {
  return (
    <div
      className={refreshFailed ? "mb-6 px-4 py-3 rounded-xl flex items-center gap-3 max-sm:flex-wrap max-sm:justify-end" : undefined}
      style={refreshFailed ? { backgroundColor: "rgba(244,161,58,0.08)", border: "1px solid rgba(244,161,58,0.4)" } : undefined}
    >
      <div role="status" className="flex flex-1 items-center gap-3 max-sm:basis-full">
        {refreshFailed && (
          <>
            <TriangleAlert size={18} color="#F4A13A" aria-hidden="true" className="shrink-0" />
            <p style={{ fontSize: "13px", color: "var(--text-primary)", lineHeight: 1.5 }}>
              This list may be out of date. We couldn&apos;t refresh it.
            </p>
          </>
        )}
      </div>
      {refreshFailed && <RetryButton {...retry} />}
    </div>
  );
}
