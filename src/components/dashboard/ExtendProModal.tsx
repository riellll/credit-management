"use client";

/**
 * Confirmation shown before an *extension* — never before a first purchase.
 *
 * Renewing early is a genuinely good deal here, because payment stacks on top
 * of remaining time rather than resetting it. But "you are about to be charged
 * again while you already have most of a year left" is exactly the sort of
 * thing a customer should see before their money moves, not after. The billing
 * page can also render a stale plan if a cached response slips through, which
 * would put the Upgrade button in front of someone who is already Pro.
 *
 * So the modal's job is to state the arithmetic plainly — days left now, what
 * you pay, the date you end up with — and let the customer decide. It is not
 * a warning; there is nothing to warn about.
 */

type Props = {
  /** Current expiry, ISO string. */
  expiresAt: string;
  /** Integer centavos. */
  amount: number;
  currency: string;
  /** How many days one payment adds. */
  durationDays: number;
  onConfirm: () => void;
  onClose: () => void;
  /** True while the checkout session is being created. */
  busy?: boolean;
};

function formatCentavos(centavos: number, currency: string): string {
  const symbol = currency === "PHP" ? "₱" : "";
  return `${symbol}${(centavos / 100).toFixed(2)}`;
}

function formatDate(d: Date): string {
  return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

export default function ExtendProModal({
  expiresAt,
  amount,
  currency,
  durationDays,
  onConfirm,
  onClose,
  busy = false,
}: Props) {
  const current = new Date(expiresAt);
  const daysLeft = Math.max(0, Math.ceil((current.getTime() - Date.now()) / 86_400_000));

  // Mirrors markCheckoutPaid: stack onto remaining time, or start from today if
  // the pass has already lapsed.
  const base = current.getTime() > Date.now() ? current : new Date();
  const newExpiry = new Date(base.getTime() + durationDays * 86_400_000);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ backgroundColor: "rgba(0,0,0,0.4)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="extend-pro-title"
    >
      <div
        className="relative flex flex-col"
        style={{
          width: "460px",
          maxWidth: "calc(100vw - 32px)",
          backgroundColor: "var(--surface)",
          borderRadius: "16px",
          boxShadow: "0 24px 64px rgba(0,0,0,0.18)",
          overflow: "hidden",
        }}
      >
        <div className="px-6 py-5" style={{ borderBottom: "1px solid var(--border-base)" }}>
          <p
            id="extend-pro-title"
            style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-primary)" }}
          >
            Extend your Pro pass?
          </p>
          <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "2px" }}>
            You still have {daysLeft} {daysLeft === 1 ? "day" : "days"} remaining.
          </p>
        </div>

        <div className="px-6 py-5">
          <div className="flex items-center justify-between py-2">
            <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Active until</span>
            <span style={{ fontSize: "13px", color: "var(--text-primary)" }}>{formatDate(current)}</span>
          </div>
          <div className="flex items-center justify-between py-2">
            <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>You pay</span>
            <span style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-primary)" }}>
              {formatCentavos(amount, currency)}
            </span>
          </div>
          <div
            className="flex items-center justify-between py-2 mt-1"
            style={{ borderTop: "1px solid var(--border-base)" }}
          >
            <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>New expiry</span>
            <span style={{ fontSize: "13px", fontWeight: 600, color: "#36B76B" }}>
              {formatDate(newExpiry)}
            </span>
          </div>

          <p className="mt-4" style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
            Your remaining {daysLeft} {daysLeft === 1 ? "day" : "days"} {daysLeft === 1 ? "is" : "are"} added
            to the new {durationDays} — nothing is lost by renewing early.
          </p>
        </div>

        <div
          className="flex items-center justify-end gap-2 px-6 py-4"
          style={{ borderTop: "1px solid var(--border-base)" }}
        >
          <button
            onClick={onClose}
            disabled={busy}
            className="rounded-lg px-4 py-2 transition-opacity disabled:opacity-60"
            style={{
              fontSize: "13px",
              fontWeight: 500,
              color: "var(--text-secondary)",
              border: "1px solid var(--border-base)",
              backgroundColor: "transparent",
            }}
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className="rounded-lg px-4 py-2 transition-opacity disabled:opacity-60"
            style={{ fontSize: "13px", fontWeight: 600, color: "#fff", backgroundColor: "#36B76B" }}
          >
            {busy ? "Redirecting to PayMongo…" : "Continue to payment"}
          </button>
        </div>
      </div>
    </div>
  );
}
