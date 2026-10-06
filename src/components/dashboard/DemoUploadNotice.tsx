"use client";

import { useBilling } from "@/hooks/useBilling";

/**
 * Warns demo visitors not to upload a real bank statement.
 *
 * Sandboxes are isolated per visitor and deleted on a timer, so the exposure is
 * bounded — but a stranger's statement still lands in a live database until the
 * cleanup sweep runs, and they deserve to know that before choosing a file.
 * Renders nothing outside demo sandboxes.
 */
export default function DemoUploadNotice() {
  const { data: billing } = useBilling();

  if (billing?.plan !== "demo") return null;

  return (
    <div
      className="rounded-lg px-4 py-3 mb-4"
      style={{ backgroundColor: "rgba(244, 161, 58, 0.12)", border: "1px solid #F4A13A" }}
      role="note"
    >
      <p style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
        Use a sample statement, not a real one
      </p>
      <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
        This demo account is deleted automatically, along with anything you upload. Please
        don&rsquo;t upload a statement with real account details.
      </p>
    </div>
  );
}
