// How one portfolio is split between its holdings, now and once a trade in one of them has run.

export interface AllocRow { symbol: string; now: number; after: number }

/**
 * `then` is what `symbol` would be worth afterwards, or null when nothing is planned. The trade
 * swaps cash for shares inside the portfolio, so the total holds, except that a buy larger than the
 * cash brings the difference in from outside. Fees are left out: they are far below a rounding step.
 */
export function allocationAfter(holdings: readonly { symbol: string; currentValue: number }[], cash: number, symbol: string, then: number | null) {
  const value = holdings.find(p => p.symbol === symbol)?.currentValue ?? 0;
  const moved = then == null ? 0 : then - value;
  const cashThen = Math.max(0, cash - moved);
  const stocks = holdings.reduce((s, p) => s + p.currentValue, 0);
  const total = stocks + cash, totalThen = stocks + moved + cashThen;
  const share = (v: number, of: number) => of > 0 ? v / of * 100 : 0;
  const rows: AllocRow[] = holdings.map(p => ({
    symbol: p.symbol, now: share(p.currentValue, total), after: share(p.symbol === symbol ? value + moved : p.currentValue, totalThen),
  }));
  if (moved > 0 && !holdings.some(p => p.symbol === symbol)) rows.push({ symbol, now: 0, after: share(moved, totalThen) });
  rows.sort((a, b) => b.after - a.after || a.symbol.localeCompare(b.symbol));
  return { rows, cash: cashThen, cashNow: share(cash, total), cashAfter: share(cashThen, totalThen) };
}
