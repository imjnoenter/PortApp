// One reader per sheet tab. Each returns plain typed data and knows nothing about the others.
import { DEFAULT_PORT } from '../core/fifo.ts';
import { cleanPlan, parseTranche, parseTrim, planKey } from '../core/plan.ts';
import type { Plans } from '../core/plan.ts';
import type { Contribution, History, HoldingRow, PortfolioRow, Rating, Thesis, Tx } from '../core/types.ts';
import { bool, date, fetchTable, num, raw, str, time } from './gviz.ts';

/**
 * Analyst and fair-value targets: sheet columns the user refreshes about weekly (VLOOKUPs into the
 * 'from stock analysis' tab). Per symbol, not per row. A missing column or a blank / #N/A cell
 * simply leaves that field out.
 */
export interface Targets { low?: number; median?: number; high?: number; avg?: number; top?: number; lynch?: number; ms?: number }
export type TargetKey = keyof Targets;
/** Field, then the header names it may go by. Morningstar's is typed in by hand, not looked up. */
export const TARGET_FIELDS: [TargetKey, ...string[]][] = [
  ['low', 'Price Target (Low)'], ['median', 'Price Target (Median)'], ['high', 'Price Target (High)'],
  ['avg', 'Price Target'], ['top', 'Top Analyst Price Target'], ['lynch', 'Peter Lynch Fair Value'],
  ['ms', 'Morningstar Fair', 'Morningstar Fair Value'],
];
/** One entry per symbol, field by field: a value typed on any of a symbol's rows counts for all of them. */
export function targetsBySymbol(rows: readonly HoldingRow[]): Record<string, Targets> {
  const out: Record<string, Targets> = {};
  for (const r of rows) if (r.targets) out[r.symbol] = { ...r.targets, ...out[r.symbol] };
  return out;
}

/** One entry per symbol: a rating on any of a symbol's rows counts for all of them. */
export function ratingsBySymbol(rows: readonly HoldingRow[]): Record<string, Rating> {
  const out: Record<string, Rating> = {};
  for (const r of rows) if (r.rating) out[r.symbol] = { ...r.rating, ...out[r.symbol] };
  return out;
}

/** "89% / 9": the share of analysts rating it a buy, and how many analysts. Either part may be missing. */
export function parseStreet(s: string | null): Pick<Rating, 'buyPct' | 'analysts'> {
  const m = s?.match(/^\s*(\d+(?:\.\d+)?)\s*%?\s*(?:\/\s*(\d+))?/);
  if (!m) return {};
  const buyPct = +m[1], analysts = m[2] != null ? +m[2] : undefined;
  return { ...(buyPct >= 0 && buyPct <= 100 ? { buyPct } : {}), ...(analysts ? { analysts } : {}) };
}

/** Morningstar's details and PortTeam's own view, read off the row. Nothing set when the row has none. */
export function readRating(stars: number | null, moat: string | null, unc: string | null, type: string | null, day: string | null, street: string | null, style: string | null, aiView: string | null = null, aiValue: number | null = null): Rating | undefined {
  const r: Rating = {
    ...(stars != null && stars >= 1 && stars <= 5 ? { stars: Math.round(stars) } : {}),
    ...(moat ? { moat } : {}), ...(unc ? { uncertainty: unc } : {}), ...(type ? { msType: type } : {}),
    ...(day && /^\d{4}-\d{2}-\d{2}/.test(day) ? { msDate: day.slice(0, 10) } : {}),
    ...parseStreet(street),
    ...(style ? { style } : {}),
    ...(aiView ? { aiView } : {}), ...(aiValue != null && aiValue > 0 ? { aiValue } : {}),
  };
  return Object.keys(r).length ? r : undefined;
}

/** PortTeam's thesis columns on the Claude tab (written through the `updateTags` action). */
const THESIS_FIELDS: [keyof Thesis, string][] = [
  ['tier', 'Tier'], ['score', 'Score'], ['niche', 'Niche'], ['milestone', 'Milestone'], ['kill', 'Kill Criteria'], ['why', 'Thesis'],
];

export async function loadHoldings(sheetId: string, fresh = false): Promise<HoldingRow[]> {
  const t = await fetchTable(sheetId, 'Claude', fresh);
  const c = {
    portfolio: t.col('Portfolio'), symbol: t.col('Symbol'), name: t.col('Name'), sector: t.col('Sector'),
    industry: t.col('Industry'), category: t.col('Category'), custom: t.col('Theme', 'Custom'), myGroup: t.col('Risk Tier', 'My Group'),
    qty: t.col('Qty'), avg: t.col('Avg price'), target: t.col('Target Allocation'), price: t.col('Current price'),
    cap: t.col('Market Cap'), color: t.col('Color'), team: t.col('Team Target'),
    stars: t.col('MS Stars'), moat: t.col('MS Moat'), unc: t.col('MS Uncertainty'), msType: t.col('MS Type'),
    msDate: t.col('MS Report Date'), street: t.col('Street Buy % / Analysts', 'Street Buy %'), msStyle: t.col('MS Style'),
    aiView: t.col('AI View'), aiValue: t.col('AI Value'),
  };
  if (c.symbol < 0) throw new Error('The "Claude" tab has no Symbol column');
  const tc = TARGET_FIELDS.map(([k, ...names]) => [k, t.col(...names)] as const).filter(([, i]) => i >= 0);
  const thc = THESIS_FIELDS.map(([k, name]) => [k, t.col(name)] as const).filter(([, i]) => i >= 0);
  const out: HoldingRow[] = [];
  for (const r of t.rows) {
    const symbol = str(r, c.symbol)?.toUpperCase();
    if (!symbol) continue;
    const targets: Targets = {};
    for (const [k, i] of tc) { const v = num(r, i); if (v != null && v > 0) targets[k] = v; }
    const color = str(r, c.color)?.trim().toLowerCase();
    // A fraction (0.085 = 8.5%), as PortTeam writes it. A cell typed as a plain 8.5 is read as percent.
    const team = num(r, c.team);
    const rating = readRating(num(r, c.stars), str(r, c.moat), str(r, c.unc), str(r, c.msType), date(r, c.msDate), str(r, c.street), str(r, c.msStyle), str(r, c.aiView), num(r, c.aiValue));
    const thesis: Thesis = {};
    for (const [k, i] of thc) { const v = str(r, i)?.trim(); if (v) thesis[k] = v; }
    out.push({
      ...(Object.keys(targets).length ? { targets } : {}),
      ...(Object.keys(thesis).length ? { thesis } : {}),
      ...(color && /^#[0-9a-f]{6}$/.test(color) ? { color } : {}),
      ...(rating ? { rating } : {}),
      ...(team != null && team >= 0 && team <= 100 ? { teamTarget: team > 1 ? team / 100 : team } : {}),
      portfolio: str(r, c.portfolio) || DEFAULT_PORT, symbol,
      name: str(r, c.name), sector: str(r, c.sector), industry: str(r, c.industry),
      category: str(r, c.category), custom: str(r, c.custom), myGroup: str(r, c.myGroup),
      qty: num(r, c.qty), avgPrice: num(r, c.avg), target: num(r, c.target), price: num(r, c.price),
      marketCap: num(r, c.cap),
    });
  }
  return out;
}

/** The `Portfolios` registry. A sheet that predates it gets a single Long-Term portfolio. */
export async function loadRegistry(sheetId: string, fresh = false): Promise<PortfolioRow[]> {
  try {
    const t = await fetchTable(sheetId, 'Portfolios', fresh);
    const c = {
      id: t.col('id'), name: t.col('Name'), color: t.col('Color'), cash: t.col('Cash'),
      res: t.col('CashReserves'), fcd: t.col('FCD'), usd: t.col('USD'), cap: t.col('CapPct'),
    };
    const out: PortfolioRow[] = [];
    for (const r of t.rows) {
      const name = str(r, c.name);
      if (!name) continue;
      out.push({
        id: str(r, c.id) || name, name, color: str(r, c.color) || '',
        cash: num(r, c.cash) || 0, cashRes: num(r, c.res) || 0, fcd: num(r, c.fcd) || 0,
        usd: num(r, c.usd) || 0, capPct: num(r, c.cap) || 0,
      });
    }
    if (out.length) return out;
  } catch { /* fall through */ }
  return [{ id: 'long-term', name: DEFAULT_PORT, color: '', cash: 0, cashRes: 0, fcd: 0, usd: 0, capPct: 0 }];
}

export async function loadTransactions(sheetId: string, fresh = false): Promise<Tx[]> {
  const t = await fetchTable(sheetId, 'transactions', fresh);
  const c = {
    date: t.col('Date'), time: t.col('Time'), type: t.col('Type'), ticker: t.col('Ticker'), shares: t.col('Shares'),
    price: t.col('Price_Per_Share'), tv: t.col('Trade_Value'), port: t.col('Portfolio'),
    // Two spellings exist in the wild; reading only one silently makes every trade commissioned.
    free: t.col('Commission_Free', 'No Commission'), note: t.col('Note'),
  };
  const out: Tx[] = [];
  t.rows.forEach((r, i) => {
    const dateStr = date(r, c.date), ticker = str(r, c.ticker)?.toUpperCase();
    if (!dateStr || !ticker) return;
    out.push({
      row: i + 2, dateStr, time: time(r, c.time), type: str(r, c.type) || 'Buy', ticker,
      shares: num(r, c.shares) || 0, price: num(r, c.price) || 0, tradeValue: num(r, c.tv),
      portfolio: str(r, c.port) || DEFAULT_PORT, commissionFree: bool(r, c.free), note: str(r, c.note) || '',
    });
  });
  return out;
}

export async function loadHistory(sheetId: string): Promise<History> {
  const t = await fetchTable(sheetId, 'History');
  const c = { date: t.col('Date'), sym: t.col('Ticker', 'Symbol'), close: t.col('Close'), div: t.col('Dividend'), split: t.col('Split') };
  const h: History = { prices: {}, dividends: {}, splits: {} };
  for (const r of t.rows) {
    const d = date(r, c.date), sym = str(r, c.sym);
    if (!d || !sym) continue;
    const close = num(r, c.close), div = num(r, c.div);
    if (close != null && close > 0) (h.prices[sym] ||= {})[d] = close;
    if (div != null && div > 0) (h.dividends[sym] ||= {})[d] = div;
    const split = num(r, c.split);
    if (split != null && split > 0 && split !== 1) (h.splits![sym] ||= {})[d] = split;
  }
  return h;
}

/** Positional on purpose: the header row can come back as data when gviz can't type the columns. */
export async function loadContributions(sheetId: string, fresh = false): Promise<Contribution[]> {
  try {
    const t = await fetchTable(sheetId, 'Contributions', fresh);
    const offset = raw(t.rows[0] || [], 0) === 'Portfolio' ? 1 : 2;
    const out: Contribution[] = [];
    t.rows.forEach((r, i) => {
      const portfolio = str(r, 0);
      if (!portfolio || portfolio === 'Portfolio') return;
      out.push({
        row: i + offset, portfolio, date: date(r, 1) || '', type: str(r, 2) || '', amount: num(r, 3) || 0,
        currency: (str(r, 4) || '').toUpperCase(), note: str(r, 5) || '',
        thb: num(r, 6), usd: num(r, 7), rate: num(r, 8),
      });
    });
    return out;
  } catch { return []; }   // the tab is optional
}

export async function loadFxRate(): Promise<number | null> {
  try {
    const j = await (await fetch('https://open.er-api.com/v6/latest/USD')).json();
    const r = j?.rates?.THB;
    return typeof r === 'number' && r > 0 ? r : null;
  } catch { return null; }
}

// ── GICS overlay: official sector / sub-industry for S&P 1500 names, from a static file ──

export type GicsMap = Record<string, { sector?: string; subIndustry?: string }>;
const GICS_KEY = 'gicsMap.v1', GICS_TTL = 7 * 864e5;

export async function loadGics(): Promise<GicsMap> {
  try {
    const c = JSON.parse(localStorage.getItem(GICS_KEY) || 'null');
    if (c?.data && Date.now() - c.ts < GICS_TTL) return c.data;
  } catch { /* refetch */ }
  try {
    const data = await (await fetch('https://raw.githubusercontent.com/imjnoenter/gics-data/main/gics.json')).json();
    try { localStorage.setItem(GICS_KEY, JSON.stringify({ ts: Date.now(), data })); } catch { /* quota */ }
    return data;
  } catch { return {}; }
}

const YAHOO_TO_GICS: Record<string, string> = {
  'Technology': 'Information Technology', 'Financial Services': 'Financials', 'Healthcare': 'Health Care',
  'Consumer Cyclical': 'Consumer Discretionary', 'Consumer Defensive': 'Consumer Staples', 'Basic Materials': 'Materials',
};

export function applyGics(rows: readonly HoldingRow[], gics: GicsMap): HoldingRow[] {
  return rows.map(r => {
    const g = gics[r.symbol];
    const sector = g?.sector || (r.sector ? YAHOO_TO_GICS[r.sector] || r.sector : null);
    const industry = g?.subIndustry || r.industry;
    return sector === r.sector && industry === r.industry ? r : { ...r, sector, industry };
  });
}

/** The `Plan` tab, read by position: its header can come back as data, and Portfolio is the last column. */
export async function loadPlans(sheetId: string, fresh = false): Promise<Plans> {
  try {
    const t = await fetchTable(sheetId, 'Plan', fresh);
    const out: Plans = {};
    for (const r of t.rows) {
      const sym = str(r, 0);
      if (!sym || sym === 'Symbol') continue;
      const tranches = [];
      for (let i = 3; i <= 15; i++) tranches.push(parseTranche(raw(r, i)));
      const trims = [16, 17, 18].map(i => {
        const cell = r[i];
        if (!cell || (cell.v == null && !cell.f)) return null;
        // Sheets turns "70:50" into a duration; the formatted text still holds what was typed.
        return parseTrim(typeof cell.v === 'number' ? cell.f || '' : String(cell.v ?? ''));
      }).filter(x => x != null);
      out[planKey(str(r, 19) || DEFAULT_PORT, sym.toUpperCase())] = cleanPlan({ sl: num(r, 1), note: str(r, 2) || '', tranches, trims });
    }
    return out;
  } catch { return {}; }   // the tab is optional
}

export type Period = '1M' | '3M' | 'YTD' | '1Y' | '3Y' | '5Y';
export const PERIODS: Period[] = ['1M', '3M', 'YTD', '1Y', '3Y', '5Y'];
/** Trailing returns per symbol, in percent, from the `Returns` tab the backend refreshes daily. */
export type Returns = Record<string, Partial<Record<Period, number | null>>>;

export async function loadReturns(sheetId: string): Promise<Returns> {
  try {
    const t = await fetchTable(sheetId, 'Returns');
    const sym = t.col('Symbol'), cols = PERIODS.map(p => t.col(p));
    const out: Returns = {};
    for (const r of t.rows) {
      const s = str(r, sym);
      if (s && s !== 'Symbol') out[s] = Object.fromEntries(PERIODS.map((p, i) => [p, num(r, cols[i])]));
    }
    return out;
  } catch { return {}; }
}

export interface CalEvent { symbol: string; earnings: string | null; earningsEnd: string | null; time: string; exDiv: string | null }

export async function loadCalendar(sheetId: string): Promise<CalEvent[]> {
  try {
    const t = await fetchTable(sheetId, 'Calendar');
    const c = { sym: t.col('Symbol'), e: t.col('EarningsDate'), end: t.col('EarningsDateEnd'), time: t.col('Time'), x: t.col('ExDivDate') };
    const out: CalEvent[] = [];
    for (const r of t.rows) {
      const symbol = str(r, c.sym);
      if (!symbol || symbol === 'Symbol') continue;
      out.push({ symbol, earnings: date(r, c.e), earningsEnd: date(r, c.end), time: str(r, c.time) || '', exDiv: date(r, c.x) });
    }
    return out;
  } catch { return []; }
}

/** One row of the daily news sheet (a separate spreadsheet, tab `DailyNews`). */
export interface NewsItem { date: string; symbol: string; level: string; headline: string; summary: string; thesis: string; side: NewsSide | null; url: string }
export type NewsSide = 'bull' | 'bear' | 'neutral';

/** ThesisCheck opens with its verdict, `[BULL] …`: split that off so it can be shown as a tag. Older rows have none. */
export function newsSide(text: string): { side: NewsSide | null; thesis: string } {
  const m = /^\s*\[(bull|bear|neutral)(?:ish)?\]\s*/i.exec(text);
  return m ? { side: m[1].toLowerCase() as NewsSide, thesis: text.slice(m[0].length) } : { side: null, thesis: text };
}

/** `NONE` rows are the sheet's "nothing happened" placeholders: kept, so a quiet day reads as checked. */
export async function loadNews(sheetId: string): Promise<NewsItem[]> {
  try {
    const t = await fetchTable(sheetId, 'DailyNews');
    const c = { d: t.col('Date'), s: t.col('Symbol'), l: t.col('AlertLevel'), h: t.col('Headline'), sum: t.col('Summary'), th: t.col('ThesisCheck'), u: t.col('SourceUrl') };
    const out: NewsItem[] = [];
    for (const r of t.rows) {
      const symbol = str(r, c.s), d = date(r, c.d);
      if (!symbol || symbol === 'Symbol' || !d) continue;
      const url = str(r, c.u) || '';
      out.push({ date: d, symbol, level: (str(r, c.l) || '').toUpperCase(), headline: str(r, c.h) || '', summary: str(r, c.sum) || '', ...newsSide(str(r, c.th) || ''), url: /^https?:\/\//.test(url) ? url : '' });
    }
    return out;
  } catch { return []; }
}

/** A symbol's news from the sheet's last `days` runs (not calendar days, so a weekend doesn't empty it), newest first. */
export function recentNews(all: NewsItem[], sym: string, days = 3): NewsItem[] {
  const runs = [...new Set(all.map(n => n.date))].sort().reverse().slice(0, days);
  const keep = new Set(runs);
  return all.filter(n => n.symbol === sym && keep.has(n.date)).sort((a, b) => b.date.localeCompare(a.date));
}
