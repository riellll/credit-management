"use client";

import { TriangleAlert } from "lucide-react";
import RetryButton, { type RetryProps } from "@/components/dashboard/RetryButton";

interface Props extends RetryProps {
  /** The last refresh failed, so the data on screen may be old. */
  refreshFailed: boolean;
}

// Solid, as the page scrolls underneath.
const NOTICE_STYLE = {
  background: "linear-gradient(rgba(244,161,58,0.08), rgba(244,161,58,0.08)), var(--surface)",
  border: "1px solid rgba(244,161,58,0.4)",
  boxShadow: "0px 1px 2px rgba(0,0,0,0.05)",
};

/**
 * Sits above a page's transactions when they could not be refreshed, and stays
 * in view while the page scrolls: a row deleted further down is still listed,
 * and this says why. On a very short screen it scrolls away, to leave room.
 *
 * Render it at all times: screen readers only announce text added to a status
 * element that was already there.
 */
export default function RefreshErrorNotice({ refreshFailed, ...retry }: Props) {
  return (
    <div
      data-refresh-failed={refreshFailed || undefined}
      className={refreshFailed ? "mb-6 px-4 py-3 rounded-xl flex items-center gap-3 max-[359px]:flex-wrap max-[359px]:justify-end z-10 top-3 [@media(min-height:500px)]:sticky" : undefined}
      style={refreshFailed ? NOTICE_STYLE : undefined}
    >
      <div role="status" className="flex flex-1 items-center gap-3 max-[359px]:basis-full">
        {refreshFailed && (
          <>
            <TriangleAlert size={18} color="#F4A13A" aria-hidden="true" className="shrink-0" />
            <p style={{ fontSize: "13px", color: "var(--text-primary)", lineHeight: 1.5 }}>
              Your transactions may be out of date. We couldn&apos;t refresh them.
            </p>
          </>
        )}
      </div>
      {refreshFailed && <RetryButton {...retry} />}
    </div>
  );
}
