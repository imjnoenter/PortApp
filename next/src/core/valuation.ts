// Valuation: what the sheet's price targets and fair values say about one symbol's price. Pure; the
// symbol window's Valuation tab draws it.

/** The sheet's target columns for one symbol (see data/sheets.ts `Targets`). */
export interface TargetSet { low?: number; median?: number; high?: number; avg?: number; top?: number; lynch?: number; ms?: number }

const good = (v: number | undefined): v is number => typeof v === 'number' && isFinite(v) && v > 0;

/** The middle value: the mean of the two middle ones when the count is even. */
export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * The analysts' consensus: their median target, else their average. The median is preferred
 * because one outlier on a thin panel moves an average a long way.
 */
export const consensus = (t: TargetSet | undefined) => good(t?.median) ? t.median : good(t?.avg) ? t.avg : null;

/**
 * One fair value made of the independent views the sheet holds: the analysts' consensus, Morningstar,
 * Peter Lynch. Their median, so no single method decides it. The top analyst's target is not one of
 * them: it is a pick from the same panel, chosen for its record, and would count the analysts twice.
 */
export function blendedFair(t: TargetSet | undefined): { value: number; from: ('analysts' | 'ms' | 'lynch')[] } | null {
  if (!t) return null;
  const parts: [('analysts' | 'ms' | 'lynch'), number | null][] = [['analysts', consensus(t)], ['ms', good(t.ms) ? t.ms : null], ['lynch', good(t.lynch) ? t.lynch : null]];
  const have = parts.filter((p): p is ['analysts' | 'ms' | 'lynch', number] => p[1] != null);
  const value = median(have.map(p => p[1]));
  return value == null ? null : { value, from: have.map(p => p[0]) };
}

/** How PortTeam's stance reads: for the stock, against it, or neither. */
export const viewTone = (view: string | null | undefined): 'gain' | 'loss' | '' =>
  /^(long|buy)\b/i.test(view?.trim() ?? '') ? 'gain' : /^(avoid|short|sell)\b/i.test(view?.trim() ?? '') ? 'loss' : '';

export type Band = 'under' | 'fair' | 'over';
/** Within this much of fair value either way reads as fairly valued. */
export const FAIR_BAND = 0.1;

/** Where a price sits against a fair value: the upside to it in percent, and which band that is. */
export function verdict(price: number | null | undefined, fair: number | null | undefined): { upside: number; ratio: number; band: Band } | null {
  if (!good(price ?? undefined) || !good(fair ?? undefined)) return null;
  const ratio = price! / fair!, upside = (fair! / price! - 1) * 100;
  return { upside, ratio, band: ratio < 1 - FAIR_BAND ? 'under' : ratio > 1 + FAIR_BAND ? 'over' : 'fair' };
}

/**
 * How far apart the analysts are: the width of their low-to-high range as a share of the consensus.
 * Narrow means they broadly agree; wide means the consensus is a compromise between camps.
 */
export function spread(t: TargetSet | undefined): number | null {
  const c = consensus(t);
  return c && good(t?.low) && good(t?.high) && t.high >= t.low ? (t.high - t.low) / c * 100 : null;
}

/** Each symbol's upside to its analyst consensus, highest first. Symbols with no target or price drop out. */
export function upsideRanking(targets: Record<string, TargetSet>, prices: Record<string, number | null | undefined>, symbols: readonly string[]) {
  const out: { symbol: string; upside: number; price: number; target: number }[] = [];
  for (const s of symbols) {
    const c = consensus(targets[s]), p = prices[s];
    if (c && good(p ?? undefined)) out.push({ symbol: s, upside: (c / p! - 1) * 100, price: p!, target: c });
  }
  return out.sort((a, b) => b.upside - a.upside || a.symbol.localeCompare(b.symbol));
}
