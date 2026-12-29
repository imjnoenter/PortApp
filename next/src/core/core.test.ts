import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feesOn } from './fees.ts';
import { fifoWalk, fifoBasis, fifoAfterTrade, fifoAverages, fifoKey } from './fifo.ts';

test('fifoAverages: planned buys average in, planned sales retire the oldest lots', () => {
  const basis = { qty: 20, cost: 300, avg: 15, lots: [[10, 10, '2026-01-01', 0], [10, 20, '2026-02-01', 0]] as [number, number, string, number][] };
  // Buys: 20 @ 15 avg, + 20 @ 5 → 400 / 40 = 10; then + 10 @ 4 → 440 / 50 = 8.8.
  assert.deepEqual(fifoAverages(basis, 20, 15, [{ type: 'Buy', shares: 20, price: 5 }, { type: 'Buy', shares: 10, price: 4 }]), [10, 8.8]);
  // Sales: selling 10 retires the $10 lot first, leaving the $20 one; selling the rest leaves nothing.
  assert.deepEqual(fifoAverages(basis, 20, 15, [{ type: 'Sell', shares: 10, price: 30 }, { type: 'Sell', shares: 10, price: 40 }]), [20, null]);
  // Without a ledger basis: the holding as one lot, so a sale leaves the average where it was.
  assert.deepEqual(fifoAverages(null, 20, 15, [{ type: 'Sell', shares: 5, price: 30 }]), [15]);
});
import { buildModel, computeLimits, rowsForView, targetDollar } from './model.ts';
import { activityFeed } from './feed.ts';
import type { Book } from './model.ts';
import { PriceIndex, benchmark, cashFlow, computeDividends, computeIRR, ledgerMoves, monthlyReturns, realizedSales, realizedTotals, returnSeries, dailyBars } from './analytics.ts';
import { session, sessionDay, tradeDate, weekStart } from './market.ts';
import { squarify } from './treemap.ts';
import { blendedFair, consensus, spread, upsideRanking, verdict } from './valuation.ts';
import { planAlerts } from './alerts.ts';
import { addZone, clearCards, moveCard, newBoard, onBoard, readBoard, removeCard, removeZone, shiftZone, updateZone } from './board.ts';
import { blendedHoldings, trueExposure } from './etf.ts';
import { betas, closedTrades, concentration, correlation, groupPnl, holdingsPerf, stopCover, stressTest } from './insights.ts';
import { addDays } from './market.ts';
import { applyTransfer, contribRow, contribSig, dropContrib, replaceTx, setDetails, setTargets, txSig } from './edits.ts';
import { cleanPlan, nextTranche, parseTranche, parseTrim, planIsEmpty, planStrings, trancheDollars } from './plan.ts';
import { allocChanges, allocEqual, allocFillRest, allocGroups, allocMatchCurrent, allocReset, allocRoom, allocScale, allocSet, allocTotal, allocUseTeam } from './alloc.ts';
import type { AllocRow } from './alloc.ts';
import { applyTrade, newPins, pinRows, pinTxs, pinWallet, tradeEffect } from './trade.ts';
import type { TradeInput } from './trade.ts';
import type { HoldingRow, PortfolioRow, Tx } from './types.ts';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

let rowN = 1;
const tx = (dateStr: string, type: string, ticker: string, shares: number, price: number, portfolio = 'Long-Term', extra: Partial<Tx> = {}): Tx =>
  ({ row: ++rowN, dateStr, time: '', type, ticker, shares, price, tradeValue: shares * price, portfolio, commissionFree: false, note: '', ...extra });

const row = (portfolio: string, symbol: string, qty: number | null, avgPrice: number | null, price: number | null, extra: Partial<HoldingRow> = {}): HoldingRow =>
  ({ portfolio, symbol, name: null, sector: null, industry: null, category: null, custom: null, myGroup: null, qty, avgPrice, target: null, price, marketCap: null, ...extra });

const port = (name: string, extra: Partial<PortfolioRow> = {}): PortfolioRow =>
  ({ id: name, name, color: '', cash: 0, cashRes: 0, fcd: 0, usd: 0, capPct: 0, ...extra });

test('fees: VAT is still owed on a waived commission', () => {
  near(feesOn(1000).total, 1.5 + 0.105);
  const free = feesOn(1000, true);
  assert.equal(free.comm, 0);
  near(free.tax, 0.105);
});

test('fifo: same-day buys compress, sells retire oldest first', () => {
  const r = fifoWalk([
    tx('2026-01-02', 'Buy', 'A', 1, 100),
    tx('2026-01-02', 'Buy', 'A', 1, 110),   // same day → one lot @105
    tx('2026-01-05', 'Buy', 'A', 2, 130),
    tx('2026-01-09', 'Sell', 'A', 3, 150),  // retires 2@105 + 1@130
  ]);
  const b = fifoBasis(r, 'Long-Term', 'A', 1)!;
  near(b.qty, 1); near(b.avg, 130);
  near(r.sells[0].costOut, 2 * 105 + 130);
  // a rolling average would have said (100+110+260)/4 = 117.5 for the remainder
});

test('fifo: a split multiplies held lots, keeps their cost, and only touches its own symbol', () => {
  const txs = [
    tx('2026-01-02', 'Buy', 'A', 1, 300),
    tx('2026-01-05', 'Buy', 'A', 1, 360),
    tx('2026-01-05', 'Buy', 'B', 2, 50),
    tx('2026-01-06', 'Buy', 'A', 1, 330, 'Trade'),
    tx('2026-01-09', 'Sell', 'A', 0.5, 400),          // before the split: half an old share
    tx('2026-02-03', 'Sell', 'A', 1.5, 140),          // after: one and a half new shares
  ];
  const r = fifoWalk(txs, { A: { '2026-02-01': 3 } });
  // Long-Term: 0.5@300 + 1@360 left before the split → 1.5@100 + 3@120 after; the sale takes the 1.5@100
  const lt = fifoBasis(r, 'Long-Term', 'A', 3)!;
  near(lt.qty, 3); near(lt.avg, 120);
  near(r.sells[1].costOut, 150);
  near(r.sells[1].tradeValue - r.sells[1].costOut, 1.5 * 140 - 150);
  // The other portfolio's lot splits too; another symbol does not
  near(fifoBasis(r, 'Trade', 'A', 3)!.avg, 110);
  near(fifoBasis(r, 'Long-Term', 'B', 2)!.avg, 50);
  near(lt.lots.reduce((s, l) => s + l[0] * l[1], 0), 360);   // total cost unchanged by the split
  // Without the split, the post-split sale empties the old lots and the new share count is unaccounted for
  assert.equal(fifoBasis(fifoWalk(txs), 'Long-Term', 'A', 3), null);
});

test('fifo: a sale bigger than the recorded lots realizes only what they cover', () => {
  const r = fifoWalk([tx('2026-01-02', 'Buy', 'A', 2, 100), tx('2026-01-09', 'Sell', 'A', 5, 150)]);
  near(r.sells[0].shares, 2);
  near(r.sells[0].tradeValue, 300);
  near(r.sells[0].costOut, 200);
});

test('fifo: lots never cross portfolios', () => {
  const r = fifoWalk([
    tx('2026-01-02', 'Buy', 'A', 1, 100, 'Long-Term'),
    tx('2026-01-03', 'Buy', 'A', 1, 200, 'Trade'),
    tx('2026-01-04', 'Sell', 'A', 1, 250, 'Trade'),
  ]);
  near(r.sells[0].costOut, 200);
  near(fifoBasis(r, 'Long-Term', 'A', 1)!.avg, 100);
  assert.equal(fifoBasis(r, 'Trade', 'A', 0), null);
});

test('fifo: a transfer carries its lots and realizes nothing', () => {
  const r = fifoWalk([
    tx('2026-01-02', 'Buy', 'A', 2, 100, 'Long-Term'),
    tx('2026-01-03', 'Buy', 'A', 2, 140, 'Long-Term'),
    tx('2026-02-01', 'Transfer-Out', 'A', 3, 120, 'Long-Term'),
    tx('2026-02-01', 'Transfer-In', 'A', 3, 120, 'Trade'),
  ]);
  assert.equal(r.sells.length, 0);
  near(fifoBasis(r, 'Trade', 'A', 3)!.cost, 2 * 100 + 140);
  near(fifoBasis(r, 'Long-Term', 'A', 1)!.avg, 140);
});

test('fifo: an incomplete ledger is not trusted', () => {
  const r = fifoWalk([tx('2026-01-02', 'Buy', 'A', 1, 100)]);
  assert.equal(fifoBasis(r, 'Long-Term', 'A', 5), null);          // sheet says 5, ledger says 1
  assert.ok(fifoBasis(r, 'Long-Term', 'A', 1.005));               // within 1%: rounding
  assert.ok(r.books.has(fifoKey('Long-Term', 'A')));
});

test('fifo: previewing a trade', () => {
  const r = fifoWalk([tx('2026-01-02', 'Buy', 'A', 1, 100), tx('2026-01-05', 'Buy', 'A', 1, 200)]);
  const b = fifoBasis(r, 'Long-Term', 'A', 2);
  near(fifoAfterTrade(b, 'Sell', 1, 300, '2026-01-09')!.avg, 200);
  near(fifoAfterTrade(b, 'Buy', 2, 300, '2026-01-09')!.avg, 225);
});

test('realized P&L is net of fees on both legs', () => {
  const r = fifoWalk([tx('2026-01-02', 'Buy', 'A', 10, 100), tx('2026-01-09', 'Sell', 'A', 10, 110)]);
  const tot = realizedTotals(realizedSales(r, 'ALL'));
  const fIn = feesOn(1000).total, fOut = feesOn(1100).total;
  near(tot.pnl, 100 - fIn - fOut);
  near(tot.cost, 1000 + fIn);
  assert.equal(realizedSales(r, 'Trade').length, 0);
});

const book = (rows: HoldingRow[], registry: PortfolioRow[], extra: Partial<Book> = {}): Book => ({ rows, registry, quotes: {}, fifo: null, ...extra });

test('limits: reserve, Trade overlap, split shares and the LT+ETF pool', () => {
  const b = book(
    [row('Long-Term', 'A', 10, 50, 100), row('ETF', 'VOO', 1, 400, 500), row('Growth', 'G', 5, 100, 100), row('Trade', 'T', 2, 100, 250)],
    [port('Long-Term', { cash: 2500, cashRes: 0.1 }), port('Growth', { capPct: 0.3 }), port('Trade', { capPct: 0.2 }), port('ETF')],
  );
  const L = computeLimits(b);
  near(L.whole, 1000 + 500 + 500 + 500 + 2500);   // 5000
  near(L.reserve, 500);
  near(L.spendable, 2000);
  near(L.shares.get('Long-Term')!, 0.7);          // the single blank row takes the remainder
  near(L.dollarOf('Trade'), 1000);
  near(L.dollarOf('Growth'), 0.3 * 4500);
  near(L.dollarOf('ETF'), L.dollarOf('Long-Term'));
  near(L.poolStock('ETF'), 1500);

  const growth = buildModel(b, 'Growth', L);
  near(growth.cash, 1350 - 500);
  near(growth.totalInvested, 500);                 // headroom is not capital deployed
  const lt = buildModel(b, 'Long-Term', L);
  near(lt.limit!.dollar, 3150);
  near(lt.cash, 3150 - 1500);
  near(lt.limit!.unfunded, 0);
  const all = buildModel(b, 'ALL', L);
  near(all.totalCurrent, 5000);
  near(all.investable, 4500);
});

test('limits: over the cap floors cash at zero', () => {
  const b = book([row('Trade', 'T', 10, 100, 100)], [port('Long-Term', { cash: 1000 }), port('Trade', { capPct: 0.25 })]);
  const m = buildModel(b, 'Trade');
  near(m.limit!.dollar, 500); near(m.limit!.over, 500); near(m.cash, 0);
});

test('thesis: symbol-level fields fill sibling rows; in ALL, Long-Term\'s tier and score win', () => {
  const b = book(
    [row('Trade', 'A', 1, 10, 10, { thesis: { tier: 'Starter', score: '2/6', niche: '★ Chips' } }),
     row('Long-Term', 'A', 4, 10, 10, { thesis: { tier: 'Core', milestone: 'Q4 beat', why: 'Orders' } }),
     row('Long-Term', 'B', 1, 10, 10)],
    [port('Long-Term'), port('Trade')],
  );
  const all = rowsForView(b, 'ALL');
  assert.deepEqual(all.find(r => r.symbol === 'A')!.thesis, { niche: '★ Chips', milestone: 'Q4 beat', why: 'Orders', tier: 'Core', score: '2/6' });
  assert.equal(all.find(r => r.symbol === 'B')!.thesis, undefined);
  // A single tab keeps its own row's tier/score and picks up the symbol's niche/milestone from the sibling.
  assert.deepEqual(rowsForView(b, 'Long-Term').find(r => r.symbol === 'A')!.thesis, { niche: '★ Chips', milestone: 'Q4 beat', why: 'Orders', tier: 'Core' });
  assert.deepEqual(rowsForView(b, 'Trade')[0].thesis, { niche: '★ Chips', milestone: 'Q4 beat', why: 'Orders', tier: 'Starter', score: '2/6' });
});

test('ALL merges a symbol held in two portfolios; quotes override the sheet price', () => {
  const fifo = fifoWalk([tx('2026-01-02', 'Buy', 'A', 4, 100, 'Long-Term'), tx('2026-01-03', 'Buy', 'A', 1, 200, 'Trade')]);
  const b = book(
    [row('Long-Term', 'A', 4, 999, 150, { target: 0.2, name: 'Alpha' }), row('Trade', 'A', 1, 999, null), row('Long-Term', 'W', null, null, 10)],
    [port('Long-Term', { cash: 100 }), port('Trade')],
    { fifo, quotes: { A: { price: 160, change: 2, changePct: 1.27, volume: null, high52: 200, low52: 90, ext: null, extPrice: null } } },
  );
  const rows = rowsForView(b, 'ALL');
  const a = rows.find(r => r.symbol === 'A')!;
  near(a.qty!, 5); near(a.avgPrice!, (400 + 200) / 5);   // ledger basis, not the sheet's 999
  assert.equal(rowsForView(b, 'Trade')[0].name, 'Alpha'); // metadata filled from the sibling row

  const m = buildModel(b, 'ALL');
  assert.equal(m.positions.length, 1);
  assert.equal(m.watchlist.length, 1);
  near(m.positions[0].currentValue, 800);
  near(m.dayChange!, 10);
  near(m.totalPnlPct, (800 - 600) / 600 * 100);
});

test('market clock and ledger dates', () => {
  assert.equal(session(new Date('2026-11-10T15:00:00Z')), 'open');    // Tue 10:00 ET
  assert.equal(session(new Date('2026-11-10T13:00:00Z')), 'pre');
  assert.equal(session(new Date('2026-11-10T22:00:00Z')), 'post');
  assert.equal(session(new Date('2026-11-14T15:00:00Z')), 'closed');  // Saturday
  // The trade date, as the broker records it. New York is 11 hours behind Bangkok in October.
  assert.equal(tradeDate('2026-10-17', '03:10:00'), '2026-10-16');   // 16:10 New York: after-hours, still the 16th
  assert.equal(tradeDate('2026-10-16', '16:20:00'), '2026-10-16');   // 05:20 New York: pre-market
  assert.equal(tradeDate('2026-10-17', '08:00:00'), '2026-10-17');   // 21:00 New York on the 16th: overnight, trades for the 17th
  assert.equal(tradeDate('2026-10-17', '14:30:00'), '2026-10-17');   // 03:30 New York: still the overnight session for the 17th
  assert.equal(tradeDate('2026-10-17', ''), '2026-10-17');
  // The session a trade is first held through. New York is 11 hours behind Bangkok in October.
  assert.equal(sessionDay('2026-10-16', '21:00:00'), '2026-10-16');   // 10:00 New York, market open
  assert.equal(sessionDay('2026-10-17', '02:59:00'), '2026-10-16');   // 15:59 New York, the last minute
  assert.equal(sessionDay('2026-10-17', '03:10:00'), '2026-10-17');   // 16:10 New York, after the close: next day
  assert.equal(sessionDay('2026-10-16', '15:30:00'), '2026-10-16');   // 04:30 New York, pre-market
  assert.equal(sessionDay('2026-10-16', '09:00:00'), '2026-10-16');   // 22:00 the evening before: next day, the 16th
  assert.equal(sessionDay('2026-10-16', ''), '2026-10-16');
  assert.equal(weekStart('2026-11-08'), '2026-11-02');                // Sunday belongs to the week before
});

function flatHistory(days: number, syms: Record<string, (i: number) => number>) {
  const prices: Record<string, Record<string, number>> = {};
  const dates: string[] = [];
  for (let i = 0, d = new Date(Date.UTC(2026, 0, 1)); dates.length < days; i++, d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6 === 0) continue;
    dates.push(d.toISOString().slice(0, 10));
  }
  for (const s in syms) { prices[s] = {}; dates.forEach((d, i) => prices[s][d] = syms[s](i)); }
  return { prices, dates };
}

test('time-weighted returns ignore deposits', () => {
  const { prices, dates } = flatHistory(60, { SPY: i => 100 + i, A: i => 50 * 1.01 ** i });
  const idx = new PriceIndex(prices);
  near(idx.at('A', '2026-01-03')!, prices.A['2026-01-02']);  // Saturday → Friday's close
  const txs = [tx(dates[0], 'Buy', 'A', 10, 50), tx(dates[30], 'Buy', 'A', 100, prices.A[dates[30]])];
  const s = returnSeries(txs, idx)!;
  assert.equal(s.rp.length, 59);
  // The 10× top-up never shows as a return. Its fee does: money that went in and bought nothing.
  const topUp = 100 * prices.A[dates[30]], drag = feesOn(topUp).total / (10 * prices.A[dates[29]]);
  s.rp.forEach((r, i) => near(r, i === 29 ? 0.01 - drag : 0.01, 1e-9));
  const m = monthlyReturns(s)!;
  assert.equal(m.years[0].year, 2026);
  near(m.years[0].yearTotal!, 1.01 ** 58 * (1.01 - drag) - 1, 1e-9);
  const bars = dailyBars(s, 30, 0.5, '2026-12-31');
  assert.equal(bars.length, 30);
  assert.ok(bars[29].today);
  // On a weekend the live move is the last session's: it replaces that day, never sits beside it.
  const last = s.dts[s.dts.length - 1], wk = dailyBars(s, 30, 0.5, last);
  assert.equal(wk.length, 30);
  assert.equal(wk.filter(b => b.d === last).length, 1);
  assert.equal(wk[29].r, 0.5);
  assert.equal(wk[28].d, s.dts[s.dts.length - 2]);
});

test('returns: trades land in their own session, transfers and splits are not gains', () => {
  const { prices, dates } = flatHistory(60, { SPY: () => 100, A: () => 50, B: i => i < 40 ? 400 : 100 });
  // B split 4:1 on day 40. The sheet holds adjusted closes, so B reads 100 throughout.
  for (const d of dates) prices.B[d] = 100;
  const splits = { B: { [dates[40]]: 4 } };
  // No SPY close on day 20: it is not a trading day here, and its trade waits for day 21.
  delete prices.SPY[dates[20]];
  const idx = new PriceIndex(prices);
  const late = (d: string) => { const n = new Date(d + 'T00:00:00Z'); n.setUTCDate(n.getUTCDate() + 1); return n.toISOString().slice(0, 10); };
  const txs = [
    tx(dates[0], 'Buy', 'A', 10, 50),
    // Recorded at 01:00 Bangkok the next day: early afternoon in New York on dates[5] itself.
    tx(late(dates[5]), 'Buy', 'A', 10, 50, 'Long-Term', { time: '01:00:00' }),
    tx(dates[20], 'Buy', 'A', 10, 50),
    tx(dates[30], 'Buy', 'B', 1, 400),                                           // one old share = four of today's
    tx(dates[45], 'Transfer-In', 'A', 10, 20),                                   // carried cost 20, worth 50
  ];
  const moves = ledgerMoves(txs, splits);
  assert.equal(moves[1].day, dates[5]);
  near(moves.find(m => m.t.ticker === 'B')!.shares, 4);
  const s = returnSeries(txs, idx, splits)!;
  assert.equal(s.dts.includes(dates[20]), false);
  const fee = (tv: number) => feesOn(tv).total;
  const at = (d: string) => s.rp[s.dts.indexOf(d)];
  near(at(dates[5]), -fee(500) / 500, 1e-12);          // booked on the New York day, not Bangkok's
  near(at(dates[6]), 0, 1e-12);
  near(at(dates[21]), -fee(500) / 1000, 1e-12);        // carried over the missing day
  near(at(dates[30]), -fee(400) / 1500, 1e-12);        // 1 share at 400 is worth 4 × 100, not 1 × 100
  near(at(dates[40]), 0, 1e-12);                       // the split day is flat
  near(at(dates[45]), 0, 1e-12);                       // shares moved in are capital at the close, with no fee
});

test('dividends: a share counts if it was held at the close before the ex-date, by New York time', () => {
  const history = { prices: {}, dividends: { A: { '2026-05-01': 1 } } };
  const run = (txs: Tx[]) => computeDividends(txs, history).gross;
  // Sold on the ex-date itself, during the session (21:43 Bangkok): still paid on those shares.
  assert.equal(run([tx('2026-04-20', 'Buy', 'A', 10, 1), tx('2026-05-01', 'Sell', 'A', 4, 1, 'Long-Term', { time: '21:43:00' })]), 10);
  // Bought on the ex-date, pre-market (16:20 Bangkok): not paid.
  assert.equal(run([tx('2026-05-01', 'Buy', 'A', 10, 1, 'Long-Term', { time: '16:20:00' })]), 0);
  // Bought late in the session before (02:30 Bangkok on the ex-date's calendar day is 15:30 New York the day before): paid.
  assert.equal(run([tx('2026-05-01', 'Buy', 'A', 10, 1, 'Long-Term', { time: '02:30:00' })]), 10);
  // Bought after the close the day before (05:30 Bangkok = 18:30 New York on 30 Apr): a 30 Apr trade, paid.
  assert.equal(run([tx('2026-05-01', 'Buy', 'A', 10, 1, 'Long-Term', { time: '05:30:00' })]), 10);
  // Bought overnight the evening before (08:30 Bangkok = 21:30 New York on 30 Apr): a 1 May trade, not paid.
  assert.equal(run([tx('2026-05-01', 'Buy', 'A', 10, 1, 'Long-Term', { time: '08:30:00' })]), 0);
});

test('IRR: one buy, doubled in a year, with its fee counted as money paid', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const irr = computeIRR([tx('2025-01-01', 'Buy', 'A', 1, 100)], { gross: 0, net: 0, byTicker: new Map(), events: [] }, 200, now)!;
  const paid = 100 + feesOn(100).total;
  near(irr.invested, paid);
  near(irr.rate, (200 / paid - 1) * 100, 1e-4);
});

test('dividends pay on the shares held on the ex-date', () => {
  const txs = [tx('2026-01-02', 'Buy', 'A', 10, 100), tx('2026-03-01', 'Sell', 'A', 4, 100)];
  const d = computeDividends(txs, { prices: {}, dividends: { A: { '2026-02-01': 1, '2026-04-01': 1, '2025-12-01': 1 } } });
  near(d.gross, 10 + 6);
  near(d.net, 16 * 0.85);
});

test('cash flow: weekly net and runway', () => {
  const txs = [
    tx('2026-10-05', 'Buy', 'A', 1, 1000),
    tx('2026-10-27', 'Buy', 'A', 1, 400),
    tx('2026-11-03', 'Sell', 'A', 1, 500),
  ];
  const cf = cashFlow(txs, [{ row: 2, portfolio: 'Long-Term', date: '2026-10-20', type: 'Deposit', amount: 3300, currency: 'THB', note: '', thb: 3300, usd: 100, rate: 33 }], 33, 700, '2026-11-11')!;
  assert.equal(cf.weeks.length, 12);
  assert.ok(cf.weeks[11].current);
  assert.equal(cf.avgWeeks, 5);                                // first trade's week … last complete week
  // The $100 deposit is reported, but it is not part of the net.
  const net = (500 - feesOn(500).total) - (1000 + feesOn(1000).total) - (400 + feesOn(400).total);
  near(cf.weeks.reduce((s, w) => s + w.deposited, 0), 100);
  near(cf.weeks.reduce((s, w) => s + w.net, 0), net);
  near(cf.avgNet!, net / 5);
  near(cf.runway!, 700 / (-net / 5));
  assert.deepEqual(cf.months.map(m => m.key), ['2026-10', '2026-11']);
});

test('squarify fills the box in proportion to value', () => {
  const vals = [50, 20, 12, 8, 6, 3, 1, 0];
  const rects = squarify(vals, v => v, 400, 300);
  assert.equal(rects.length, 7);                               // the zero is dropped
  near(rects.reduce((s, r) => s + r.w * r.h, 0), 400 * 300, 1e-3);
  for (const r of rects) {
    near(r.w * r.h, r.item / 100 * 400 * 300, 1e-3);
    assert.ok(r.x >= -1e-6 && r.y >= -1e-6 && r.x + r.w <= 400 + 1e-6 && r.y + r.h <= 300 + 1e-6);
  }
  assert.deepEqual(squarify([], v => v, 400, 300), []);
  assert.deepEqual(squarify(vals, v => v, 0, 300), []);
});

const trade = (extra: Partial<TradeInput> = {}): TradeInput =>
  ({ type: 'Buy', symbol: 'AAA', portfolio: 'Long-Term', shares: 10, price: 100, commissionFree: false, cashSource: 'USD', dateStr: '2026-03-02', time: '21:30:00', note: '', ...extra });

test('trade: a buy averages in and pays value plus fees from the chosen balance', () => {
  const fx = tradeEffect(trade(), row('Long-Term', 'AAA', 10, 50, 100), null, port('Long-Term', { fcd: 500, usd: 2000 }));
  near(fx.newQty, 20); near(fx.newAvg, 75);
  near(fx.amount, 1000 + 1000 * 0.0015 * 1.07);
  near(fx.usd, 2000 - fx.amount); near(fx.fcd, 500);
  const fcd = tradeEffect(trade({ cashSource: 'FCD', commissionFree: true }), null, null, port('Long-Term', { fcd: 500, usd: 2000 }));
  near(fcd.fcd, 500 - 1000 - 1000 * 0.0015 * 0.07); near(fcd.usd, 2000); near(fcd.newAvg, 100);
});

test('trade: a sell retires the oldest lot, and selling out zeroes the holding', () => {
  const txs = [tx('2026-01-05', 'Buy', 'AAA', 10, 50), tx('2026-02-05', 'Buy', 'AAA', 10, 150)];
  const basis = fifoBasis(fifoWalk(txs), 'Long-Term', 'AAA', 20);
  const half = tradeEffect(trade({ type: 'Sell' }), row('Long-Term', 'AAA', 20, 100, 200), basis, port('Long-Term', { usd: 0 }));
  near(half.newQty, 10); near(half.newAvg, 150); assert.equal(half.sellAll, false);
  near(half.usd, 1000 - 1000 * 0.0015 * 1.07);
  const all = tradeEffect(trade({ type: 'Sell', shares: 20 }), row('Long-Term', 'AAA', 20, 100, 200), basis, null);
  assert.equal(all.sellAll, true); assert.equal(all.newQty, 0); assert.equal(all.newAvg, 0);
});

test('trade: applying one adds the ledger row, moves the wallet and leaves the inputs alone', () => {
  const state = { rows: [row('Long-Term', 'AAA', 10, 50, 100)], registry: [port('Long-Term', { fcd: 0, usd: 5000, cash: 5000 }), port('Trade')], txs: [tx('2026-01-05', 'Buy', 'AAA', 10, 50)] };
  const input = trade({ symbol: 'NEW', portfolio: 'Trade' });
  const fx = tradeEffect(input, null, null, state.registry[0]);
  const next = applyTrade(state, input, fx);
  assert.equal(state.rows.length, 1); assert.equal(state.txs.length, 1); assert.equal(state.registry[0].usd, 5000);
  assert.equal(next.rows.length, 2); near(next.rows[1].qty!, 10); assert.equal(next.rows[1].portfolio, 'Trade');
  assert.equal(next.txs.length, 2); assert.equal(next.tx.row, state.txs[0].row + 1);
  near(next.registry[0].usd, 5000 - fx.amount); near(next.registry[0].cash, next.registry[0].usd);
  assert.equal(next.registry[1].usd, 0);
});

test('pins: a stale read is overridden until the sheet agrees or the pin expires', () => {
  const pins = newPins();
  pins.rows.set('Long-Term|AAA', { portfolio: 'Long-Term', symbol: 'AAA', qty: 20, avgPrice: 75, price: 100, until: 1000 });
  pins.rows.set('Trade|NEW', { portfolio: 'Trade', symbol: 'NEW', qty: 5, avgPrice: 10, price: 10, until: 1000 });
  pins.cash = { fcd: 0, usd: 900, until: 1000 };
  const stale = [row('Long-Term', 'AAA', 10, 50, 100)];
  const held = pinRows(stale, pins, 500);
  near(held[0].qty!, 20); assert.equal(held.length, 2); assert.equal(stale.length, 1); assert.equal(pins.rows.size, 2);
  near(pinWallet([port('Long-Term', { usd: 2000 })], pins, 500)[0].usd, 900);

  const fresh = pinRows([row('Long-Term', 'AAA', 20, 75, 100)], pins, 600);
  assert.equal(fresh.length, 2); assert.equal(pins.rows.size, 1);           // AAA agreed, NEW still pinned
  near(pinWallet([port('Long-Term', { usd: 900 })], pins, 600)[0].usd, 900); assert.equal(pins.cash, null);
  assert.equal(pinRows(stale, pins, 2000).length, 1); assert.equal(pins.rows.size, 0);   // expired
});

test('pins: a just-recorded trade stays in the ledger until a read includes it', () => {
  const old = tx('2026-01-05', 'Buy', 'AAA', 10, 100);
  const mine = { ...tx('2026-03-02', 'Buy', 'AAA', 10, 100), row: old.row + 1 };
  const pins = newPins();
  pins.txs.push({ tx: mine, afterRow: old.row, until: 1000 });
  const stale = pinTxs([old], pins, 500);
  assert.equal(stale.length, 2); assert.equal(pins.txs.length, 1);
  // An identical trade that was already there before is not mistaken for the new one.
  const twin = { ...mine, row: old.row };
  assert.equal(pinTxs([twin], pins, 500).length, 2);
  const fresh = pinTxs([old, { ...mine, row: old.row + 3 }], pins, 600);
  assert.equal(fresh.length, 2); assert.equal(pins.txs.length, 0);
});

test('edits: deleting a buy gives back its shares and its cash, and renumbers the rows below', () => {
  const a = tx('2026-01-05', 'Buy', 'AAA', 10, 50), b = tx('2026-02-05', 'Buy', 'AAA', 10, 150), c = tx('2026-02-06', 'Buy', 'BBB', 1, 10);
  const state = { rows: [row('Long-Term', 'AAA', 20, 100, 200), row('Long-Term', 'BBB', 1, 10, 10)], registry: [port('Long-Term', { fcd: 5, usd: 100, cash: 105 })], txs: [a, b, c] };
  const r = replaceTx(state, b, null);
  near(r.rows[0].qty!, 10); near(r.rows[0].avgPrice!, 50); near(r.avg!, 50);
  near(r.registry[0].usd, 100 + 1500 + 1500 * 0.0015 * 1.07); near(r.registry[0].fcd, 5);
  assert.deepEqual(r.txs.map(t => t.row), [a.row, b.row]);
  assert.equal(state.txs.length, 3); near(state.rows[0].qty!, 20);
});

test('edits: changing a trade moves the holding and cash by the difference only', () => {
  const a = tx('2026-01-05', 'Buy', 'AAA', 10, 50);
  const state = { rows: [row('Long-Term', 'AAA', 10, 50, 60)], registry: [port('Long-Term', { usd: 1000 })], txs: [a] };
  const r = replaceTx(state, a, { ...a, shares: 12, price: 40, tradeValue: 480 });
  near(r.rows[0].qty!, 12); near(r.rows[0].avgPrice!, 40);
  near(r.cashDelta, (500 - 480) * (1 + 0.0015 * 1.07)); near(r.registry[0].usd, 1000 + r.cashDelta);
  // A holding the ledger cannot account for keeps its stored average.
  const odd = replaceTx({ ...state, rows: [row('Long-Term', 'AAA', 500, 7, 60)] }, a, { ...a, shares: 12 });
  near(odd.rows[0].qty!, 502); near(odd.rows[0].avgPrice!, 7); assert.equal(odd.avg, null);
  assert.equal(txSig(a), '2026-01-05|Buy|AAA|10.000000|50.000000');
});

test('edits: a transfer carries cost across and realizes nothing', () => {
  const state = { rows: [row('Long-Term', 'AAA', 10, 99, 200, { name: 'Alpha' })], txs: [tx('2026-01-05', 'Buy', 'AAA', 10, 50)] };
  const part = applyTransfer(state, 'AAA', 4, 'Long-Term', 'Trade', { dateStr: '2026-03-02', time: '10:00:00' });
  near(part.price, 50); near(part.rows[0].qty!, 6);
  assert.equal(part.rows[1].portfolio, 'Trade'); near(part.rows[1].qty!, 4); near(part.rows[1].avgPrice!, 50); assert.equal(part.rows[1].name, 'Alpha');
  assert.deepEqual(part.txs.slice(1).map(t => t.type), ['Transfer-Out', 'Transfer-In']);
  const walked = fifoWalk(part.txs);
  assert.equal(walked.sells.length, 0);
  near(fifoBasis(walked, 'Trade', 'AAA', 4)!.avg, 50); near(fifoBasis(walked, 'Long-Term', 'AAA', 6)!.avg, 50);
  const all = applyTransfer(state, 'AAA', 10, 'Long-Term', 'Trade', { dateStr: '2026-03-02', time: '10:00:00' });
  assert.equal(all.rows.length, 1); assert.equal(all.rows[0].portfolio, 'Trade');
});

test('edits: deposits, targets and tags', () => {
  const dep = contribRow({ type: 'Deposit', date: '2026-03-02', thb: 35000, usd: 1000, note: '' }, 'Long-Term', 5);
  assert.equal(dep.currency, 'THB'); near(dep.amount, 35000); near(dep.rate!, 35);
  const out = contribRow({ type: 'Withdraw', date: '2026-03-03', thb: 3500, usd: 100, note: '' }, 'Long-Term', 6);
  assert.equal(out.currency, 'USD'); near(out.amount, 100);
  assert.equal(contribSig(dep), '2026-03-02|Long-Term|Deposit|35000.000000');
  assert.deepEqual(dropContrib([dep, out], 5).map(c => c.row), [5]);

  const rows = [row('Long-Term', 'AAA', 10, 50, 60), row('Trade', 'AAA', 1, 50, 60), row('Long-Term', 'BBB', 1, 1, 1)];
  const t2 = setTargets(rows, 'Long-Term', { AAA: 0.2, ZZZ: 0.5 });
  near(t2[0].target!, 0.2); assert.equal(t2[1].target, null); assert.equal(t2.length, 3);
  const d = setDetails(rows, 'Long-Term', 'AAA', { category: 'Growth', custom: 'AI', myGroup: '', qty: 12 });
  assert.equal(d[0].category, 'Growth'); near(d[0].qty!, 12); near(d[0].avgPrice!, 50);
  assert.equal(d[1].category, null); assert.equal(d[1].custom, 'AI'); near(d[1].qty!, 1); assert.equal(d[2].custom, null);
});

test('plan: the sheet format round-trips and each entry buys its step toward the target', () => {
  assert.deepEqual(parseTranche('150:500.00:50'), { price: 150, cumPct: 50, dollar: 500 });
  assert.deepEqual(parseTranche(''), { price: null, cumPct: 0 });
  assert.deepEqual(parseTrim('70/50'), { price: 70, pct: 50 });
  assert.deepEqual(parseTrim('70:50:00'), { price: 70, pct: 50 });
  assert.equal(parseTrim(''), null);
  const plan = cleanPlan({ sl: 80, note: ' hold ', trims: [{ price: null, pct: 10 }, { price: 200, pct: 25 }],
    tranches: [{ price: 100, cumPct: 50 }, { price: null, cumPct: 0 }, { price: 90, cumPct: 100 }, { price: null, cumPct: 0 }] });
  assert.equal(plan.tranches.length, 3); assert.equal(plan.trims.length, 1); assert.equal(plan.note, 'hold');
  // Already 30% full, $10,000 target. A cleared rung has been bought, so the one after it starts from where the position stands.
  assert.deepEqual(trancheDollars(plan.tranches, 30, 10000), [2000, 0, 7000]);
  const s = planStrings(plan, 30, 10000);
  assert.equal(s.tranches, '100:2000.00:50,,90:7000.00:100'); assert.equal(s.tp1, '200/25'); assert.equal(s.tp2, '');
  assert.equal(nextTranche(plan, 95)!.index, 2); assert.equal(nextTranche(plan, 85), null);
  assert.equal(planIsEmpty(plan), false); assert.equal(planIsEmpty(cleanPlan({ sl: null, note: '', tranches: [{ price: null, cumPct: 0 }], trims: [] })), true);
});

const pos = (symbol: string, qty: number, avg: number, price: number, extra: Partial<HoldingRow> = {}) => row('Long-Term', symbol, qty, avg, price, extra);
const modelOf = (rows: HoldingRow[], cash = 0) => buildModel({ rows, registry: [port('Long-Term', { usd: cash, cash })], quotes: {}, fifo: null }, 'ALL');

test('alerts: a plan level reached, one merely close, and nothing while far away', () => {
  const plan = cleanPlan({ sl: 90, note: '', trims: [{ price: 130, pct: 25 }], tranches: [{ price: 95, cumPct: 50 }, { price: 80, cumPct: 100 }] });
  const at = (price: number, qty = 10) => planAlerts('Long-Term', 'AAA', plan, { price, qty, currentValue: qty * price, targetDollar: 4000 }).map(a => a.key.split(':')[2]);
  assert.deepEqual(at(110), []);
  assert.deepEqual(at(131), ['TP1_HIT']);
  assert.deepEqual(at(127), ['TP1_NEAR']);
  assert.deepEqual(at(94), ['SL_NEAR', 'T1_HIT']);
  assert.deepEqual(at(89), ['SL_HIT', 'T1_HIT']);
  // Stops and take-profits need shares; an entry does not.
  assert.deepEqual(at(89, 0), ['T1_HIT']);
  const entry = planAlerts('Long-Term', 'AAA', plan, { price: 94, qty: 10, currentValue: 940, targetDollar: 4000 }).find(a => a.kind === 'entry')!;
  near(entry.dollars, (50 - 23.5) / 100 * 4000);
});

test('insights: concentration, stop cover and a market shock', () => {
  const m = modelOf([pos('AAA', 10, 50, 60, { sector: 'Tech' }), pos('BBB', 10, 30, 40, { sector: 'Tech' })], 1000);
  const c = concentration(m);
  assert.equal(c.largest!.symbol, 'AAA'); near(c.largest!.pct, 60); near(c.hhi, 60 * 60 + 40 * 40); near(c.cashPct, 50);
  assert.equal(c.sectors, 1); near(c.topSector!.pct, 100);
  const cover = stopCover(m, p => p.symbol === 'AAA' ? { sl: 54, note: '', tranches: [], trims: [] } : undefined);
  near(cover.coveredPct, 60); near(cover.maxLoss, 60); near(cover.unprotected, 400);
  const [down] = stressTest(m, new Map([['AAA', 2]]), [-10]);
  near(down.dollars, -600 * 0.2 - 400 * 0.1); near(down.pct, down.dollars / 2000 * 100);
  assert.equal(down.worst[0].symbol, 'AAA');
  const groups = groupPnl(m, 'sector');
  assert.equal(groups.length, 1); near(groups[0].pnl, 200); near(groups[0].pct!, 25);
});

test('insights: correlation needs shared history, and beta comes from it', () => {
  const prices: Record<string, Record<string, number>> = { AAA: {}, BBB: {}, SPY: {}, NEW: {} };
  let a = 100, s = 100, d = '2026-01-01';
  for (let i = 0; i < 60; i++) {
    const r = Math.sin(i) * 0.01;
    s *= 1 + r; a *= 1 + 2 * r;
    prices.SPY[d] = s; prices.AAA[d] = a; prices.BBB[d] = 200 - s;
    if (i > 50) prices.NEW[d] = 10 + i;
    d = addDays(d, 1);
  }
  const m = modelOf([pos('AAA', 1, 1, 1), pos('BBB', 1, 1, 1), pos('NEW', 1, 1, 1)]);
  const c = correlation(m, prices)!;
  const i = c.symbols.indexOf('AAA'), j = c.symbols.indexOf('BBB'), k = c.symbols.indexOf('NEW');
  assert.equal(c.r[i][i], 1); assert.ok(c.r[i][j]! < -0.9); assert.equal(c.r[i][k], null);
  const b = betas(['AAA', 'NEW'], prices, d);
  near(b.get('AAA')!, 2, 0.05); assert.equal(b.has('NEW'), false);
});

test('insights: result per holding and the journal of closed trades', () => {
  const txs = [tx('2026-01-05', 'Buy', 'AAA', 10, 50), tx('2026-02-05', 'Sell', 'AAA', 4, 70), tx('2026-03-05', 'Sell', 'AAA', 6, 80), tx('2026-03-06', 'Buy', 'BBB', 5, 20)];
  const sales = realizedSales(fifoWalk(txs), 'ALL');
  const trades = closedTrades(txs, sales);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].openDate, '2026-01-05'); assert.equal(trades[0].closeDate, '2026-03-05'); assert.equal(trades[0].holdDays, 59);
  near(trades[0].shares, 10); near(trades[0].avgExit, 76); near(trades[0].pnl, sales[0].pnl + sales[1].pnl);
  const m = modelOf([pos('BBB', 5, 20, 30)]);
  const perf = holdingsPerf(m, txs, sales, { gross: 0, net: 3, byTicker: new Map([['BBB', { gross: 4, net: 3 }]]), events: [] });
  const bbb = perf.find(h => h.symbol === 'BBB')!, aaa = perf.find(h => h.symbol === 'AAA')!;
  near(bbb.unrealized, 50); near(bbb.total, 53); near(bbb.deployed, 100); near(bbb.pct!, 53);
  assert.equal(aaa.held, false); near(aaa.deployed, 500); near(aaa.realized, trades[0].pnl);
});

test('etf: a stock held directly and inside a fund shows its real weight', () => {
  const m = modelOf([pos('FUND', 10, 100, 100, { industry: 'ETF' }), pos('AAA', 1, 100, 100)], 0);
  const etf = { FUND: { holdingsCount: 500, topSector: null, netAssets: null, expenseRatio: 0.0003, dividendYield: null, trailingReturns: null,
    topHoldings: [{ symbol: 'AAA', name: 'Alpha', weight: 0.1 }, { symbol: 'ZZZ', name: 'Zed', weight: 0.05 }] } };
  const blend = blendedHoldings(m, etf);
  near(blend.fundValue, 1000); near(blend.rows[0].value, 100); near(blend.unseen, 850);
  const x = trueExposure(m, etf)!;
  const a = x.rows.find(r => r.symbol === 'AAA')!;
  near(a.direct, 100 / 1100 * 100); near(a.viaEtf, 100 / 1100 * 100); assert.equal(a.hidden, true);
  assert.equal(trueExposure(modelOf([pos('AAA', 1, 100, 100)]), {}), null);
});

const arow = (symbol: string, now: number, target: number, extra: Partial<AllocRow> = {}): AllocRow =>
  ({ symbol, name: null, now, saved: target, target, locked: false, category: null, custom: null, myGroup: null, team: null, tier: null, style: null, ...extra });

test('targets: a row stops at the room left, and a locked row never moves', () => {
  const rows = [arow('A', 30, 40), arow('B', 20, 30), arow('C', 10, 20, { locked: true })];
  near(allocTotal(rows), 90); near(allocRoom(rows, 'A'), 50);
  near(allocSet(rows, 'A', 80)[0].target, 50);
  assert.equal(allocSet(rows, 'C', 5), rows);
  near(allocSet(rows, 'B', -4)[1].target, 0);
  assert.deepEqual(allocChanges(allocSet(rows, 'A', 45)), { A: 0.45 });
});

test('targets: the tools move only what is unlocked and never pass 100', () => {
  const rows = [arow('A', 60, 40), arow('B', 60, 30), arow('C', 10, 20, { locked: true })];
  const match = allocMatchCurrent(rows);
  near(match[0].target, 40); near(match[1].target, 40); near(match[2].target, 20); near(allocTotal(match), 100);
  const equal = allocEqual([...rows, arow('D', 0, 0)]);
  near(equal[0].target, 40); near(equal[1].target, 40); near(equal[3].target, 0);
  const fill = allocFillRest(rows);
  near(fill[0].target, 80 * 4 / 7, 0.01); near(allocTotal(fill), 100, 0.02);
  near(allocReset(allocSet(rows, 'A', 10))[0].target, 40);
});

test('targets: scaling a group keeps its proportions and leaves locked members alone', () => {
  const rows = [arow('A', 0, 20, { category: 'X' }), arow('B', 0, 10, { category: 'X' }), arow('C', 0, 10, { category: 'X', locked: true }), arow('D', 0, 30, { category: 'Y' })];
  const g = allocGroups(rows, 'category');
  assert.deepEqual(g.map(x => x.key), ['X', 'Y']); near(g[0].target, 40); assert.equal(g[0].locked, false);
  const half = allocScale(rows, g[0].members, 25);
  near(half[0].target, 10); near(half[1].target, 5); near(half[2].target, 10); near(half[3].target, 30);
  // Asking for more than the room gives the room.
  near(allocTotal(allocScale(rows, g[0].members, 95)), 100);
  const zero = allocScale([arow('A', 0, 0), arow('B', 0, 0)], ['A', 'B'], 30);
  near(zero[0].target, 15); near(zero[1].target, 15);
});

test('targets in the combined view are shares of the whole account', () => {
  // Long-Term holds $6,000 of stock, Growth $2,000; $2,000 of cash, split 75 / 25 between them.
  const book: Book = {
    rows: [
      row('Long-Term', 'AAA', 60, 50, 100, { target: 0.5 }), row('Growth', 'AAA', 10, 50, 100, { target: 0.25 }),
      row('Growth', 'BBB', 10, 50, 100, { target: 0.5 }), row('Growth', 'WWW', null, null, 10, { target: 0.1 }),
    ],
    registry: [port('Long-Term', { usd: 2000, cash: 2000, capPct: 0.75 }), port('Growth', { capPct: 0.25 })], quotes: {}, fifo: null,
  };
  const lt = buildModel(book, 'Long-Term'), gr = buildModel(book, 'Growth'), all = buildModel(book, 'ALL');
  near(lt.investable, 7500); near(gr.investable, 2500); near(all.investable, 10000);
  near(lt.positions[0].target!, 0.5);                           // a portfolio tab is untouched
  const aaa = all.positions.find(p => p.symbol === 'AAA')!, bbb = all.positions.find(p => p.symbol === 'BBB')!;
  near(aaa.target!, (0.5 * 7500 + 0.25 * 2500) / 10000);       // both portfolios' asks, added
  near(bbb.target!, 0.5 * 2500 / 10000);
  near(all.watchlist.find(w => w.symbol === 'WWW')!.target!, 0.1 * 2500 / 10000);
  near(targetDollar(aaa, all), 0.5 * 7500 + 0.25 * 2500);      // the dollars are the same either way
});

test('benchmark: every line starts from the same close and compounds from there', () => {
  const { prices, dates } = flatHistory(60, { SPY: i => 100 * 1.002 ** i, QQQ: i => 200 * 1.003 ** i, A: i => 50 * 1.01 ** i });
  const idx = new PriceIndex(prices);
  const s = returnSeries([tx(dates[0], 'Buy', 'A', 10, 50), tx(dates[30], 'Buy', 'A', 100, prices.A[dates[30]])], idx)!;
  assert.equal(s.start, dates[0]);

  const all = benchmark(s, 0, { idx, sym: 'QQQ' });
  assert.equal(all.dates.length, 60); assert.equal(all.dates[0], dates[0]); assert.equal(all.dates[59], dates[59]);
  assert.equal(new Set(all.dates).size, 60);                      // no date twice
  for (const line of [all.portfolio, all.spy, all.other!]) { assert.equal(line.length, 60); assert.equal(line[0], 0); }
  // The top-up on day 30 moves nothing but its own fee.
  const drag = feesOn(100 * prices.A[dates[30]]).total / (10 * prices.A[dates[29]]);
  near(all.portfolio[59], (1.01 ** 58 * (1.01 - drag) - 1) * 100, 1e-6);
  near(all.spy[59], (1.002 ** 59 - 1) * 100, 1e-6);
  near(all.other![59], (1.003 ** 59 - 1) * 100, 1e-6);

  const last10 = benchmark(s, 10, { idx, sym: 'QQQ' });
  assert.equal(last10.dates.length, 11); assert.equal(last10.dates[0], dates[49]);
  near(last10.portfolio[10], (1.01 ** 10 - 1) * 100, 1e-6);
  near(last10.other![10], (1.003 ** 10 - 1) * 100, 1e-6);

  // A yardstick whose history starts inside the window is left out, and says from when it could be drawn.
  const late = new PriceIndex({ QQQ: Object.fromEntries(dates.slice(20).map(d => [d, prices.QQQ[d]])) });
  const cut = benchmark(s, 0, { idx: late, sym: 'QQQ' });
  assert.equal(cut.other, null); assert.equal(cut.otherFrom, dates[20]);
  assert.ok(benchmark(s, 10, { idx: late, sym: 'QQQ' }).other);
  const none = benchmark(s, 0, null);
  assert.equal(none.other, null); assert.equal(none.otherFrom, null);
});

test('plan: an entry sized in dollars keeps them when there is no target', () => {
  // No target, so no percentage: the entry keeps the dollars it was given.
  const sized = [{ price: 90, cumPct: 0, dollar: 450 }, { price: 80, cumPct: 0 }];
  assert.deepEqual(trancheDollars(sized, 0, 0), [450, 0]);
  assert.equal(planStrings({ sl: null, note: '', tranches: sized, trims: [] }, 0, 0).tranches, '90:450.00:0,80:0.00:0');
  assert.deepEqual(parseTranche('90:450.00:0'), { price: 90, cumPct: 0, dollar: 450 });

});

test('board: clearing takes every card off and keeps the zones', () => {
  let b = newBoard();
  b = moveCard(moveCard(b, 'X', 'z1', 0), 'Y', 'z2', 0);
  b = updateZone(b, 'z2', { color: 5 });
  const c = clearCards(b);
  assert.equal(onBoard(c).size, 0);
  assert.deepEqual(c.zones.map(z => [z.id, z.name, z.color]), b.zones.map(z => [z.id, z.name, z.color]));
});

test('board: a card is in one zone at a time, and zones keep their cards when edited', () => {
  let b = newBoard();
  assert.deepEqual(b.zones.map(z => z.name), ['Waiting to buy', 'Bought', 'Watching', 'Waiting to sell']);
  assert.equal(new Set(b.zones.map(z => z.color)).size, 4);                 // four different colours
  b = moveCard(b, 'AAA', 'z1', 0); b = moveCard(b, 'BBB', 'z1', 9); b = moveCard(b, 'CCC', 'z1', 1);
  assert.deepEqual(b.zones[0].cards, ['AAA', 'CCC', 'BBB']);
  b = moveCard(b, 'AAA', 'z2', 0);                                           // across zones: leaves the first
  assert.deepEqual(b.zones[0].cards, ['CCC', 'BBB']); assert.deepEqual(b.zones[1].cards, ['AAA']);
  b = moveCard(b, 'CCC', 'z1', 1);                                           // within a zone: the index counts the others
  assert.deepEqual(b.zones[0].cards, ['BBB', 'CCC']);
  assert.equal(moveCard(b, 'AAA', 'nowhere', 0), b);
  assert.deepEqual([...onBoard(b)].sort(), ['AAA', 'BBB', 'CCC']);
  assert.equal(onBoard(removeCard(b, 'BBB')).has('BBB'), false);

  const more = addZone(b, 'Ideas');
  assert.equal(more.zones.length, 5); assert.equal(new Set(more.zones.map(z => z.color)).size, 5);
  assert.equal(updateZone(b, 'z2', { name: 'Done', color: 5 }).zones[1].name, 'Done');
  assert.deepEqual(shiftZone(b, 'z2', -1).zones.map(z => z.id), ['z2', 'z1', 'z3', 'z4']);
  assert.equal(shiftZone(b, 'z1', -1), b);
  const fewer = removeZone(b, 'z1');                                         // its cards move, they are not lost
  assert.deepEqual(fewer.zones.map(z => z.id), ['z2', 'z3', 'z4']); assert.deepEqual(fewer.zones[0].cards, ['AAA', 'BBB', 'CCC']);

  // What comes back from storage is not trusted: a repeat is dropped, a bad colour is wrapped, junk gives the starter board.
  const read = readBoard({ zones: [{ id: 'a', name: 'A', color: 8, cards: ['X', 'X', 3] }, { id: 'b', cards: ['X', 'Y'] }, null] });
  assert.deepEqual(read.zones.map(z => z.cards), [['X'], ['Y']]); assert.equal(read.zones[0].color, 2);
  assert.equal(readBoard(null).zones.length, 4); assert.equal(readBoard({ zones: [] }).zones.length, 0);
});

test('activity feed: open, add, trim and close, with weights, realized and the move between portfolios', () => {
  const txs = [
    tx('2026-03-02', 'Buy', 'AAA', 10, 10), tx('2026-03-03', 'Buy', 'BBB', 10, 10),
    tx('2026-03-04', 'Buy', 'AAA', 5, 12), tx('2026-03-04', 'Buy', 'AAA', 5, 12),   // two fills, one order
    tx('2026-03-05', 'Sell', 'AAA', 10, 15), tx('2026-03-06', 'Sell', 'AAA', 10, 20),
    tx('2026-03-09', 'Transfer-Out', 'BBB', 4, 10), tx('2026-03-09', 'Transfer-In', 'BBB', 4, 10, 'Trade'),
  ];
  const prices = { AAA: { '2026-03-02': 10, '2026-03-03': 10, '2026-03-04': 12, '2026-03-05': 15, '2026-03-06': 20 }, BBB: { '2026-03-03': 10, '2026-03-04': 10, '2026-03-05': 10, '2026-03-06': 10 } };
  const sales = realizedSales(fifoWalk(txs), 'ALL');
  const feed = activityFeed({ txs, sales, dividends: [], contribs: [], idx: new PriceIndex(prices), fx: 32, all: true }).reverse();
  assert.deepEqual(feed.map(e => e.kind), ['open', 'open', 'add', 'trim', 'close', 'move']);
  near(feed[1].wAfter!, 50);                 // 100 of 200
  assert.equal(feed[2].shares, 10);          // the two fills folded
  near(feed[2].wBefore!, 120 / 220 * 100); near(feed[2].wAfter!, 240 / 340 * 100);
  assert.equal(feed[2].largest, false);      // AAA was already the biggest
  near(feed[3].pnl!, sales[0].pnl);
  near(feed[4].pnl!, sales[0].pnl + sales[1].pnl); assert.equal(feed[4].holdDays, 4); assert.equal(feed[4].wAfter, 0);
  assert.equal(feed[5].portfolio, 'Long-Term'); assert.equal(feed[5].to, 'Trade');
});

test('valuation: consensus prefers the median, the blend is the median of independent views', () => {
  assert.equal(consensus({ avg: 120, median: 110 }), 110);
  assert.equal(consensus({ avg: 120 }), 120);
  assert.equal(consensus({ top: 200 }), null);
  // Top analyst never joins the blend; three views give their middle one.
  assert.deepEqual(blendedFair({ median: 110, ms: 90, lynch: 300, top: 500 }), { value: 110, from: ['analysts', 'ms', 'lynch'] });
  assert.deepEqual(blendedFair({ ms: 80, lynch: 100 }), { value: 90, from: ['ms', 'lynch'] });
  assert.equal(blendedFair({ top: 100 }), null);
  assert.equal(blendedFair(undefined), null);
});

test('valuation: verdict bands, spread and the upside ranking', () => {
  const v = verdict(80, 100)!;
  assert.equal(v.band, 'under'); assert.equal(v.upside, 25);
  assert.equal(verdict(100, 100)!.band, 'fair');
  assert.equal(verdict(115, 100)!.band, 'over');
  assert.equal(verdict(null, 100), null);
  assert.equal(verdict(100, 0), null);
  assert.equal(spread({ low: 80, high: 120, median: 100 }), 40);
  assert.equal(spread({ low: 80, median: 100 }), null);
  const r = upsideRanking({ A: { avg: 110 }, B: { median: 150 }, C: { top: 9 }, D: { avg: 50 } }, { A: 100, B: 100, C: 5, D: null }, ['A', 'B', 'C', 'D']);
  assert.deepEqual(r.map(x => x.symbol), ['B', 'A']);
});

test('targets: team suggestions fill unlocked rows, shrink together past 100, skip locked rows', () => {
  const rows = [arow('A', 10, 10, { team: 20 }), arow('B', 10, 30), arow('C', 5, 5, { team: 40, locked: true }), arow('D', 0, 0, { team: 0 })];
  const out = allocUseTeam(rows);
  assert.deepEqual(out.map(r => r.target), [20, 30, 5, 0]);
  // A and E ask for 90 between them, but B and C already hold 35: they share the 65 left, 2 : 7.
  const tight = allocUseTeam([arow('A', 0, 0, { team: 20 }), arow('B', 0, 30), arow('C', 0, 5, { locked: true }), arow('E', 0, 0, { team: 70 })]);
  near(tight[0].target, 14.44); near(tight[3].target, 50.56); assert.equal(tight[1].target, 30);
  assert.equal(allocUseTeam([arow('A', 1, 1)])[0].target, 1);
});

test('ratings: the street column reads "89% / 9", and tolerates a missing part', async () => {
  const { parseStreet } = await import('../data/sheets.ts');
  assert.deepEqual(parseStreet('89% / 9'), { buyPct: 89, analysts: 9 });
  assert.deepEqual(parseStreet('100%/4'), { buyPct: 100, analysts: 4 });
  assert.deepEqual(parseStreet('45%'), { buyPct: 45 });
  assert.deepEqual(parseStreet('n/a'), {});
  assert.deepEqual(parseStreet(null), {});
});

test('style box: labels map onto the nine boxes, and the grid adds up with what is unplaced', async () => {
  const { parseStyle, styleGrid } = await import('./style.ts');
  assert.deepEqual(parseStyle('Mid Growth'), { size: 1, style: 2, label: 'Mid Growth' });
  assert.deepEqual(parseStyle('large blend'), { size: 0, style: 1, label: 'Large Core' });
  assert.equal(parseStyle('Growth'), null);
  assert.equal(parseStyle(''), null);
  const g = styleGrid([{ v: 50, s: 'Small Value' }, { v: 30, s: 'Small Value' }, { v: 20, s: null }], x => x.v, x => x.s);
  assert.equal(g.cells[2][0].pct, 80); assert.equal(g.cells[2][0].members.length, 2);
  assert.equal(g.unplacedPct, 20); assert.deepEqual(g.bySize, [0, 0, 80]); assert.deepEqual(g.byStyle, [80, 0, 0]);
});

test('news: the verdict in front of the thesis check becomes a tag', async () => {
  const { newsSide } = await import('../data/sheets.ts');
  assert.deepEqual(newsSide('[BEAR] slower orders'), { side: 'bear', thesis: 'slower orders' });
  assert.deepEqual(newsSide('[Bull] more'), { side: 'bull', thesis: 'more' });
  assert.deepEqual(newsSide('no tag [BULL] here'), { side: null, thesis: 'no tag [BULL] here' });
});

test('AI view and value: read off the row, blanks left out, and never part of the blended fair value', async () => {
  const { readRating } = await import('../data/sheets.ts');
  const { viewTone } = await import('./valuation.ts');
  const none = [null, null, null, null, null, null, null] as const;
  assert.deepEqual(readRating(...none, 'Long', 225), { aiView: 'Long', aiValue: 225 });
  assert.equal(readRating(...none, null, null), undefined);
  assert.deepEqual(readRating(...none, 'Avoid', 0), { aiView: 'Avoid' });
  assert.deepEqual(['Long', 'Neutral', 'Avoid', undefined].map(viewTone), ['gain', '', 'loss', '']);
});

test('numbered: splits a counted list and leaves other brackets alone', async () => {
  const { numbered } = await import('./format.ts');
  assert.deepEqual(numbered('(1) Sale before 2028. (2) Fee falls (10% of the fare). (3) Delay.'), ['Sale before 2028.', 'Fee falls (10% of the fare).', 'Delay.']);
  assert.deepEqual(numbered('Margin (14 weeks) falls'), ['Margin (14 weeks) falls']);
  assert.deepEqual(numbered(''), []);
});

test('portfolio allocation: a trade swaps cash for shares, and a buy past the cash brings in the rest', async () => {
  const { allocationAfter } = await import('./portalloc.ts');
  const held = [{ symbol: 'A', currentValue: 50 }, { symbol: 'B', currentValue: 30 }];
  const of = (r: ReturnType<typeof allocationAfter>) => r.rows.map(x => [x.symbol, Math.round(x.now), Math.round(x.after)]);
  assert.deepEqual(of(allocationAfter(held, 20, 'B', null)), [['A', 50, 50], ['B', 30, 30]]);
  const buy = allocationAfter(held, 20, 'B', 45);
  assert.deepEqual(of(buy), [['A', 50, 50], ['B', 30, 45]]); assert.equal(buy.cash, 5); assert.equal(Math.round(buy.cashAfter), 5);
  assert.deepEqual(of(allocationAfter(held, 20, 'A', 0)), [['B', 30, 30], ['A', 50, 0]]);       // sold out: the row stays, at zero
  const big = allocationAfter(held, 20, 'C', 120);                                              // 100 more than the cash
  assert.deepEqual(of(big), [['C', 0, 60], ['A', 50, 25], ['B', 30, 15]]); assert.equal(big.cash, 0);
});
