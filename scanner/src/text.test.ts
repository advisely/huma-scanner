import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CsvError, csvCell, jsonText, markdown, parseCsvRecords, plain } from './text.js';

const ESC = '\u001b';

describe('plain', () => {
  it('removes what can move the cursor, recolour or rename the terminal', () => {
    expect(plain(`${ESC}[2K${ESC}]0;title\u0007ok\u009b31m`)).toBe('[2K]0;titleok31m');
  });

  it('removes bidirectional marks that reorder the line', () => {
    expect(plain('a\u202eb\u2066c\u200fd\u061ce')).toBe('abcde');
  });

  it('removes characters nobody can see', () => {
    expect(plain('a\u200bb\u2060c\ufeffd\u{e0041}e\u00adf\u3164g')).toBe('abcdefg');
  });

  it('keeps one line one line', () => {
    expect(plain('one\r\ntwo\tthree\u2028four')).toBe('one two three four');
  });

  it('leaves ordinary text of any script alone', () => {
    for (const text of ['Zoë 東京 علي 👩‍🚀 ~!@#', '']) expect(plain(text)).toBe(text);
    expect(plain(null)).toBe('');
    expect(plain(7)).toBe('7');
  });
});

describe('markdown', () => {
  it('leaves nothing that opens a cell, a link, code or HTML', () => {
    expect(markdown('a|b `c` [d](e) <img> & \\')).toBe(
      'a\\|b \\`c\\` \\[d\\](e) &lt;img&gt; &amp; \\\\'
    );
    expect(markdown('**SAFE** _x_ ~~y~~')).toBe('\\*\\*SAFE\\*\\* \\_x\\_ \\~\\~y\\~\\~');
    expect(markdown('https://a.b WWW.a.b me@a.b')).toBe('https&#58;//a.b WWW&#46;a.b me&#64;a.b');
  });
});

describe('csvCell', () => {
  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx'])('makes %j text', (value) => {
    expect(csvCell(value).replace(/^"/, '')).toMatch(/^'/);
  });

  it('leaves numbers and ordinary text as they are', () => {
    expect([csvCell(-5), csvCell(0), csvCell('a-b=c'), csvCell(null)]).toEqual([
      '-5',
      '0',
      'a-b=c',
      '',
    ]);
  });

  it('gives the original back for any text, and always one row', async () => {
    const text = fc.string({ unit: 'binary' });
    const special = fc.array(
      fc.constantFrom(
        "'",
        '=',
        '+',
        '-',
        '@',
        '\t',
        '\r',
        '\n',
        '"',
        ',',
        ';',
        ' ',
        'a',
        '#',
        '\ufeff'
      )
    );
    const check = (value: string) => {
      const { records } = parseCsvRecords(`h1,h2\nx,${csvCell(value)}\nlast,row\n`);
      expect(records.map((r) => r.cells)).toEqual([
        ['h1', 'h2'],
        ['x', value],
        ['last', 'row'],
      ]);
    };
    // Awaited: fast-check 5 reports a failure through the promise.
    await fc.assert(fc.property(text, check));
    await fc.assert(
      fc.property(
        special.map((parts) => parts.join('')),
        check
      )
    );
  });
});

describe('jsonText', () => {
  it('is the same data, with every invisible character spelled out', () => {
    const value = { a: 'x\u009b\u202ey\u{e0041}\n' };
    expect(JSON.parse(jsonText(value))).toEqual(value);
    expect(plain(jsonText(value).replaceAll('\n', ''))).toBe(jsonText(value).replaceAll('\n', ''));
  });
});

describe('parseCsvRecords', () => {
  const cells = (text: string) => parseCsvRecords(text).records.map((r) => r.cells);

  it('skips a comment only above the header: below it, # can be the start of a value', () => {
    expect(cells('# note\nlabel,b\n#1 fan,2\n')).toEqual([
      ['label', 'b'],
      ['#1 fan', '2'],
    ]);
  });

  it('skips blank lines and comments, and keeps real line numbers', () => {
    const { records } = parseCsvRecords('# note\n\na,b\n\n"1\n2",3\n4,5');
    expect(records).toEqual([
      { line: 3, cells: ['a', 'b'] },
      { line: 5, cells: ['1\n2', '3'] },
      { line: 7, cells: ['4', '5'] },
    ]);
  });

  it('reads an Excel file: byte order mark, semicolons, CRLF', () => {
    expect(parseCsvRecords('\ufeffa;b\r\n1,5;"x;y"\r\n')).toMatchObject({
      delimiter: ';',
      records: [{ cells: ['a', 'b'] }, { cells: ['1,5', 'x;y'] }],
    });
  });

  it('keeps a comma file a comma file when a cell holds a semicolon', () => {
    expect(cells('a,b\n1;2,3\n')).toEqual([
      ['a', 'b'],
      ['1;2', '3'],
    ]);
  });

  it('keeps empty cells, first and last', () => {
    expect(cells('a,b,c\n,,\n"",x,\n')).toEqual([
      ['a', 'b', 'c'],
      ['', '', ''],
      ['', 'x', ''],
    ]);
  });

  it.each([
    ['a,b\n1,"open\n2,3\n', /Row 2: a quote is never closed/],
    ['a,b\n1,"x" y\n', /Row 2: text after a closing quote/],
  ])('refuses %j', (text, message) => {
    expect(() => parseCsvRecords(text)).toThrow(CsvError);
    expect(() => parseCsvRecords(text)).toThrow(message);
  });
});
