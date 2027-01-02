// Makes made-up Maya card and wallet statements as PDFs, with the text in the
// order that the readers in src/services/pdf.service.ts expect. Every shop,
// number and amount is invented.
//
//   node scripts/checks/samples/maya-statements.mjs <folder>
//
// ../card-bill.mjs calls cardPdf() and walletPdf() itself, with its own rows.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { commas, NOTE, page, pdf } from "./bank-statements.mjs";

// A row is [date, description, centavos], with the date as "2026-11-14".
export const CARD = [
  ["2026-11-02", "Sample Grocery", 320000],
  ["2026-11-06", "Sample Pharmacy", 180000],
  ["2026-11-15", "BILL PAYMENT", -500000],
];
export const WALLET = [
  ["2026-11-10", "Purchased", "Pay with PayMaya Wallet QR On Us", -100000],
  ["2026-11-14", "Paid bill", "Pay with PayMaya Wallet Bills Pay", -500000],
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (date, year = true) => {
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ""}`;
};

/** A Maya card statement. Money credited back to the card, a payment included, is negative. */
export function cardPdf(rows = CARD, { from = "2026-10-28", to = "2026-11-27" } = {}) {
  const p = page(595, 842, "line");
  p.text(40, 790, "Sample Credit Card", 14);
  p.text(40, 770, NOTE, 8);
  p.text(40, 740, "Transactions", 12);
  p.text(40, 720, `${day(from)} to ${day(to)}`, 9);
  rows.forEach(([date, description, centavos], i) => {
    const y = 690 - i * 18;
    p.text(160, y, description, 9);
    p.text(460, y, `${centavos < 0 ? "- " : ""}${commas(centavos)}`, 9);
    p.text(40, y, day(date, false), 9);
    p.text(100, y, day(date, false), 9);
  });
  return pdf([p]);
}

/** A Maya wallet statement. Each row is on two lines, and its first line in three parts. */
export function walletPdf(rows = WALLET) {
  const p = page(595, 842, "line");
  let balance = 5000000;
  p.text(40, 790, "Sample Wallet", 14);
  p.text(40, 770, NOTE, 8);
  p.text(40, 740, "Date and Time", 9);
  p.text(440, 739, "Amount", 9);
  p.text(510, 738, "Running Balance", 9);
  rows.forEach(([date, kind, detail, centavos], i) => {
    const y = 710 - i * 40;
    balance += centavos;
    p.text(40, y, day(date), 9);
    p.text(150, y - 1, kind, 9);
    p.text(280, y - 1, `A1B2C3D4E5F${i % 10}`, 9);
    p.text(430, y - 2, `${centavos < 0 ? "-" : ""}PHP ${commas(centavos)}`, 9);
    p.text(510, y - 2, `PHP ${commas(balance)}`, 9);
    p.text(150, y - 14, detail, 9);
    p.text(40, y - 14, "10:16:15 AM", 9);
  });
  return pdf([p]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  if (!folder) {
    console.error("usage: node scripts/checks/samples/maya-statements.mjs <folder>");
    process.exit(1);
  }
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "maya-card.pdf"), cardPdf());
  fs.writeFileSync(path.join(folder, "maya-wallet.pdf"), walletPdf());
  console.log(`Wrote maya-card.pdf, maya-wallet.pdf to ${folder}`);
}
