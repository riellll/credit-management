import pdfParse from 'pdf-parse/lib/pdf-parse.js';

/**
 * Where the text of a PDF sits on the page. Statements are tables, and the
 * plain text of a table loses which column an amount was in.
 */

/** One text item, anything from a letter to a whole line. `y` grows upwards. */
export type Piece = { text: string; x: number; right: number; y: number; height: number };

/** Pieces at the same height, left to right. */
export type Line = { y: number; pieces: Piece[] };

/** Pieces close enough to be read as one value, such as an amount or a heading. */
export type Cell = { text: string; x: number; right: number };

type PdfItem = { str: string; width: number; transform: number[] };
type PdfPage = { getTextContent(options: object): Promise<{ items: PdfItem[] }> };

/** Units of height within which two pieces are on the same line. */
const SAME_LINE = 2;
// Shares of the letter height. A space is about 0.28 of it, and the narrowest
// gap between two columns 0.7.
const WORD_GAP = 0.18;
const CELL_GAP = 0.6;

const AMOUNT = /^(?:PHP)?[\d,]+\.\d{2}$/;

export const compact = (text: string) => text.replace(/\s+/g, '');
export const isAmount = (text: string) => AMOUNT.test(compact(text));
/** "PHP 1,234.56" as 123456, so that sums are exact. */
export const centavos = (amount: string) => Number(amount.replace(/\D/g, ''));

type PdfOptions = { pagerender?: (page: PdfPage) => Promise<string> };

/**
 * Never hands pdf-parse a Buffer. It copies one into memory that Node shares
 * between small Buffers, and then reads whatever is at the start of it.
 */
export async function openPdf(bytes: Uint8Array, options: PdfOptions = {}): Promise<{ text: string; numpages: number }> {
  return pdfParse(new Uint8Array(bytes), options);
}

/** Hands over the lines of each page in turn, top to bottom. */
export async function readPages(bytes: Uint8Array, onPage: (lines: Line[]) => void): Promise<void> {
  let read = 0;
  const { numpages } = await openPdf(bytes, {
    pagerender: async (page) => {
      const { items } = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: true });
      onPage(toLines(items));
      read++;
      return '';
    },
  });
  // pdf-parse passes over a page that fails, which would lose its rows unseen.
  if (read !== numpages) throw new Error(`Read ${read} of ${numpages} pages`);
}

/** Sorted first, so that each piece only has to be compared with the last line. */
function toLines(items: PdfItem[]): Line[] {
  const pieces = items
    .filter((item) => item.str.trim())
    .map(({ str, width, transform: [a, , , d, x, y] }) => ({ text: str, x, right: x + width, y, height: Math.abs(d || a) }))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const lines: Line[] = [];
  for (const piece of pieces) {
    const line = lines.at(-1);
    if (line && line.y - piece.y < SAME_LINE) line.pieces.push(piece);
    else lines.push({ y: piece.y, pieces: [piece] });
  }
  for (const line of lines) line.pieces.sort((a, b) => a.x - b.x);
  return lines;
}

/** Pieces as text. Some statements place every letter by itself. */
export function joinText(pieces: Piece[]): string {
  let text = '';
  pieces.forEach((piece, i) => {
    const gap = i ? piece.x - pieces[i - 1].right : 0;
    text += (gap > piece.height * WORD_GAP ? ' ' : '') + piece.text;
  });
  return text.replace(/\s+/g, ' ').trim();
}

export function toCells(pieces: Piece[]): Cell[] {
  const groups: Piece[][] = [];
  for (const piece of pieces) {
    const before = groups.at(-1)?.at(-1);
    // A long description can end right before the amount.
    const joins = before && piece.x - before.right < piece.height * CELL_GAP && !isAmount(piece.text);
    if (joins) groups.at(-1)!.push(piece);
    else groups.push([piece]);
  }
  return groups.map((group) => ({ text: joinText(group), x: group[0].x, right: group.at(-1)!.right }));
}
