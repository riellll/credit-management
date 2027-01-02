// Makes made-up GCash, BPI and UnionBank statements as PDFs. They copy only the
// layout of real ones: positions, split letters, wrapped rows, page breaks.
// Every name, number and amount is invented.
//
//   node scripts/checks/samples/bank-statements.mjs <folder>
//
// ../bank-statements.mjs calls makeSample() itself. Its options:
//   data      other rows than the usual ones, in the shape of STATEMENTS below
//   printed   { [row]: centavos or text }  prints another amount and leaves the balances
//   omit      a row to leave out, although the balances still count it
//   headings  false leaves out the Debit, Credit and Balance headings
//   empty     a number of empty pages to add at the end

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Helvetica character widths, codes 32 to 126
const WIDTHS = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584"
  .split(" ").map(Number);
const width = (text, size) => ([...text].reduce((sum, c) => sum + WIDTHS[c.charCodeAt(0) - 32], 0) * size) / 1000;
const plain = (amount) => (typeof amount === "string" ? amount : (Math.abs(amount) / 100).toFixed(2));
export const commas = (centavos) => plain(centavos).replace(/\B(?=(\d{3})+\.)/g, ",");
export const NOTE = "MADE-UP SAMPLE FOR TESTING. NOT A REAL STATEMENT.";

/** A page. Each fragment becomes its own text item: a 'line', a 'word' or a 'char'. */
export function page(w, h, split) {
  const ops = [];
  const put = (x, y, text, size) =>
    ops.push(`BT /F1 ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${text.replace(/([\\()])/g, "\\$1")}) Tj ET`);
  const text = (x, y, value, size) => {
    if (split === "line") return put(x, y, value, size);
    for (const part of split === "word" ? value.split(/( )/) : value) {
      if (part.trim()) put(x, y, part, size);
      x += width(part, size);
    }
  };
  return { w, h, ops, text, right: (x, y, value, size) => text(x - width(value, size), y, value, size) };
}

export function pdf(pages) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const p of pages) {
    const content = p.ops.join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.w} ${p.h}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
    );
  }
  // Padded, as a real statement is larger than these.
  let out = `%PDF-1.4\n%${" ".repeat(4096)}\n`;
  const at = [];
  objects.forEach((object, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const offsets = at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

// A row is [date, description, centavos, details]. Negative is money out, and a
// description in two parts is printed on two lines.
export const STATEMENTS = {
  gcash: {
    open: 245000,
    period: "2026-11-01 to 2026-11-30",
    rows: [
      ["2026-11-02 09:15 AM", ["Received GCash from BPI Sample with account ending in 0000", "invno:00000000SAMPLE0000001"], 500000],
      ["2026-11-03 06:40 PM", "Payment to Sample Grocery", -128450],
      ["2026-11-05 08:02 AM", "Buy Load Transaction for 09000000000", -10000],
      ["2026-11-07 10:30 AM", "Bills Payment to Sample Electric", -231675],
      ["2026-11-10 01:12 PM", "Transfer from 09000000001 to 09000000000", 150000],
      ["2026-11-12 07:55 PM", "Payment to Sample Food Delivery", -38900],
      ["2026-11-15 09:00 AM", "Bills Payment to Sample Water", -41230],
      ["2026-11-16 03:20 PM", "Transfer from 09000000000 to 09000000002", -80000],
      ["2026-11-20 11:45 AM", ["Received GCash from Sample Bank Two with account ending in 0001", "invno:00000000SAMPLE0000002"], 300000],
      ["2026-11-22 08:10 PM", "Payment to Sample Online Shop", -114900],
      ["2026-11-25 12:05 PM", "Bills Payment to Sample Internet", -169900],
      ["2026-11-28 05:31 PM", "Payment to Sample Pharmacy", -27640],
    ],
  },
  bpi: {
    open: 1820000,
    period: "NOV 01, 2026 - NOV 30, 2026",
    rows: [
      ["Nov 02", "Funds Transfer", -500000, "101 SAMPLE TO: E-WALLET"],
      ["Nov 03", "ATM Withdrawal", -500000, "102 SAMPLE ATM"],
      ["Nov 08", "Bills Payment", -324000, "103 SAMPLE BILLER"],
      ["Nov 13", "Payroll Credit", 2450000, "104 SAMPLE EMPLOYER"],
      ["Nov 21", "Debit Purchase", -287560, "105 SAMPLE STORE"],
      ["Nov 30", "INTEREST EARNED", 215],
    ],
  },
  unionbank: {
    open: 3105025,
    period: "NOVEMBER 30, 2026",
    rows: [
      ["11/06/26", "Bills Payment Sample Biller", -189900],
      ["11/09/26", ["Received from Sample Client", "REF 000001"], 1800000],
      ["11/12/26", "OUTWARD REMITTANCE VIA PCHC", -1250000],
      ["11/17/26", "POS00 00000000000000000001", -164575],
      ["11/19/26", ["SAMPLE ATM CASH", "WITHDRAW"], -400000],
      ["11/20/26", ["Fund Transfer Sample -", "0x000x0x---0x000"], -300000],
      ["11/24/26", ["Received from Sample Client", "REF 000002"], 950000],
      ["11/27/26", "POS00 00000000000000000002", -200000],
    ],
  },
};

function gcash({ period }, rows, { open, close, headings }) {
  const p = page(595, 842, "char");
  const S = 6;
  let y = 723.5;
  p.text(184, 796.1, "GCash Transaction History", 19);
  p.text(247, 769.7, period, 10);
  p.text(50, 758, NOTE, S);
  p.text(50, 748.7, "Date and Time", S);
  p.text(211, 748.7, "Description", S);
  p.text(341, 748.7, "Reference No.", S);
  if (headings) {
    p.text(427, 748.7, "Debit", S);
    p.text(476, 748.7, "Credit", S);
    p.right(544, 748.7, "Balance", S);
  }
  p.text(126, 737.9, "STARTING BALANCE", S);
  p.right(544, 737.9, plain(open), S);
  rows.forEach(({ date, text, amount, printed, balance }, i) => {
    p.text(50, y, date, S);
    if (text.length > 1) {
      p.text(126, y + 3.6, text[0], S);
      p.text(126, y - 3.6, text[1], S);
    } else p.text(126, y, text[0], S);
    p.text(329, y, String(9000000000001 + i), S);
    p.right(amount < 0 ? 441 : 492, y, plain(printed), S);
    p.right(544, y, plain(balance), S);
    y -= text.length > 1 || rows[i + 1]?.text.length > 1 ? 14.4 : 10.8;
  });
  p.text(126, y, "ENDING BALANCE", S);
  p.right(544, y, plain(close), S);
  p.text(126, y - 10.8, "Total Debit", S);
  p.right(441, y - 10.8, plain(total(rows, -1)), S);
  p.text(126, y - 21.6, "Total Credit", S);
  p.right(492, y - 21.6, plain(total(rows, 1)), S);
  return [p];
}

function bpi({ period }, rows, { open, close, headings }) {
  const S = 5.4;
  const [a, b, p] = [1, 2, 3].map(() => page(612, 792, "word"));
  a.text(36, 654.3, "SAMPLE ADDRESS LINE ONE", 7);
  a.text(36, 642.9, NOTE, 7);
  b.text(72, 612, "THIS PAGE HAS NO TRANSACTIONS", 11);
  p.text(320, 702, "BPI SAMPLE SAVINGS", S);
  p.text(518, 669.6, "Page 3 of 3", S);
  p.text(36, 655.2, `PERIOD COVERED ${period}`, S);
  p.text(518, 655.2, "NO: 0000-0000-00", S);
  p.text(36, 641, NOTE, S);
  for (const [x, text] of [[36, "DATE"], [97, "DESCRIPTION"], [200, "REF"], [266, "DETAILS"]]) p.text(x, 628.2, text, S);
  if (headings) for (const [x, text] of [[376, "DEBIT AMOUNT"], [445, "CREDIT AMOUNT"], [522, "BALANCE"]]) p.text(x, 628.2, text, S);
  p.text(65, 597.6, "BEGINNING BALANCE", S);
  p.right(575, 597.6, commas(open), S);
  let y = 581.4;
  for (const { date, text, amount, printed, balance, details } of rows) {
    p.text(36, y, date, S);
    p.text(65, y, text[0], S);
    if (details) p.text(202, y, details, S);
    p.right(amount < 0 ? 432 : 503, y, commas(printed), S);
    p.right(575, y, commas(balance), S);
    y -= 8;
  }
  p.text(65, y - 16, "BALANCE THIS STATEMENT", S);
  p.right(575, y - 16, commas(close), S);
  p.text(65, y - 32, "TOTAL DEBIT", S);
  p.right(432, y - 32, commas(total(rows, -1)), S);
  p.text(65, y - 40, "TOTAL CREDIT", S);
  p.right(503, y - 40, commas(total(rows, 1)), S);
  return [a, b, p];
}

/** Newest first, over two pages, and the bank's name is nowhere in the text. */
function unionbank({ period }, rows, { headings }) {
  const S = 9;
  const newest = [...rows].reverse();
  return [newest.slice(0, 5), newest.slice(5)].map((part, n) => {
    const p = page(595.28, 841.89, "line");
    const top = n ? 680 : 567;
    let y = top - 30;
    p.text(512, 741.9, `Page ${n + 1} of 2`, 10);
    if (!n) {
      p.text(30, 700, "Savings Sample Account", 14);
      p.text(313, 686, "Account Number", 12);
      p.text(441, 686, "    0000 0000 0000 ", 12);
      p.text(30, 602, `TRANSACTION HISTORY AS OF ${period}`, 10);
    }
    for (const [x, text] of [[34, "Date"], [79, "Check No."], [134, "Ref. No."], [189, "Description"]]) p.text(x, top, text, 10);
    if (headings) for (const [x, text] of [[349, "Debit"], [399, "Credit"], [525, "Balance"]]) p.text(x, top, text, 10);
    for (const { date, text, amount, printed, balance, position } of part) {
      p.text(34, y, date, S);
      p.text(134, y, `UB00000${position + 1}`, S);
      p.text(189, y, text[0], S);
      if (text[1]) p.text(189, y - 12.5, text[1], S);
      p.text(amount < 0 ? 349 : 399, y, `PHP ${commas(printed)}`, S);
      p.right(558, y, `PHP ${commas(balance)}`, S);
      y -= text[1] ? 51 : 30;
    }
    p.text(30, 50, NOTE, 8);
    return p;
  });
}

const total = (rows, sign) => rows.reduce((sum, r) => sum + (Math.sign(r.amount) === sign ? Math.abs(r.amount) : 0), 0);
const LAYOUTS = { gcash, bpi, unionbank };

/** The PDF of a made-up statement: 'gcash', 'bpi' or 'unionbank'. */
export function makeSample(bank, { data = STATEMENTS[bank], printed = {}, omit = null, headings = true, empty = 0 } = {}) {
  let balance = data.open;
  const rows = data.rows.map(([date, description, amount, details], position) => ({
    date, text: [description].flat(), amount, details, position, printed: printed[position] ?? amount, balance: (balance += amount),
  }));
  const pages = LAYOUTS[bank](data, rows.filter((r) => r.position !== omit), { open: data.open, close: balance, headings });
  return pdf([...pages, ...Array(empty).fill(page(612, 792, "line"))]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  if (!folder) {
    console.error("usage: node scripts/checks/samples/bank-statements.mjs <folder>");
    process.exit(1);
  }
  fs.mkdirSync(folder, { recursive: true });
  for (const bank of Object.keys(LAYOUTS)) fs.writeFileSync(path.join(folder, `${bank}.pdf`), makeSample(bank));
  console.log(`Wrote ${Object.keys(LAYOUTS).map((bank) => `${bank}.pdf`).join(", ")} to ${folder}`);
}
