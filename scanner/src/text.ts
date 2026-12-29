// Text that came from a file someone else wrote (a wallet list, a corpus, a report)
// must not be able to change what a terminal, a spreadsheet or a Markdown viewer
// does. Each destination has its own function here.

// Controls, line separators, and everything Unicode draws as nothing, which includes the
// bidirectional marks that make "exe.txt" read as "txt.exe". The joiners U+200C and
// U+200D and the variation selectors stay: emoji and several scripts need them.
const CONTROL =
  /(?!\u200c|\u200d|\p{Variation_Selector})[\p{Cc}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu;

/** One line of plain text: line breaks and tabs become a space, other controls go. */
export function plain(value: unknown): string {
  return String(value ?? '')
    .replace(/[\t\n\r\u0085\u2028\u2029]+/g, ' ')
    .replace(CONTROL, '');
}

/** The same JSON data, with invisible characters written as \u escapes. */
export function jsonText(value: unknown): string {
  // JSON escapes everything below U+0020 itself, so a line break here is indentation.
  return JSON.stringify(value, null, 2).replace(CONTROL, (char) =>
    char === '\n'
      ? char
      : char
          .split('')
          .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
          .join('')
  );
}

/** Plain text that Markdown shows as typed: no table cell, link, code, style or HTML. */
export function markdown(value: unknown): string {
  return (
    plain(value)
      .replace(/[\\`|[\]*_~]/g, '\\$&')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      // Viewers turn bare addresses into links.
      .replace(/:(?=\/\/)/g, '&#58;')
      .replace(/(?<=www)\./gi, '&#46;')
      .replace(/@/g, '&#64;')
  );
}

// A spreadsheet runs a cell that starts with one of these. One apostrophe in front
// makes it text. A cell that already looks escaped gets one more, so that reading
// the file back always gives the original.
const FORMULA = /^'*[=+\-@\t\r]/;

/** One CSV cell. Numbers stay numbers. */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const text = FORMULA.test(value) ? `'${value}` : value;
  return /[",;\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export class CsvError extends Error {}

export interface CsvRecord {
  /** Line in the file where the record starts, counted from 1. */
  line: number;
  cells: string[];
}

/**
 * Most often a quote that was never closed. Reading on would turn the rows in between into
 * a part of that value.
 *
 * @throws CsvError when a value holds a line break.
 */
export function refuseSeveralLines({ line, cells }: CsvRecord): void {
  if (cells.some((cell) => /[\r\n]/.test(cell))) {
    throw new CsvError(
      `Row ${line}: a value runs over several lines. Put it on one line, or close its quote.`
    );
  }
}

/**
 * Read a CSV: quoted cells may hold delimiters, line breaks and "" for a quote.
 * Blank lines, and lines above the header that start with #, are skipped. Without a comma
 * in the header, the delimiter is `;` (Excel writes that in many countries) or a tab.
 *
 * @throws CsvError on a quote that is never closed, or a header over several lines.
 */
export function parseCsvRecords(text: string): { delimiter: string; records: CsvRecord[] } {
  const src = text.replace(/^\ufeff/, '');
  const headerLine = src.split(/\r\n?|\n/).find((l) => l.trim() && !l.trim().startsWith('#')) ?? '';
  const delimiter = [',', ';', '\t'].find((d) => headerLine.includes(d)) ?? ',';

  // The length of the line break at a position, 0 for none. A lone \r is one too: left in a
  // cell, it would hide the row that follows it.
  const lineBreak = (at: number) => {
    if (src[at] === '\r') return src[at + 1] === '\n' ? 2 : 1;
    return src[at] === '\n' ? 1 : 0;
  };

  const records: CsvRecord[] = [];
  let line = 1;
  let i = 0;
  while (i < src.length) {
    let end = i;
    while (end < src.length && !lineBreak(end)) end++;
    const rest = src.slice(i, end).trim();
    if (rest === '' || (records.length === 0 && rest.startsWith('#'))) {
      i = end + lineBreak(end);
      line++;
      continue;
    }
    const record: CsvRecord = { line, cells: [] };
    for (let more = true; more; ) {
      let cell = '';
      while (src[i] === ' ') i++;
      if (src[i] === '"') {
        const start = line;
        for (i++; ; i++) {
          if (i >= src.length) throw new CsvError(`Row ${start}: a quote is never closed`);
          if (src[i] === '\n') line++;
          if (src[i] !== '"') cell += src[i];
          else if (src[i + 1] === '"') cell += src[i++];
          else break;
        }
        i++;
      } else {
        const from = i;
        while (i < src.length && src[i] !== delimiter && !lineBreak(i)) i++;
        cell = src.slice(from, i).trim();
      }
      while (i < src.length && src[i] !== delimiter && !lineBreak(i)) {
        if (src[i]!.trim() !== '') {
          throw new CsvError(`Row ${record.line}: text after a closing quote`);
        }
        i++;
      }
      record.cells.push(FORMULA.test(cell) && cell.startsWith("'") ? cell.slice(1) : cell);
      more = src[i] === delimiter;
      i += more ? 1 : lineBreak(i);
    }
    line++;
    if (records.length === 0) refuseSeveralLines(record);
    records.push(record);
  }
  return { delimiter, records };
}
