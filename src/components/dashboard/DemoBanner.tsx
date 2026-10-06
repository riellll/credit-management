"use client";

import { useBilling } from "@/hooks/useBilling";
import { signIn } from "@/lib/auth-client";
import { demoHoursRemaining } from "@/lib/demo";

/**
 * Persistent notice shown only inside demo sandboxes.
 *
 * Renders nothing for real users, so it costs them a null return and no layout.
 * Plan state comes from the billing query the dashboard already runs rather
 * than a second source, so the banner and the billing page can never disagree.
 */
export default function DemoBanner() {
  const { data: billing } = useBilling();

  if (billing?.plan !== "demo") return null;

  const hours = billing.expiresAt ? demoHoursRemaining(billing.expiresAt) : null;

  const handleSignIn = async () => {
    await signIn.social({ provider: "google", callbackURL: "/" });
  };

  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 border-b"
      style={{ backgroundColor: "rgba(54, 183, 107, 0.10)", borderColor: "#36B76B" }}
      role="status"
    >
      <span
        className="rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide"
        style={{ backgroundColor: "#36B76B", color: "#FFFFFF" }}
      >
        DEMO
      </span>

      <span style={{ fontSize: "13px", color: "var(--text-primary)" }}>
        You&rsquo;re logged in to a demo account with sample data.{" "}
        {/* Past expiry the sandbox is awaiting the cleanup sweep, so a
            countdown would read "0 hours" — say what is actually true. */}
        {hours === null ? null : hours === 0 ? (
          <>It has expired and is being deleted shortly.</>
        ) : (
          <>
            It&rsquo;s deleted in{" "}
            <strong>
              {hours} {hours === 1 ? "hour" : "hours"}
            </strong>
            .
          </>
        )}
      </span>

      <button
        onClick={handleSignIn}
        className="underline ml-auto"
        style={{ fontSize: "13px", fontWeight: 600, color: "#1B8049" }}
      >
        Sign in with Google for your own account
      </button>
    </div>
  );
}
