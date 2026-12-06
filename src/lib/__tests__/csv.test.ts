/**
 * @jest-environment node
 */
import { csvCell, toCsvRow } from '../csv';

describe('csvCell', () => {
  it('always double-quotes and doubles inner quotes', () => {
    expect(csvCell('plain')).toBe('"plain"');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell(42)).toBe('"42"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
  });

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tcmd', '\rcmd', '=HYPERLINK("http://x","y")'])(
    'neutralises formula-like value %j with a leading quote',
    (value) => {
      const cell = csvCell(value);
      expect(cell.startsWith(`"'`)).toBe(true);
      expect(cell).toBe(`"'${value.replace(/"/g, '""')}"`);
    }
  );

  it('leaves values that only contain formula characters later alone', () => {
    expect(csvCell('a=b')).toBe('"a=b"');
    expect(csvCell('2026-12-01T00:00:00.000Z')).toBe('"2026-12-01T00:00:00.000Z"');
  });
});

describe('toCsvRow', () => {
  it('joins quoted cells with commas', () => {
    expect(toCsvRow(['a', '=b', null])).toBe(`"a","'=b",""`);
  });
});
