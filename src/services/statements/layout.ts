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
export type PdfPage = { getTextContent(options: object): Promise<{ items: PdfItem[] }> };

/** Units of height within which two pieces are on the same line. */
const SAME_LINE = 2;
// Shares of the letter height. A space is about 0.28 of it, and the narrowest
// gap between two columns 0.7.
const WORD_GAP = 0.18;
const CELL_GAP = 0.6;

// At most 12 digits before the point, which is exact as a number.
const AMOUNT = /^(?:PHP)?(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})\.\d{2}$/;

/** Far more than a real statement has. File size alone does not limit it. */
export const MAX_PAGES = 500;

/** Milliseconds for all the reading of one PDF. A real statement takes about a second. */
const MAX_READING_TIME = 10_000;

/**
 * When the reading of a PDF has to be done, on the clock of performance.now().
 * Readings of the same file share one, and it is compared before each page.
 */
export const readingDeadline = () => performance.now() + MAX_READING_TIME;

/** Its message is for the user. */
export class StatementTooLongError extends Error {
  constructor(message = 'This statement is too long to read at once. Download it again for a shorter period.') {
    super(message);
  }
}

/** Call it before reading a page. */
export function checkDeadline(deadline: number) {
  if (performance.now() > deadline) throw new StatementTooLongError();
}

export const compact = (text: string) => text.replace(/\s+/g, '');
export const isAmount = (text: string) => AMOUNT.test(compact(text));
/** "PHP 1,234.56" as 123456, so that sums are exact. */
export const centavos = (amount: string) => Number(amount.replace(/\D/g, ''));

type PdfOptions = { pagerender?: (page: PdfPage) => Promise<string>; max?: number };

/**
 * The only way to open a PDF. pdf-parse gets a plain copy of the bytes and never a
 * Buffer: small ones share their memory, and it then reads the wrong part of it.
 */
export async function openPdf(bytes: Uint8Array, options: PdfOptions = {}): Promise<{ text: string; numpages: number }> {
  return pdfParse(new Uint8Array(bytes), options);
}

/** Hands over the lines of each page in turn, top to bottom, until `onPage` throws. */
export async function readPages(bytes: Uint8Array, onPage: (lines: Line[]) => void, deadline = readingDeadline()): Promise<void> {
  let read = 0;
  let failure: unknown = null;
  const { numpages } = await openPdf(bytes, {
    max: MAX_PAGES,
    pagerender: async (page) => {
      if (failure) return '';
      try {
        checkDeadline(deadline);
        const { items } = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: true });
        onPage(toLines(items));
        read++;
      } catch (error) {
        failure = error;
      }
      return '';
    },
  });
  // pdf-parse passes over a page that fails, which would lose its rows unseen.
  if (failure) throw failure;
  if (numpages > MAX_PAGES) throw new StatementTooLongError();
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
