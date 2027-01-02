import { CSV_TEMPLATE, downloadCsv, downloadExport } from "@/lib/csv-import";
import { useTransactions } from "@/hooks/useTransactions";

/**
 * What a file has to look like for the importer to read it.
 *
 * Every point mirrors a real limit — pdf.service.ts has no OCR and cannot
 * decrypt, csv-import.ts recognises particular headers and date spellings — so
 * keep it in step with those rather than describing what we would like to accept.
 */
const SECTIONS: { heading: string; points: { title: string; body: string }[] }[] = [
  {
    heading: "PDF statements",
    points: [
      {
        title: "Download it straight from your bank or e-wallet app.",
        body: "The text has to be selectable — scans, screenshots and phone photos have nothing to read.",
      },
      {
        title: "Remove the password first.",
        body: "Locked statements can't be opened.",
      },
      {
        title: "Works best with Maya credit card, Maya Wallet, GCash, BPI and UnionBank statements.",
        body: "Other banks may only partly read, so check the rows before saving.",
      },
    ],
  },
  {
    heading: "CSV files",
    points: [
      {
        title: "Columns: Date, Description, Amount, and optionally Spent From.",
        body: "Amount is what you spent; Spent From is Credit Card, Bank account, Wallet or Cash. Start from the template, or save a sheet from Excel or Google Sheets as .csv.",
      },
      {
        title: "Export your data to see the format with your own rows.",
        body: "Add new rows to it and import it back — rows you've already saved are skipped, so nothing is counted twice.",
      },
      {
        title: "Bank exports work too.",
        body: "Extra columns are ignored, Debit/Credit layouts are understood, and you can pick the columns if the headers aren't recognised.",
      },
      {
        title: "Dates like 2026-02-25, 02/25/2026 or 25 Feb 2026.",
        body: "Up to 2,000 rows per file.",
      },
    ],
  },
];

export default function UploadGuide() {
  const { data: saved = [] } = useTransactions();
  const savedRows = saved.reduce((n, s) => n + s.data.length, 0);

  return (
    <div
      className="rounded-lg px-4 py-3 mb-5"
      style={{ border: "1px solid var(--border-base)", backgroundColor: "var(--surface-subtle)" }}
    >
      <div className="flex items-center justify-between gap-3" style={{ marginBottom: "8px" }}>
        <p style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>What files work</p>
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
          <GuideAction onClick={() => downloadCsv("spendwise-template.csv", CSV_TEMPLATE)}>
            Download CSV template
          </GuideAction>
          {savedRows > 0 && (
            <GuideAction onClick={() => downloadExport(saved)}>
              Export my data ({savedRows.toLocaleString()} rows)
            </GuideAction>
          )}
        </div>
      </div>

      {SECTIONS.map((section) => (
        <div key={section.heading} style={{ marginBottom: "8px" }}>
          <p style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: "4px" }}>
            {section.heading}
          </p>
          <ul className="flex flex-col gap-1.5">
            {section.points.map((p) => (
              <li key={p.title} className="flex gap-2">
                <span
                  aria-hidden
                  className="shrink-0 rounded-full"
                  style={{ width: "5px", height: "5px", marginTop: "6px", backgroundColor: "#36B76B" }}
                />
                <p style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.45 }}>
                  <span style={{ fontWeight: 600, color: "var(--text-medium)" }}>{p.title}</span> {p.body}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ))}

      <p style={{ fontSize: "11px", color: "var(--text-tertiary)" }}>
        Every row can be edited, added or removed before saving. Refunds, money received and the payments
        on a card statement are left out on purpose — Spendwise tracks spending only. If a bill paid from
        your wallet or bank matches a payment on a card statement, you are asked about it after saving.
      </p>
    </div>
  );
}

function GuideAction({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5"
      style={{ fontSize: "12px", fontWeight: 500, color: "#36B76B", background: "none", border: "none", cursor: "pointer" }}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1="12" y1="15" x2="12" y2="3" />
      </svg>
      {children}
    </button>
  );
}
