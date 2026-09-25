"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

/**
 * Creates the sandbox as soon as the page opens, then hands the visitor to the
 * dashboard. This is what /demo exists for: a single link that can go on a
 * résumé and drops someone straight into a working app.
 */
export default function DemoStarter() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  // React 18+ runs effects twice in dev StrictMode; without this guard that is
  // two sandboxes (and two seeds) for one visit.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    (async () => {
      const { error } = await authClient.signIn.anonymous();
      if (error) {
        setFailed(true);
        return;
      }
      router.push("/");
      router.refresh();
    })();
  }, [router]);

  return (
    <div
      className="h-screen flex items-center justify-center px-6"
      style={{ backgroundColor: "var(--surface-subtle)" }}
    >
      <div className="flex flex-col items-center gap-3 text-center">
        {failed ? (
          <>
            <p style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-primary)" }}>
              The demo is at capacity
            </p>
            <p style={{ fontSize: "13px", color: "var(--text-secondary)", maxWidth: "28rem" }}>
              Too many sandboxes are running right now. Try again in a few minutes, or sign in
              with Google for your own account.
            </p>
            <a
              href="/login"
              className="underline"
              style={{ fontSize: "13px", color: "#36B76B", marginTop: "4px" }}
            >
              Go to sign in
            </a>
          </>
        ) : (
          <>
            <div className="w-8 h-8 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
            <p style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
              Setting up your sandbox and loading sample data…
            </p>
          </>
        )}
      </div>
    </div>
  );
}
