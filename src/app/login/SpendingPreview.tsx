/** Invented figures; the shares are each source's portion of the total. */
const TOTAL = "₱24,850";
const SOURCES = [
  { label: "Credit Card", amount: "₱16,400", share: 66, color: "#36B76B" },
  { label: "Wallet", amount: "₱6,200", share: 25, color: "#F4A13A" },
  { label: "Cash", amount: "₱2,250", share: 9, color: "#6B7280" },
];

/** Heights, in percent, of the decorative mini chart's bars. */
const BARS = [24, 34, 54, 48, 74, 98];

/** Illustrative card on the login page showing what a parsed statement turns into. */
export default function SpendingPreview() {
  return (
    <div className="w-full rounded-2xl border border-[#36B76B]/30 bg-[#0A1F2A]/85 p-6 backdrop-blur-sm">
      <div className="flex items-center justify-between">
        <span className="text-[13px]" style={{ color: "var(--text-medium)" }}>Spent this month</span>
        <span
          className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium"
          style={{ color: "var(--text-medium)" }}
        >
          Sample data
        </span>
      </div>
      <p className="mt-1 text-[32px] font-bold tracking-tight tabular-nums" style={{ color: "var(--text-primary)" }}>
        {TOTAL}
      </p>

      <div className="mt-4 flex items-stretch gap-5">
        <div className="min-w-0 flex-1">
          <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
            {SOURCES.map((source) => (
              <div key={source.label} style={{ width: `${source.share}%`, backgroundColor: source.color }} />
            ))}
          </div>

          <ul className="mt-5 space-y-3">
            {SOURCES.map((source) => (
              <li key={source.label} className="flex items-center gap-2.5 text-[13px]">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: source.color }} />
                <span className="flex-1" style={{ color: "var(--text-primary)" }}>{source.label}</span>
                <span className="font-medium tabular-nums" style={{ color: "var(--text-primary)" }}>{source.amount}</span>
              </li>
            ))}
          </ul>
        </div>

        <div
          className="flex w-[116px] shrink-0 items-end justify-between rounded-lg border border-white/10 px-3 pt-4 pb-3 xl:w-[140px]"
          aria-hidden="true"
        >
          {BARS.map((height) => (
            <div
              key={height}
              className="w-2.5 rounded-t-sm bg-gradient-to-t from-[#36B76B]/40 to-[#36B76B]"
              style={{ height: `${height}%` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
