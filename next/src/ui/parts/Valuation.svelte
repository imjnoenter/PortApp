<script lang="ts">
  // The symbol window's Valuation tab: what the sheet's price targets and fair values say about
  // today's price. Four views of the same handful of numbers:
  //   1. a verdict: one blended fair value, a gauge, and what it would mean for the shares held;
  //   2. the analysts' twelve-month cone drawn on from the last year of closes;
  //   3. every estimate on one price scale, with today's price and the fair band across them;
  //   4. Morningstar's rating and Wall Street's buy share, side by side;
  //   5. this symbol against every other holding, on whichever of those measures is picked.
  import { date, pct, sign, signedPct, usd } from '../../core/format.ts';
  import type { Position, Rating } from '../../core/types.ts';
  import { FAIR_BAND, blendedFair, consensus, spread, verdict, viewTone } from '../../core/valuation.ts';
  import Seg from './Seg.svelte';
  import StyleBox from './StyleBox.svelte';
  import { parseStyle } from '../../core/style.ts';
  import type { TargetSet } from '../../core/valuation.ts';
  import { app } from '../../state/app.svelte.ts';
  import { ringArc } from '../arc.ts';
  import { tip } from '../tip.ts';

  let { sym, price, pos, entries = [], onEditFair }: {
    sym: string;
    price: number | null;
    pos: Position | null;
    /** Planned buy prices, drawn on the scale beside the estimates. */
    entries?: number[];
    /** Opens wherever the hand-typed Morningstar value is edited; absent when the user can't write. */
    onEditFair?: () => void;
  } = $props();

  const t = app.t;
  const money = $derived(app.money);
  const tg = $derived<TargetSet>(app.targets[sym] ?? {});
  const rt = $derived<Rating>(app.ratings[sym] ?? {});
  /** PortTeam's own value: shown beside the others, never blended into the fair value or the gauge. */
  const ai = $derived(rt.aiValue ?? null);
  const fair = $derived(blendedFair(tg));
  const cons = $derived(consensus(tg));
  const v = $derived(verdict(price, fair?.value));
  const sp = $derived(spread(tg));
  const SOURCE: Record<string, string> = { analysts: 'analysts', ms: 'Morningstar', lynch: 'Peter Lynch' };
  const up = (x: number | null | undefined) => x && price ? (x / price - 1) * 100 : null;
  const bandWord = (b: string) => b === 'under' ? t('Undervalued') : b === 'over' ? t('Overvalued') : t('Fairly valued');
  const agreement = $derived(sp == null ? null : sp < 30 ? t('Tight') : sp < 60 ? t('Mixed') : t('Wide'));

  // ── 1. Gauge: price as a share of fair value, cheap on the left, dear on the right ──
  const G_LO = 0.5, G_HI = 1.5;
  const ang = (r: number) => Math.PI + (Math.min(G_HI, Math.max(G_LO, r)) - G_LO) / (G_HI - G_LO) * Math.PI;
  const gSegs = [
    { cls: 'under', lo: G_LO, hi: 1 - FAIR_BAND }, { cls: 'fair', lo: 1 - FAIR_BAND, hi: 1 + FAIR_BAND }, { cls: 'over', lo: 1 + FAIR_BAND, hi: G_HI },
  ].map(s => ({ cls: s.cls, d: ringArc(88, 66, ang(s.lo), ang(s.hi) - ang(s.lo), 0.03) }));

  // ── The last year of closes, today's price on the end ──
  const hist = $derived.by(() => {
    const map = app.history.prices[sym];
    if (!map) return [] as { d: string; v: number }[];
    const from = new Date(Date.now() - 366 * 864e5).toISOString().slice(0, 10);
    const pts = Object.keys(map).filter(d => d >= from).sort().map(d => ({ d, v: map[d] })).filter(p => p.v > 0);
    if (price) { if (pts.length && pts[pts.length - 1].d >= app.today) pts[pts.length - 1] = { d: pts[pts.length - 1].d, v: price }; else pts.push({ d: app.today, v: price }); }
    return pts;
  });
  const quote = $derived(app.quotes[sym]);
  const wk = $derived.by(() => {
    const hi = quote?.high52 ?? pos?.high52 ?? null, lo = quote?.low52 ?? pos?.low52 ?? null;
    if (hi && lo) return { lo, hi };
    if (hist.length < 20) return null;
    const vs = hist.map(p => p.v);
    return { lo: Math.min(...vs), hi: Math.max(...vs) };
  });

  // ── 2. The cone: a year of history on the left two thirds, the analysts' twelve months after it ──
  const W = 1000, H = 300, PT = 16, PB = 16, X0 = 640, X1 = 760;
  const cone = $derived.by(() => {
    if (hist.length < 2 || !price || !(tg.low || tg.high || cons)) return null;
    const lo = tg.low ?? cons ?? price, hi = tg.high ?? cons ?? price;
    const cost = pos?.avgPrice || null;
    const all = [...hist.map(p => p.v), lo, hi, ...(tg.top ? [tg.top] : []), ...(fair ? [fair.value] : []), ...(ai ? [ai] : []), ...(cost ? [cost] : [])];
    const mn = Math.min(...all), mx = Math.max(...all), pad = (mx - mn) * 0.06 || mx * 0.05;
    const a = mn - pad, b = mx + pad;
    const y = (x: number) => PT + (1 - (x - a) / (b - a)) * (H - PT - PB);
    const n = hist.length;
    const line = hist.map((p, i) => `${i ? 'L' : 'M'}${(i / (n - 1) * X0).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
    const yp = y(price);
    // Right-edge labels, nudged apart so two close targets don't print on top of each other.
    const labels = [
      ...(tg.high ? [{ k: 'high', name: t('High'), v: tg.high }] : []),
      ...(cons ? [{ k: 'cons', name: t('Consensus'), v: cons }] : []),
      ...(tg.low ? [{ k: 'low', name: t('Low'), v: tg.low }] : []),
      ...(tg.top ? [{ k: 'top', name: t('Top analyst'), v: tg.top }] : []),
      ...(fair ? [{ k: 'fair', name: t('Fair value'), v: fair.value }] : []),
      ...(ai ? [{ k: 'ai', name: t('AI value'), v: ai }] : []),
      { k: 'now', name: t('Now'), v: price },
      ...(cost ? [{ k: 'cost', name: t('Your avg cost'), v: cost }] : []),
    ].map(l => ({ ...l, y: y(l.v) / H * 100, at: y(l.v) / H * 100 })).sort((p, q) => p.y - q.y);
    const GAP = 7.5;
    for (let pass = 0; pass < 40; pass++) {
      let moved = false;
      for (let i = 1; i < labels.length; i++) {
        const d = labels[i].at - labels[i - 1].at;
        if (d < GAP) { const s = (GAP - d) / 2; labels[i - 1].at -= s; labels[i].at += s; moved = true; }
      }
      if (!moved) break;
    }
    return {
      line, area: `${line}L${X0} ${H - PB}L0 ${H - PB}Z`,
      fan: `M${X0} ${yp}L${X1} ${y(hi)}L${X1} ${y(lo)}Z`,
      yp, ycost: cost ? y(cost) : null, yc: cons ? y(cons) : null, yt: tg.top ? y(tg.top) : null, yf: fair ? y(fair.value) : null, ya: ai ? y(ai) : null,
      labels, start: hist[0].d,
    };
  });
  const monthYear = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

  // ── 3. Every estimate on one scale ──
  interface Lane { key: string; label: string; lo: number; hi?: number; mid?: number; tone: 'analyst' | 'fair' | 'ai' | 'mine' | 'market' }
  const lanes = $derived.by<Lane[]>(() => {
    const out: Lane[] = [];
    if (tg.low && tg.high) out.push({ key: 'range', label: t('Analyst range'), lo: tg.low, hi: tg.high, mid: cons ?? undefined, tone: 'analyst' });
    else if (cons) out.push({ key: 'cons', label: t('Analyst consensus'), lo: cons, tone: 'analyst' });
    if (tg.avg && tg.median && Math.abs(tg.avg - tg.median) > 0.005) out.push({ key: 'avg', label: t('Analyst average'), lo: tg.avg, tone: 'analyst' });
    if (tg.top) out.push({ key: 'top', label: t('Top analyst'), lo: tg.top, tone: 'analyst' });
    if (tg.ms) out.push({ key: 'ms', label: t('Morningstar fair value'), lo: tg.ms, tone: 'fair' });
    if (tg.lynch) out.push({ key: 'lynch', label: t('Peter Lynch value'), lo: tg.lynch, tone: 'fair' });
    if (ai) out.push({ key: 'ai', label: t('AI value'), lo: ai, tone: 'ai' });
    if (wk) out.push({ key: 'wk', label: t('52-week range'), lo: wk.lo, hi: wk.hi, tone: 'market' });
    if (pos?.avgPrice) out.push({ key: 'cost', label: t('Your average cost'), lo: pos.avgPrice, tone: 'mine' });
    const ent = entries.filter(x => x > 0);
    if (ent.length) out.push({ key: 'plan', label: t('Planned buys'), lo: Math.min(...ent), hi: ent.length > 1 ? Math.max(...ent) : undefined, tone: 'mine' });
    return out;
  });
  const scale = $derived.by(() => {
    const vs = lanes.flatMap(l => [l.lo, l.hi ?? l.lo]).concat(price ? [price] : [], fair ? [fair.value * (1 - FAIR_BAND), fair.value * (1 + FAIR_BAND)] : []);
    if (!vs.length) return null;
    const mn = Math.min(...vs), mx = Math.max(...vs), pad = (mx - mn) * 0.05 || mx * 0.05;
    const a = mn - pad, b = mx + pad;
    return { at: (x: number) => (x - a) / (b - a) * 100 };
  });
  /** A position along the track column, as CSS: the lanes' label and value columns sit either side of it. */
  const inTrack = (p: number, offset = true) => `calc(${offset ? 'var(--lw) + ' : ''}(100% - var(--lw) - var(--vw)) * ${(p / 100).toFixed(4)})`;
  const laneTip = (l: Lane) => {
    const lines = [l.hi ? `${l.label}: ${usd(l.lo)} – ${usd(l.hi)}` : `${l.label}: ${usd(l.lo)}`];
    if (l.mid) lines.push(`${t('Consensus')}: ${usd(l.mid)}`);
    const at = l.mid ?? (l.hi ? null : l.lo);
    if (at && price) lines.push(`${signedPct(up(at), 1)} ${t('from today')}`);
    if (at && pos && l.tone !== 'mine' && l.key !== 'wk') lines.push(`${t('Your shares there')}: ${money(pos.qty * at)} (${money.signed(pos.qty * (at - price!))})`);
    return lines.join('\n');
  };

  // ── 4. Morningstar and the street ──
  /** What Morningstar's stars mean: where the price sits against its fair value, given the uncertainty. */
  const STAR_WORD: Record<number, string> = { 5: 'Well below fair value', 4: 'Below fair value', 3: 'Near fair value', 2: 'Above fair value', 1: 'Well above fair value' };
  const MOATS = ['None', 'Narrow', 'Wide'];
  const UNCS = ['Low', 'Medium', 'High', 'Very High', 'Extreme'];
  const STAR = 'M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.05 1.1-6.5-4.7-4.6 6.5-.95z';
  const lc = (s?: string) => (s || '').trim().toLowerCase();
  const moatAt = $derived(MOATS.findIndex(m => lc(m) === lc(rt.moat)));
  const uncAt = $derived(UNCS.findIndex(u => lc(u) === lc(rt.uncertainty)));
  const quant = $derived(lc(rt.msType).startsWith('q'));
  const msAge = $derived(rt.msDate ? Math.round((Date.parse(app.today) - Date.parse(rt.msDate)) / 864e5) : null);
  const ageText = (d: number) => d <= 0 ? t('today') : d === 1 ? t('yesterday') : d < 60 ? `${d} ${t('days ago')}` : `${Math.round(d / 30)} ${t('months ago')}`;
  const styleAt = $derived(parseStyle(rt.style));
  const hasMs = $derived(!!(tg.ms || rt.stars || rt.moat || rt.uncertainty || rt.style));
  const hasStreet = $derived(rt.buyPct != null);
  // The buy share as a ring: the filled part is the analysts rating it a buy.
  const ring = $derived(rt.buyPct != null && rt.buyPct > 0 ? ringArc(50, 39, -Math.PI / 2, Math.min(rt.buyPct / 100, 0.99999) * Math.PI * 2, 0) : null);
  const ringBack = ringArc(50, 39, -Math.PI / 2, Math.PI * 2 - 0.0001, 0);
  const buyWord = (b: number) => b >= 80 ? t('Strong buy consensus') : b >= 60 ? t('Mostly buy') : b >= 40 ? t('Split view') : t('Few buy ratings');

  // ── 5. Against the rest of the holdings, on one measure ──
  type Metric = 'analyst' | 'ms' | 'stars' | 'buy';
  let metric = $state<Metric>('analyst');
  const METRICS = $derived([
    { value: 'analyst' as const, label: t('Analyst upside') }, { value: 'ms' as const, label: t('Morningstar upside') },
    { value: 'stars' as const, label: t('Stars') }, { value: 'buy' as const, label: t('Buy %') },
  ]);
  const ranking = $derived.by(() => {
    const prices = new Map<string, number | null>(app.model.positions.map(p => [p.symbol, p.price]));
    if (!prices.has(sym)) prices.set(sym, price);
    const of = (s: string): number | null => {
      const p = prices.get(s), tt = app.targets[s], rr = app.ratings[s];
      if (metric === 'analyst') { const c = consensus(tt); return c && p ? (c / p - 1) * 100 : null; }
      if (metric === 'ms') return tt?.ms && p ? (tt.ms / p - 1) * 100 : null;
      if (metric === 'stars') return rr?.stars ?? null;
      return rr?.buyPct ?? null;
    };
    const out: { symbol: string; v: number }[] = [];
    for (const s of prices.keys()) { const v = of(s); if (v != null) out.push({ symbol: s, v }); }
    return out.sort((a, b) => b.v - a.v || a.symbol.localeCompare(b.symbol));
  });
  const fmtRank = (v: number) => metric === 'stars' ? `${v} ★` : metric === 'buy' ? pct(v, 0) : signedPct(v, 1);
  const rankTone = (v: number) => metric === 'stars' ? (v >= 4 ? 'gain' : v <= 2 ? 'loss' : 'flat') : metric === 'buy' ? (v >= 60 ? 'gain' : v < 40 ? 'loss' : 'flat') : sign(v);
  const rankNote = $derived(metric === 'analyst' ? t('to analyst consensus') : metric === 'ms' ? t('to Morningstar fair value') : metric === 'stars' ? t('by Morningstar stars') : t('by share of analysts rating it a buy'));
  const rank = $derived(ranking.findIndex(r => r.symbol === sym));
  const maxAbs = $derived(metric === 'stars' ? 5 : metric === 'buy' ? 100 : Math.max(1, ...ranking.map(r => Math.abs(r.v))));
  const hasNeg = $derived(ranking.some(r => r.v < 0));
  let rankEl = $state<HTMLElement | null>(null);
  // Bring this symbol's row into view inside the list, without moving the window behind it.
  $effect(() => {
    void sym; void ranking.length; void metric;
    const row = rankEl?.querySelector<HTMLElement>('.me');
    if (rankEl && row) rankEl.scrollTop = row.offsetTop - rankEl.clientHeight / 2 + row.clientHeight / 2;
  });

  const any = $derived(!!(cons || tg.top || tg.ms || tg.lynch) || hasMs || hasStreet || ai || rt.aiView);
</script>

{#if !any}
  <div class="empty-val">
    <svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 38h32M12 38V24M20 38V16M28 38V22M36 38V10" /></svg>
    <h4>{t('No price targets for')} {sym} {t('yet')}</h4>
    <p class="muted">{t('Analyst targets and the Peter Lynch value come from the target columns of your sheet. Morningstar’s fair value can be typed in here.')}</p>
    {#if onEditFair}<button class="btn" onclick={onEditFair}>{t('Set Morningstar fair value')}</button>{/if}
  </div>
{:else}
  <!-- 1. The verdict -->
  {#if v && fair}
    <section class="verdict {v.band}">
      <div class="gauge">
        <svg viewBox="-100 -98 200 112" role="img" aria-label="{bandWord(v.band)}, {pct(v.ratio * 100, 0)} {t('of fair value')}">
          {#each gSegs as s (s.cls)}<path d={s.d} class="seg {s.cls}" class:on={s.cls === v.band} />{/each}
          <g class="needle" style:transform="rotate({ang(v.ratio) * 180 / Math.PI}deg)">
            <path d="M0 -4L60 0L0 4Z" /><circle r="7" />
          </g>
          <text x="-80" y="12" class="gl">{t('Cheap')}</text><text x="80" y="12" class="gl">{t('Dear')}</text>
        </svg>
        <div class="gword">{bandWord(v.band)}</div>
        <div class="gsub muted">{t('Price is')} {pct(v.ratio * 100, 0)} {t('of fair value')}</div>
      </div>
      <dl class="vfacts">
        <div class="big">
          <dt>{v.upside >= 0 ? t('Upside to fair value') : t('Downside to fair value')}</dt>
          <dd class={sign(v.upside)}>{signedPct(v.upside, 1)}</dd>
          <dd class="sub">{t('Fair value')} <strong>{usd(fair.value)}</strong> · {t('median of')} {fair.from.map(f => t(SOURCE[f])).join(', ')}</dd>
        </div>
        {#if cons}
          <div>
            <dt>{t('Analyst consensus')}</dt>
            <dd>{usd(cons)} <span class="small {sign(up(cons))}">{signedPct(up(cons), 1)}</span></dd>
            {#if tg.low && tg.high}<dd class="sub">{usd(tg.low)} – {usd(tg.high)}</dd>{/if}
          </div>
        {/if}
        {#if agreement}
          <div use:tip={t('Width of the analysts’ low-to-high range as a share of their consensus')}>
            <dt>{t('Analyst agreement')}</dt>
            <dd>{agreement}</dd>
            <dd class="sub">{t('range is')} {pct(sp, 0)} {t('of consensus')}</dd>
          </div>
        {/if}
        {#if pos}
          <div>
            <dt>{t('Your shares at fair value')}</dt>
            <dd>{money(pos.qty * fair.value)}</dd>
            <dd class="sub {sign(fair.value - (price ?? 0))}">{money.signed(pos.qty * (fair.value - (price ?? 0)))} {t('from today')}</dd>
          </div>
          {#if pos.avgPrice}
            {@const mos = (fair.value / pos.avgPrice - 1) * 100}
            <div use:tip={t('How far below fair value your average cost sits: the margin of safety you bought with')}>
              <dt>{t('Your cost vs fair value')}</dt>
              <dd class={sign(mos)}>{mos >= 0 ? pct(mos, 1) + ' ' + t('below') : pct(-mos, 1) + ' ' + t('above')}</dd>
              <dd class="sub">{t('Avg cost')} {usd(pos.avgPrice)}</dd>
            </div>
          {/if}
        {/if}
      </dl>
    </section>
  {/if}

  <!-- PortTeam's stance and value: a second pair of eyes, kept apart from the verdict above. -->
  {#if rt.aiView || ai}
    <section class="aiview" use:tip={t('From PortTeam’s own analysis of the stock. It is not part of the fair value or the gauge.')}>
      <h4>{t('AI view')}</h4>
      {#if rt.aiView}<span class="stance {viewTone(rt.aiView)}">{t(rt.aiView)}</span>{/if}
      {#if ai}<span class="aival"><span class="muted">{t('AI value')}</span> <strong>{usd(ai)}</strong>{#if price}{' '}<span class={sign(up(ai))}>{signedPct(up(ai), 1)}</span>{/if}</span>{/if}
    </section>
  {/if}

  <!-- 4. Morningstar and the street, side by side (drawn high up: they are the second opinion on the verdict) -->
  {#if hasMs || hasStreet}
    <section class="ratings" class:one={!(hasMs && hasStreet)}>
      {#if hasMs}
        <article class="rcard">
          <header class="rhead">
            <h4>Morningstar</h4>
            {#if rt.msType}
              <span class="pill rtype" use:tip={quant ? t('Rated by Morningstar’s quantitative model, not a covering analyst') : t('Rated by a Morningstar analyst who covers the company')}>{quant ? t('Quant rating') : t('Analyst rating')}</span>
            {/if}
          </header>
          {#if rt.stars}
            <div class="stars" role="img" aria-label="{rt.stars} {t('of 5 stars')}">
              {#each [1, 2, 3, 4, 5] as i (i)}<svg viewBox="0 0 24 24" class:on={i <= rt.stars} aria-hidden="true"><path d={STAR} /></svg>{/each}
            </div>
            <div class="starword s{rt.stars}">{t(STAR_WORD[rt.stars])}</div>
          {/if}
          {#if tg.ms}
            <div class="msfair"><span class="muted">{t('Fair value')}</span> <strong>{usd(tg.ms)}</strong>
              {#if price}<span class={sign(up(tg.ms))}>{signedPct(up(tg.ms), 1)}</span>{/if}</div>
          {/if}
          {#if moatAt >= 0}
            <div class="scale" use:tip={t('Economic moat: how durable the company’s edge over competitors is. Wide lasts 20+ years, narrow 10+.')}>
              <span class="slab">{t('Moat')}</span>
              <span class="steps moat">{#each MOATS as m, i (m)}<span class:on={i <= moatAt && moatAt > 0} class:cur={i === moatAt}>{t(m)}</span>{/each}</span>
            </div>
          {/if}
          {#if uncAt >= 0}
            <div class="scale" use:tip={t('Fair value uncertainty: how wide the range of outcomes is. The higher it is, the bigger the discount Morningstar wants before it calls the stock cheap.')}>
              <span class="slab">{t('Uncertainty')}</span>
              <span class="steps unc">{#each UNCS as u, i (u)}<span class:on={i <= uncAt} class:cur={i === uncAt} title={t(u)}>{t(u)}</span>{/each}</span>
            </div>
          {:else if rt.uncertainty}
            <div class="scale"><span class="slab">{t('Uncertainty')}</span><span>{rt.uncertainty}</span></div>
          {/if}
          {#if rt.style}
            <div class="scale" use:tip={t('Morningstar’s style box: company size down the side (large, mid, small), value against growth across the top')}>
              <span class="slab">{t('Style')}</span>
              <span class="stylerow"><StyleBox mini mark={styleAt} /><span><strong>{styleAt ? `${t(styleAt.label.split(' ')[0])} ${t(styleAt.label.split(' ')[1])}` : rt.style}</strong>
                {#if styleAt}<span class="muted small stylehint">{t(['large company', 'mid-size company', 'small company'][styleAt.size])}, {t(['priced for value', 'between value and growth', 'priced for growth'][styleAt.style])}</span>{/if}</span></span>
            </div>
          {/if}
          {#if rt.msDate && msAge != null}
            <div class="rfoot small" class:stale={msAge > 120}>{t('Report')} {date(rt.msDate)} · {ageText(msAge)}{#if msAge > 120}{' '}· {t('older report')}{/if}</div>
          {/if}
        </article>
      {/if}
      {#if hasStreet}
        <article class="rcard">
          <header class="rhead"><h4>{t('Wall Street')}</h4>{#if rt.analysts}<span class="muted small">{rt.analysts} {rt.analysts === 1 ? t('analyst') : t('analysts')}</span>{/if}</header>
          <div class="street">
            <svg viewBox="-52 -52 104 104" class="ring" role="img" aria-label="{pct(rt.buyPct, 0)} {t('rate it a buy')}">
              <path d={ringBack} class="rback" />
              {#if ring}<path d={ring} class="rfill" class:mid={rt.buyPct! < 60 && rt.buyPct! >= 40} class:low={rt.buyPct! < 40} />{/if}
              <text y="2" class="rnum">{pct(rt.buyPct, 0)}</text><text y="18" class="rsub">{t('buy')}</text>
            </svg>
            <div class="sfacts">
              <div class="sword">{buyWord(rt.buyPct!)}</div>
              <div class="muted small">{rt.analysts ? `${Math.round(rt.buyPct! / 100 * rt.analysts)} ${t('of')} ${rt.analysts} ${t('analysts rate it a buy')}` : t('share of analysts rating it a buy')}</div>
              {#if cons}<div class="small">{t('Their consensus target')} <strong>{usd(cons)}</strong> <span class={sign(up(cons))}>{signedPct(up(cons), 1)}</span></div>{/if}
              {#if rt.analysts != null && rt.analysts < 5}<div class="thin small">{t('Thin coverage: a handful of analysts decide this number.')}</div>{/if}
            </div>
          </div>
        </article>
      {/if}
    </section>
  {/if}

  <!-- 2. The analysts' twelve months, drawn on from the last year -->
  {#if cone}
    <section>
      <div class="sec-head"><h3>{t('Where analysts see it going')}</h3><span class="muted small">{t('the last year, then their twelve-month targets')}</span></div>
      <div class="cone">
        <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
          <rect x={X0} y="0" width={W - X0} height={H} class="future" />
          <path d={cone.area} class="harea" />
          <path d={cone.fan} class="fan" />
          {#if cone.yf != null}<line x1="0" x2={X1} y1={cone.yf} y2={cone.yf} class="fairline" />{/if}
          <line x1="0" x2={X1} y1={cone.yp} y2={cone.yp} class="nowline-h" />
          {#if cone.ycost != null}<line x1="0" x2={X1} y1={cone.ycost} y2={cone.ycost} class="costline" />{/if}
          {#if cone.ya != null}<line x1={X0} x2={X1} y1={cone.yp} y2={cone.ya} class="ailine" />{/if}
          {#if cone.yt != null}<line x1={X0} x2={X1} y1={cone.yp} y2={cone.yt} class="topline" />{/if}
          {#if cone.yc != null}<line x1={X0} x2={X1} y1={cone.yp} y2={cone.yc} class="consline" />{/if}
          <line x1={X0} x2={X0} y1="0" y2={H} class="today" />
          <path d={cone.line} class="hline" />
        </svg>
        <span class="now" style:left="{X0 / W * 100}%" style:top="{cone.yp / H * 100}%"></span>
        {#each cone.labels as l (l.k)}
          <span class="tick {l.k}" style:left="{X1 / W * 100}%" style:top="{l.y}%"></span>
          <span class="lab {l.k}" style:left="calc({X1 / W * 100}% + 10px)" style:top="{l.at}%">
            <b>{usd(l.v)}</b>{#if l.k !== 'now'}{' '}<span class={sign(up(l.v))}>{signedPct(up(l.v), 0)}</span>{/if}<i>{l.name}</i>
          </span>
        {/each}
      </div>
      <div class="xaxis small muted">
        <span>{monthYear(cone.start)}</span>
        <span style:left="{X0 / W * 100}%">{t('Today')}</span>
        <span style:left="{X1 / W * 100}%">+12 {t('mo')}</span>
      </div>
      <div class="legend small muted">
        <span><i class="k fan"></i>{t('Analyst low to high')}</span>
        {#if cons}<span><i class="k cons"></i>{t('Consensus')}</span>{/if}
        {#if tg.top}<span><i class="k top"></i>{t('Top analyst')}</span>{/if}
        {#if fair}<span><i class="k fair"></i>{t('Fair value')}</span>{/if}
        {#if ai}<span><i class="k ai"></i>{t('AI value')}</span>{/if}
        <span><i class="k now"></i>{t('Now')}</span>
        {#if pos?.avgPrice}<span><i class="k cost"></i>{t('Your avg cost')}</span>{/if}
      </div>
    </section>
  {/if}

  <!-- 3. Every estimate on one scale -->
  {#if scale && lanes.length}
    <section>
      <div class="sec-head"><h3>{t('Every estimate, one scale')}</h3><span class="muted small">{t('hover a row for what it means for your shares')}</span></div>
      <div class="field">
        <div class="lanes">
          {#if fair}
            <span class="fairzone" style:left={inTrack(scale.at(fair.value * (1 - FAIR_BAND)))} style:width={inTrack(scale.at(fair.value * (1 + FAIR_BAND)) - scale.at(fair.value * (1 - FAIR_BAND)), false)} use:tip={`${t('Fair value')} ${usd(fair.value)} ±${FAIR_BAND * 100}%`}></span>
          {/if}
          {#if price}
            <span class="nowline" style:left={inTrack(scale.at(price))}><em>{t('Now')} {usd(price)}</em></span>
          {/if}
          {#each lanes as l (l.key)}
            {@const at = l.mid ?? (l.hi ? null : l.lo)}
            <div class="lane {l.tone}" use:tip={laneTip(l)}>
              <span class="lname">{l.label}</span>
              <span class="track">
                {#if l.hi}
                  <span class="bar" style:left="{scale.at(l.lo)}%" style:width="{Math.max(0.6, scale.at(l.hi) - scale.at(l.lo))}%"></span>
                  {#if l.mid}<span class="mid" style:left="{scale.at(l.mid)}%"></span>{/if}
                {:else}
                  <span class="dot" style:left="{scale.at(l.lo)}%"></span>
                {/if}
              </span>
              <span class="lval">{l.hi && !l.mid ? `${usd(l.lo)} – ${usd(l.hi)}` : usd(at)}{#if at && price && l.key !== 'wk'}<span class="small {sign(up(at))}">{signedPct(up(at), 1)}</span>{/if}</span>
            </div>
          {/each}
        </div>
      </div>
    </section>
  {/if}

  <!-- 5. Against the rest of the holdings -->
  {#if app.model.positions.length > 1}
    <section>
      <div class="sec-head">
        <h3>{t('Across your holdings')}</h3>
        <span class="muted small">{#if rank >= 0}{sym} {t('ranks')} <strong>#{rank + 1}</strong> {t('of')} {ranking.length}{:else}{sym} {t('has no figure on this measure')}{/if} · {rankNote}</span>
      </div>
      <div class="rmetric"><Seg small label={t('Rank by')} options={METRICS} bind:value={metric} /></div>
      <ol class="rank" class:split={hasNeg} bind:this={rankEl}>
        {#each ranking as r (r.symbol)}
          <li class:me={r.symbol === sym}>
            <button class="rsym" onclick={() => app.symbol = r.symbol} disabled={r.symbol === sym}>{r.symbol}</button>
            <span class="rtrack">
              <span class="rbar {rankTone(r.v)}" style:width="{Math.abs(r.v) / maxAbs * (hasNeg ? 50 : 100)}%"></span>
            </span>
            <span class="rval {rankTone(r.v)}">{fmtRank(r.v)}</span>
          </li>
        {/each}
      </ol>
      {#if !ranking.length}<p class="muted small">{t('No holding has a figure on this measure yet.')}</p>{/if}
    </section>
  {/if}

  <p class="source small muted">
    {t('Analyst targets and the Peter Lynch value come from your sheet, refreshed about weekly. Morningstar’s rating and Wall Street’s buy share are filled in each morning by PortTeam. Fair value is the median of the views present, and the fair band is ±10% of it.')}
    {#if onEditFair}<button class="linkish" onclick={onEditFair}>{tg.ms ? t('Change Morningstar fair value') : t('Set Morningstar fair value')}</button>{/if}
  </p>
{/if}

<style>
  section { min-width: 0; }
  .sec-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px var(--sp-3); padding-bottom: var(--sp-3); }
  h3 { font: 650 20px/1.15 var(--font-display); letter-spacing: -0.02em; }
  .small { font-size: 13px; }

  /* ── Verdict ── */
  .verdict { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: var(--sp-6); align-items: center; padding: var(--sp-5); border-radius: var(--radius); background: var(--sunk); }
  .gauge { text-align: center; }
  .gauge svg { width: 100%; max-width: 230px; display: block; margin: 0 auto; overflow: visible; }
  .seg { opacity: 0.32; transition: opacity 0.2s var(--ease); }
  .seg.on { opacity: 1; }
  .seg.under { fill: var(--gain); }
  .seg.fair { fill: var(--honey); }
  .seg.over { fill: var(--loss); }
  .needle { fill: var(--ink); transition: transform 0.6s var(--ease); }
  .needle circle { stroke: var(--sunk); stroke-width: 3; }
  .gl { font-size: 11px; fill: var(--muted); text-anchor: middle; }
  .gword { font: 700 22px/1.1 var(--font-display); letter-spacing: -0.02em; margin-top: 4px; }
  .verdict.under .gword { color: var(--gain); }
  .verdict.fair .gword { color: var(--honey); }
  .verdict.over .gword { color: var(--loss); }
  .gsub { font-size: 13px; margin-top: 2px; }
  .vfacts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-5) var(--sp-5); margin: 0; }
  .vfacts > div { min-width: 0; }
  .vfacts .big { grid-column: 1 / -1; }
  dt { font-size: 13px; color: var(--muted); }
  dd { margin: 2px 0 0; font: 650 19px/1.2 var(--font-display); letter-spacing: -0.02em; font-variant-numeric: lining-nums tabular-nums; }
  .big dd:first-of-type { font: 750 clamp(34px, 5vw, 48px)/1 var(--font-display); letter-spacing: -0.04em; }
  dd.sub { font: 400 13px/1.4 var(--font); letter-spacing: 0; color: var(--ink-2); margin-top: 4px; }
  dd.sub.gain { color: var(--gain); } dd.sub.loss { color: var(--loss); }
  dd .small { font: 500 13px var(--font); letter-spacing: 0; }

  /* ── PortTeam's view. Its colour sits between the accent and the loss red, used by nothing else here. ── */
  .aiview, .cone, .legend, .lanes { --ai: color-mix(in oklab, var(--accent) 50%, var(--loss)); }
  .aiview { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-4); padding: var(--sp-4) var(--sp-5); border-radius: var(--radius); border: 1px solid var(--line); }
  .aiview h4 { font: 650 17px/1.2 var(--font-display); letter-spacing: -0.01em; }
  .stance { padding: 3px 12px; border-radius: 999px; font-size: 14px; font-weight: 650; background: var(--wash); color: var(--ink-2); }
  .stance.gain { background: var(--gain); color: var(--card); }
  .stance.loss { background: var(--loss); color: var(--card); }
  .aival { font-size: 14px; font-variant-numeric: lining-nums tabular-nums; }
  .aival strong { font-size: 18px; font-weight: 650; }
  .ailine { stroke: var(--ai); stroke-width: 2; stroke-dasharray: 2 4; }
  .tick.ai { background: var(--ai); } .lab.ai b { color: var(--ai); }
  .k.ai { border-color: var(--ai); border-top-style: dotted; }
  .ai .dot { background: var(--ai); }

  /* ── Morningstar and the street ── */
  .ratings { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-4); }
  .ratings.one { grid-template-columns: minmax(0, 1fr); }
  .rcard { display: grid; gap: var(--sp-3); align-content: start; padding: var(--sp-5); border-radius: var(--radius); border: 1px solid var(--line); background: var(--card); min-width: 0; }
  .rhead { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); }
  .rhead h4 { font: 650 17px/1.2 var(--font-display); letter-spacing: -0.01em; }
  .rtype { cursor: help; }
  .stars { display: flex; gap: 3px; }
  .stars svg { width: 26px; height: 26px; fill: var(--wash); stroke: var(--line); stroke-width: 1; stroke-linejoin: round; }
  .stars svg.on { fill: var(--gold); stroke: color-mix(in oklab, var(--gold) 70%, var(--ink)); }
  .starword { font-weight: 600; font-size: 14px; margin-top: -4px; }
  .starword.s5, .starword.s4 { color: var(--gain); }
  .starword.s3 { color: var(--honey); }
  .starword.s2, .starword.s1 { color: var(--loss); }
  .msfair { font-size: 14px; display: flex; align-items: baseline; gap: 6px; }
  .msfair strong { font-size: 18px; font-weight: 650; font-variant-numeric: lining-nums tabular-nums; }
  .scale { display: grid; grid-template-columns: 82px minmax(0, 1fr); align-items: center; gap: var(--sp-2); font-size: 13px; cursor: help; }
  .slab { color: var(--muted); }
  .steps { display: grid; gap: 3px; }
  .steps.moat { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .steps.unc { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .steps span { padding: 4px 2px; text-align: center; border-radius: 4px; background: var(--wash); color: var(--muted); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .moat span.on { background: color-mix(in oklab, var(--gain) 22%, var(--card)); color: var(--ink-2); }
  .unc span.on { background: color-mix(in oklab, var(--honey) 24%, var(--card)); color: var(--ink-2); }
  .unc span.on:nth-child(n+4) { background: color-mix(in oklab, var(--loss) 22%, var(--card)); }
  .steps span.cur { color: var(--ink); font-weight: 650; outline: 1.5px solid color-mix(in oklab, var(--ink) 40%, transparent); outline-offset: -1.5px; }
  .stylerow { display: flex; align-items: center; gap: var(--sp-3); }
  .stylerow strong { display: block; font-size: 14px; }
  .stylehint { display: block; line-height: 1.3; }
  .rfoot { color: var(--muted); }
  .rfoot.stale { color: var(--honey); }
  .street { display: grid; grid-template-columns: 116px minmax(0, 1fr); gap: var(--sp-4); align-items: center; }
  .ring { width: 116px; height: 116px; display: block; }
  .rback { fill: var(--wash); }
  .rfill { fill: var(--gain); }
  .rfill.mid { fill: var(--honey); }
  .rfill.low { fill: var(--loss); }
  .rnum { font: 750 22px var(--font-display); text-anchor: middle; fill: var(--ink); letter-spacing: -0.03em; }
  .rsub { font-size: 11px; text-anchor: middle; fill: var(--muted); }
  .sfacts { display: grid; gap: 6px; min-width: 0; }
  .sword { font: 650 17px/1.2 var(--font-display); }
  .thin { color: var(--honey); }
  .rmetric { margin-bottom: var(--sp-3); }

  /* ── Cone ── */
  .cone { position: relative; height: clamp(220px, 32vh, 300px); }
  .cone svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
  .cone path, .cone line { vector-effect: non-scaling-stroke; }
  .future { fill: var(--wash); opacity: 0.5; }
  .harea { fill: color-mix(in oklab, var(--ink) 6%, transparent); }
  .hline { fill: none; stroke: var(--ink); stroke-width: 2; stroke-linejoin: round; }
  .fan { fill: color-mix(in oklab, var(--accent) 22%, transparent); stroke: color-mix(in oklab, var(--accent) 55%, transparent); stroke-width: 1; }
  .consline { stroke: var(--accent); stroke-width: 2.5; stroke-dasharray: 7 5; }
  .topline { stroke: var(--honey); stroke-width: 1.5; stroke-dasharray: 3 4; }
  .fairline { stroke: var(--ink-2); stroke-width: 1.2; stroke-dasharray: 2 5; }
  .today { stroke: var(--line); stroke-width: 1; }
  .now { position: absolute; width: 11px; height: 11px; margin: -5.5px 0 0 -5.5px; border-radius: 50%; background: var(--ink); border: 2px solid var(--card); pointer-events: none; }
  .tick { position: absolute; width: 7px; height: 7px; margin: -3.5px 0 0 -3.5px; border-radius: 50%; background: var(--accent); }
  .tick.top { background: var(--honey); } .tick.fair { background: var(--ink-2); }
  .tick.now { background: var(--ink); } .tick.cost { background: var(--gold); }
  .lab.now b { color: var(--ink); } .lab.cost b { color: var(--gold); }
  .nowline-h { stroke: var(--ink); stroke-width: 1.5; stroke-opacity: 0.8; }
  .costline { stroke: var(--gold); stroke-width: 1.6; stroke-dasharray: 8 4; }
  .tick.high, .tick.low { background: color-mix(in oklab, var(--accent) 60%, var(--card)); }
  .lab { position: absolute; transform: translateY(-50%); display: flex; align-items: baseline; gap: 5px; white-space: nowrap; font-size: 12.5px; line-height: 1.2; }
  .lab b { font-weight: 650; font-variant-numeric: tabular-nums; }
  .lab i { font-style: normal; color: var(--muted); font-size: 11.5px; }
  .lab.cons b { color: var(--accent); }
  .xaxis { position: relative; height: 20px; margin-top: 6px; }
  .xaxis span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
  .xaxis span:first-child { left: 0; transform: none; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px var(--sp-4); margin-top: var(--sp-2); }
  .legend span { display: inline-flex; align-items: center; gap: 6px; }
  .k { display: inline-block; width: 18px; height: 0; border-top: 2px solid; }
  .k.fan { height: 10px; border: 1px solid color-mix(in oklab, var(--accent) 55%, transparent); background: color-mix(in oklab, var(--accent) 22%, transparent); border-radius: 2px; }
  .k.cons { border-color: var(--accent); border-top-style: dashed; }
  .k.top { border-color: var(--honey); border-top-style: dotted; }
  .k.fair { border-color: var(--ink-2); border-top-style: dotted; }
  .k.now { border-color: var(--ink); border-top-style: solid; opacity: 0.8; }
  .k.cost { border-color: var(--gold); border-top-style: dashed; }

  /* ── Football field ── */
  .field { padding-top: 22px; }
  .lanes { position: relative; display: grid; gap: 2px; }
  /* The fair band and today's price run down every lane, so they sit in the track column's space. */
  .lanes { --lw: 170px; --vw: 150px; }
  .fairzone, .nowline { position: absolute; top: -22px; bottom: 0; pointer-events: none; }
  .fairzone { pointer-events: auto; background: color-mix(in oklab, var(--honey) 14%, transparent); border-inline: 1px dashed color-mix(in oklab, var(--honey) 60%, transparent); }
  .nowline { width: 0; border-left: 2px solid var(--ink); }
  .nowline em { position: absolute; top: 0; left: 0; transform: translateX(-50%); font-style: normal; font-size: 12px; font-weight: 650; background: var(--ink); color: var(--bg); padding: 1px 7px; border-radius: 999px; white-space: nowrap; }
  .lane { display: grid; grid-template-columns: var(--lw) minmax(0, 1fr) var(--vw); align-items: center; gap: 0; min-height: 34px; border-radius: var(--radius-xs); }
  .lane:hover { background: var(--wash); }
  .lname { font-size: 14px; padding-left: var(--sp-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .track { position: relative; height: 34px; }
  .track::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; border-top: 1px solid var(--line-soft); }
  .bar { position: absolute; top: 50%; height: 12px; margin-top: -6px; border-radius: 6px; }
  .mid { position: absolute; top: 50%; width: 3px; height: 20px; margin: -10px 0 0 -1.5px; border-radius: 2px; background: var(--ink); }
  .dot { position: absolute; top: 50%; width: 13px; height: 13px; margin: -6.5px 0 0 -6.5px; border-radius: 50%; border: 2px solid var(--card); }
  .analyst .bar { background: color-mix(in oklab, var(--accent) 45%, transparent); }
  .analyst .dot { background: var(--accent); }
  .fair .dot { background: var(--honey); }
  .market .bar { background: color-mix(in oklab, var(--ink) 16%, transparent); }
  .mine .dot { background: var(--ink); }
  .mine .bar { background: color-mix(in oklab, var(--ink) 30%, transparent); }
  .lval { text-align: right; padding-right: var(--sp-2); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; display: flex; justify-content: flex-end; align-items: baseline; gap: 6px; }
  .lval .small { font-weight: 500; font-size: 12px; min-width: 48px; text-align: right; }

  /* ── Ranking ── */
  .rank { list-style: none; margin: 0; padding: 0; display: grid; gap: 1px; max-height: 340px; overflow-y: auto; position: relative; }
  .rank li { display: grid; grid-template-columns: 64px minmax(0, 1fr) 64px; align-items: center; gap: var(--sp-3); padding: 3px var(--sp-2); border-radius: var(--radius-xs); }
  .rank li.me { background: var(--accent-soft); }
  .rsym { text-align: left; font-weight: 600; font-size: 13px; padding: 2px 0; }
  .rsym:not(:disabled):hover { color: var(--accent); text-decoration: underline; }
  .rsym:disabled { cursor: default; color: var(--ink); }
  .rtrack { position: relative; height: 12px; }
  .rbar { position: absolute; top: 0; bottom: 0; left: 0; border-radius: 3px; min-width: 2px; }
  .rbar.gain { background: var(--gain); } .rbar.loss { background: var(--loss); } .rbar.flat { background: var(--muted); }
  .split .rtrack::before { content: ''; position: absolute; left: 50%; top: -3px; bottom: -3px; border-left: 1px solid var(--line); }
  .split .rbar.gain, .split .rbar.flat { left: 50%; }
  .split .rbar.loss { left: auto; right: 50%; }
  .rank li:not(.me) .rbar { opacity: 0.55; }
  .rval { text-align: right; font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }

  .source { line-height: 1.5; margin: 0; }
  .linkish { color: var(--accent); font-weight: 600; margin-left: 4px; }
  .linkish:hover { text-decoration: underline; }
  .empty-val { display: grid; justify-items: center; gap: var(--sp-3); text-align: center; padding: var(--sp-8) var(--sp-5); border-radius: var(--radius); background: var(--sunk); color: var(--ink-2); }
  .empty-val h4 { font: 650 19px/1.2 var(--font-display); color: var(--ink); }
  .empty-val p { max-width: 46ch; margin: 0; line-height: 1.5; }

  @media (max-width: 700px) {
    .ratings { grid-template-columns: minmax(0, 1fr); }
    .street { grid-template-columns: 96px minmax(0, 1fr); }
    .ring { width: 96px; height: 96px; }
    .verdict { grid-template-columns: minmax(0, 1fr); gap: var(--sp-4); padding: var(--sp-4); }
    .vfacts { gap: var(--sp-4); }
    .lanes { --lw: 110px; --vw: 104px; }
    .lname { font-size: 12.5px; }
    .lval { font-size: 12.5px; flex-direction: column; align-items: flex-end; gap: 0; }
    .lab { font-size: 11px; } .lab i { display: none; }
    .cone { height: 220px; }
  }
</style>
