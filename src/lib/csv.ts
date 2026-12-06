/**
 * CSV encoding for exports that are opened in spreadsheet applications.
 *
 * Every field is double-quoted (inner quotes doubled), so commas, quotes and line breaks in
 * values cannot shift columns. Values starting with a character a spreadsheet treats as the
 * start of a formula (= + - @, tab, carriage return) get a leading single quote, so a crafted
 * project name or alert message such as `=HYPERLINK(...)` is shown as text instead of being
 * evaluated (CSV/formula injection, OWASP).
 */
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | boolean | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsvRow(values: ReadonlyArray<string | number | boolean | null | undefined>): string {
  return values.map(csvCell).join(',');
}
