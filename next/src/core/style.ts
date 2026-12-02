// Morningstar's investment style box: three sizes down, three styles across. PortfolioTeam writes
// each stock's box into the sheet's "MS Style" column as text, e.g. "Mid Growth".

export const SIZES = ['Large', 'Mid', 'Small'] as const;
export const STYLES = ['Value', 'Core', 'Growth'] as const;

/** Row (0 Large … 2 Small) and column (0 Value … 2 Growth) of a style-box label; null if it isn't one. */
export function parseStyle(s: string | null | undefined): { size: number; style: number; label: string } | null {
  const w = (s || '').toLowerCase();
  const size = w.includes('large') || w.includes('giant') ? 0 : w.includes('mid') ? 1 : w.includes('small') || w.includes('micro') ? 2 : -1;
  // Morningstar says "Blend" for funds and "Core" for stocks; both are the middle column.
  const style = w.includes('value') ? 0 : w.includes('core') || w.includes('blend') ? 1 : w.includes('growth') ? 2 : -1;
  if (size < 0 || style < 0) return null;
  return { size, style, label: `${(SIZES as readonly string[])[size]} ${(STYLES as readonly string[])[style]}` };
}

/**
 * Money in each of the nine boxes, plus what could not be placed. Each item is a holding's value and
 * its style label. Shares are of everything passed in, unplaced included, so the nine cells and the
 * unplaced remainder add up to 100.
 */
export function styleGrid<T>(items: readonly T[], value: (x: T) => number, label: (x: T) => string | null | undefined) {
  const cells = SIZES.map(() => STYLES.map(() => ({ value: 0, members: [] as T[] })));
  let total = 0, unplaced = 0;
  const out: T[] = [];
  for (const x of items) {
    const v = Math.max(0, value(x));
    total += v;
    const at = parseStyle(label(x));
    if (!at) { unplaced += v; out.push(x); continue; }
    cells[at.size][at.style].value += v;
    cells[at.size][at.style].members.push(x);
  }
  const share = (v: number) => total > 0 ? v / total * 100 : 0;
  return {
    cells: cells.map(row => row.map(c => ({ ...c, pct: share(c.value) }))),
    total, unplaced, unplacedPct: share(unplaced), unplacedItems: out,
    /** Totals by size (rows) and by style (columns), in percent. */
    bySize: cells.map(row => share(row.reduce((s, c) => s + c.value, 0))),
    byStyle: STYLES.map((_, j) => share(cells.reduce((s, row) => s + row[j].value, 0))),
  };
}
