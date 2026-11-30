<script lang="ts">
  // The symbol window's Valuation tab: what the sheet's price targets and fair values say about
  // today's price. Four views of the same handful of numbers:
  //   1. a verdict: one blended fair value, a gauge, and what it would mean for the shares held;
  //   2. the analysts' twelve-month cone drawn on from the last year of closes;
  //   3. every estimate on one price scale, with today's price and the fair band across them;
  //   4. this symbol's upside against every other holding's.
  import { pct, sign, signedPct, usd } from '../../core/format.ts';
  import type { Position } from '../../core/types.ts';
  import { FAIR_BAND, blendedFair, consensus, spread, upsideRanking, verdict } from '../../core/valuation.ts';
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
    const all = [...hist.map(p => p.v), lo, hi, ...(tg.top ? [tg.top] : []), ...(fair ? [fair.value] : [])];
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
      yp, yc: cons ? y(cons) : null, yt: tg.top ? y(tg.top) : null, yf: fair ? y(fair.value) : null,
      labels, start: hist[0].d,
    };
  });
  const monthYear = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

  // ── 3. Every estimate on one scale ──
  interface Lane { key: string; label: string; lo: number; hi?: number; mid?: number; tone: 'analyst' | 'fair' | 'mine' | 'market' }
  const lanes = $derived.by<Lane[]>(() => {
    const out: Lane[] = [];
    if (tg.low && tg.high) out.push({ key: 'range', label: t('Analyst range'), lo: tg.low, hi: tg.high, mid: cons ?? undefined, tone: 'analyst' });
    else if (cons) out.push({ key: 'cons', label: t('Analyst consensus'), lo: cons, tone: 'analyst' });
    if (tg.avg && tg.median && Math.abs(tg.avg - tg.median) > 0.005) out.push({ key: 'avg', label: t('Analyst average'), lo: tg.avg, tone: 'analyst' });
    if (tg.top) out.push({ key: 'top', label: t('Top analyst'), lo: tg.top, tone: 'analyst' });
    if (tg.ms) out.push({ key: 'ms', label: t('Morningstar fair value'), lo: tg.ms, tone: 'fair' });
    if (tg.lynch) out.push({ key: 'lynch', label: t('Peter Lynch value'), lo: tg.lynch, tone: 'fair' });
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

  // ── 4. Upside to consensus across the holdings ──
  const ranking = $derived.by(() => {
    const prices: Record<string, number | null> = {};
    for (const p of app.model.positions) prices[p.symbol] = p.price;
    if (!(sym in prices)) prices[sym] = price;
    return upsideRanking(app.targets, prices, Object.keys(prices));
  });
  const rank = $derived(ranking.findIndex(r => r.symbol === sym));
  const maxAbs = $derived(Math.max(1, ...ranking.map(r => Math.abs(r.upside))));
  const hasNeg = $derived(ranking.some(r => r.upside < 0));
  let rankEl = $state<HTMLElement | null>(null);
  // Bring this symbol's row into view inside the list, without moving the window behind it.
  $effect(() => {
    void sym; void ranking.length;
    const row = rankEl?.querySelector<HTMLElement>('.me');
    if (rankEl && row) rankEl.scrollTop = row.offsetTop - rankEl.clientHeight / 2 + row.clientHeight / 2;
  });

  const any = $derived(!!(cons || tg.top || tg.ms || tg.lynch));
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
          {#if cone.yt != null}<line x1={X0} x2={X1} y1={cone.yp} y2={cone.yt} class="topline" />{/if}
          {#if cone.yc != null}<line x1={X0} x2={X1} y1={cone.yp} y2={cone.yc} class="consline" />{/if}
          <line x1={X0} x2={X0} y1="0" y2={H} class="today" />
          <path d={cone.line} class="hline" />
        </svg>
        <span class="now" style:left="{X0 / W * 100}%" style:top="{cone.yp / H * 100}%"></span>
        {#each cone.labels as l (l.k)}
          <span class="tick {l.k}" style:left="{X1 / W * 100}%" style:top="{l.y}%"></span>
          <span class="lab {l.k}" style:left="calc({X1 / W * 100}% + 10px)" style:top="{l.at}%">
            <b>{usd(l.v)}</b> <span class={sign(up(l.v))}>{signedPct(up(l.v), 0)}</span><i>{l.name}</i>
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

  <!-- 4. Against the rest of the holdings -->
  {#if ranking.length > 1 && rank >= 0}
    <section>
      <div class="sec-head">
        <h3>{t('Upside across your holdings')}</h3>
        <span class="muted small">{sym} {t('ranks')} <strong>#{rank + 1}</strong> {t('of')} {ranking.length} · {t('to analyst consensus')}</span>
      </div>
      <ol class="rank" class:split={hasNeg} bind:this={rankEl}>
        {#each ranking as r (r.symbol)}
          <li class:me={r.symbol === sym}>
            <button class="rsym" onclick={() => app.symbol = r.symbol} disabled={r.symbol === sym}>{r.symbol}</button>
            <span class="rtrack">
              <span class="rbar {sign(r.upside)}" style:width="{Math.abs(r.upside) / maxAbs * (hasNeg ? 50 : 100)}%"></span>
            </span>
            <span class="rval {sign(r.upside)}">{signedPct(r.upside, 1)}</span>
          </li>
        {/each}
      </ol>
    </section>
  {/if}

  <p class="source small muted">
    {t('Analyst targets and the Peter Lynch value come from your sheet, refreshed about weekly; Morningstar’s is typed in by hand. Fair value is the median of the views present, and the fair band is ±10% of it.')}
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
    .verdict { grid-template-columns: minmax(0, 1fr); gap: var(--sp-4); padding: var(--sp-4); }
    .vfacts { gap: var(--sp-4); }
    .lanes { --lw: 110px; --vw: 104px; }
    .lname { font-size: 12.5px; }
    .lval { font-size: 12.5px; flex-direction: column; align-items: flex-end; gap: 0; }
    .lab { font-size: 11px; } .lab i { display: none; }
    .cone { height: 220px; }
  }
</style>
