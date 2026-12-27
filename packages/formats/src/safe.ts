/**
 * Spreadsheets run a cell as a formula when it starts with one of these. Search terms come from
 * strangers, so any file a person might open in Excel has to deal with them.
 */
const RISKY = /^[=+\-@\t\r]/;

export const looksLikeFormula = (text: string): boolean => RISKY.test(text);

/** For files people read: a leading apostrophe makes Excel show the text instead of running it. */
export const safeCell = (text: string): string => (looksLikeFormula(text) ? `'${text}` : text);

/**
 * For CSV files that go back to a platform: an apostrophe would change the keyword itself,
 * so a risky value is refused and the change is held back with a reason.
 */
export const formulaProblem = (text: string): string | null =>
  looksLikeFormula(text)
    ? `"${text.slice(0, 40)}" starts with a character that Excel would run as a formula, so it was left out of the file. Add it on the platform by hand.`
    : null;
