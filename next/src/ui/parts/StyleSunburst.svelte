<script lang="ts">
  // The Allocation breakdown by Morningstar style, both levels in one ring: each style (Growth, Core,
  // Value) is a run of contiguous slices, one per company size (Large, Mid, Small), drawn in shades of
  // that style's own colour family, with a thin bracket round the run naming the style. Nothing to
  // click through: the table beside it lists the same tree, every size with its stocks.
  import { colorFor, pct, sign, signedPct } from '../../core/format.ts';
  import { SIZES, STYLES, parseStyle } from '../../core/style.ts';
  import type { Position } from '../../core/types.ts';
  import { app } from '../../state/app.svelte.ts';
  import { ringArc } from '../arc.ts';
  import { tip } from '../tip.ts';

  const t = app.t;
  const m = $derived(app.model);
  const money = $derived(app.money);

  /** Main level, in the order asked for: growth first. */
  const ORDER = ['Growth', 'Core', 'Value'] as const;
  // One colour family per style, darkest for Large to lightest for Small, so a style's sizes read as
  // one group. Fixed colours (as the other charts' palettes are): a theme token carries meaning here.
  const FAMILY: Record<(typeof ORDER)[number], string[]> = {
    Growth: ['#c2410c', '#ea7c3c', '#f6b27e'],   // red-orange
    Core:   ['#1f4fbf', '#4d7fe0', '#94b6f2'],   // blue
    Value:  ['#13804a', '#3aa86b', '#8fd1a8'],   // green
  };
  interface Node { key: string; label: string; value: number; pnl: number | null; cost: number; color: string; members: Position[]; children: Node[]; whole?: boolean }

  const tree = $derived.by(() => {
    const styles: Node[] = ORDER.map(s => ({ key: s, label: t(s), value: 0, pnl: 0, cost: 0, color: FAMILY[s][0], members: [],
      children: SIZES.map((z, j) => ({ key: `${s}/${z}`, label: t(z), value: 0, pnl: 0, cost: 0, color: FAMILY[s][j], members: [], children: [] })) }));
    const none: Node = { key: 'none', label: t('No style'), value: 0, pnl: 0, cost: 0, color: 'var(--muted)', members: [], children: [], whole: true };
    for (const p of m.positions) {
      const at = parseStyle(app.ratings[p.symbol]?.style);
      // parseStyle numbers styles Value, Core, Growth; this chart orders them Growth, Core, Value.
      const top = at ? styles[ORDER.indexOf(STYLES[at.style])] : none, leaf = at ? top.children[at.size] : null;
      for (const n of leaf ? [top, leaf] : [top]) { n.value += p.currentValue; n.pnl! += p.pnl; n.cost += p.costBasis; n.members.push(p); }
    }
    const out = styles.filter(s => s.value > 0);
    for (const s of out) { s.children = s.children.filter(c => c.value > 0); for (const c of s.children) c.members.sort((a, b) => b.currentValue - a.currentValue); }
    if (none.value > 0) { none.members.sort((a, b) => b.currentValue - a.currentValue); out.push(none); }
    if (app.prefs.inclCash && m.cash > 0) out.push({ key: 'cash', label: m.limit ? t('Room to buy') : t('Cash'), value: m.cash, pnl: null, cost: 0, color: colorFor('Cash'), members: [], children: [], whole: true });
    return out;
  });
  const total = $derived(tree.reduce((s, n) => s + n.value, 0));
  const share = (v: number) => total ? v / total * 100 : 0;

  // ── One ring: sizes side by side inside their style, a wider gap between styles ──
  const R0 = 58, R1 = 92, BR0 = 95.5, BR1 = 98, RL = 106;
  const SLICE_GAP = 0.008, GROUP_GAP = 0.05;
  interface Arc { n: Node; d: string; mid: number; span: number }
  interface Group { n: Node; d: string; mid: number; span: number }
  const arcs = $derived.by(() => {
    const slices: Arc[] = [], groups: Group[] = [];
    if (!(total > 0)) return { slices, groups };
    const room = Math.PI * 2 - (tree.length > 1 ? GROUP_GAP * tree.length : 0);
    let a = -Math.PI / 2 + (tree.length > 1 ? GROUP_GAP / 2 : 0);
    for (const n of tree) {
      const span = Math.min(n.value / total * room, Math.PI * 2 - 0.0001);
      const parts = n.whole ? [n] : n.children;
      let b = a;
      for (const c of parts) {
        const cs = n.whole ? span : c.value / total * room;
        slices.push({ n: c, d: ringArc(R1, R0, b, cs, parts.length > 1 ? SLICE_GAP : 0), mid: b + cs / 2, span: cs });
        b += cs;
      }
      groups.push({ n, d: ringArc(BR1, BR0, a, span, 0), mid: a + span / 2, span });
      a += span + (tree.length > 1 ? GROUP_GAP : 0);
    }
    return { slices, groups };
  });

  // Hovering a style lights its sizes; hovering a size keeps its style lit.
  let hover = $state<string | null>(null);
  const lit = (key: string) => hover == null || hover === key || hover.startsWith(key + '/') || key.startsWith(hover + '/');
  const find = (key: string | null) => { for (const n of tree) { if (n.key === key) return n; for (const c of n.children) if (c.key === key) return c; } return null; };
  const shown = $derived(find(hover));
  const fullLabel = (n: Node) => n.key.includes('/') ? `${t(n.key.split('/')[1])} ${t(n.key.split('/')[0])}` : n.label;
  const tipOf = (n: Node) => [`${fullLabel(n)}: ${pct(share(n.value), 1)} · ${money(n.value)}`, ...n.members.slice(0, 12).map(p => `${p.symbol}  ${pct(share(p.currentValue), 1)}`), ...(n.members.length > 12 ? [`+${n.members.length - 12} ${t('more')}`] : [])].join('\n');
  const ret = (n: Node) => n.pnl == null || !n.cost ? null : n.pnl / n.cost * 100;
  const sizeLetter = (key: string) => t(key.split('/')[1]).slice(0, 1);
</script>

<div class="split">
  <div class="burst">
    <svg viewBox="-172 -124 344 248" role="img" aria-label="{t('By style, then size')}: {tree.map(n => `${n.label} ${pct(share(n.value), 1)}`).join(', ')}">
      {#each arcs.slices as a (a.n.key)}
        <path d={a.d} style:fill={a.n.color} class:dim={!lit(a.n.key)} use:tip={tipOf(a.n)}
          role="presentation" onpointerenter={() => hover = a.n.key} onpointerleave={() => hover = null} />
        {#if a.span > 0.19 && a.n.key.includes('/')}
          <text x={(R0 + R1) / 2 * Math.cos(a.mid)} y={(R0 + R1) / 2 * Math.sin(a.mid)} class="lab" class:dark={a.n.key.endsWith('/Small')} class:dim={!lit(a.n.key)}>{sizeLetter(a.n.key)}</text>
        {/if}
      {/each}
      <!-- A thin bracket in the style's darkest shade round each run of slices, and the style's name beyond it. -->
      {#each arcs.groups as g (g.n.key)}
        <path d={g.d} style:fill={g.n.color} class="bracket" class:dim={!lit(g.n.key)} use:tip={tipOf(g.n)}
          role="presentation" onpointerenter={() => hover = g.n.key} onpointerleave={() => hover = null} />
        {#if g.span > 0.16}
          {@const c = Math.cos(g.mid)}
          <text x={RL * c} y={RL * Math.sin(g.mid)} class="glab" class:dim={!lit(g.n.key)}
            text-anchor={c > 0.25 ? 'start' : c < -0.25 ? 'end' : 'middle'}>{g.n.label} <tspan class="gpct">{pct(share(g.n.value), 0)}</tspan></text>
        {/if}
      {/each}
    </svg>
    <div class="centre">
      <span class="top">{shown ? fullLabel(shown) : t('Total')}</span>
      <span class="main">{shown ? pct(share(shown.value), 1) : money.compact(total)}</span>
      {#if shown && shown.members.length}<span class="hint">{shown.members.length} {shown.members.length === 1 ? t('stock') : t('stocks')}</span>{/if}
    </div>
    <div class="key small muted">
      <span>{t('One colour per style; darkest to lightest is Large, Mid, Small')}</span>
    </div>
  </div>

  <div class="table-scroll legend">
    <table class="tbl">
      <thead><tr><th>{t('Style, then size')}</th><th class="n">{t('Value')}</th><th class="n">{t('Weight')}</th><th class="n">{t('Return')}</th></tr></thead>
      <tbody>
        {#each tree as n (n.key)}
          {@const r = ret(n)}
          <tr class="lvl1" class:lit={hover === n.key} onpointerenter={() => hover = n.key} onpointerleave={() => hover = null}>
            <td><span class="sw" style:background={n.color}></span><strong>{n.label}</strong>
              {#if n.whole && n.members.length}<span class="syms">{#each n.members as p (p.symbol)}<button onclick={() => app.symbol = p.symbol}>{p.symbol}</button>{/each}</span>{/if}</td>
            <td class="n strong">{money(n.value)}</td>
            <td class="n strong">{pct(share(n.value), 1)}</td>
            <td class="n {sign(r)}">{r == null ? '' : signedPct(r, 1)}</td>
          </tr>
          {#each n.children as c (c.key)}
            {@const rc = ret(c)}
            <tr class="lvl2" class:lit={hover === c.key} onpointerenter={() => hover = c.key} onpointerleave={() => hover = null}>
              <td><span class="sw small" style:background={c.color}></span>{c.label}
                <span class="syms">{#each c.members as p (p.symbol)}<button onclick={() => app.symbol = p.symbol} use:tip={`${p.symbol}: ${pct(share(p.currentValue), 1)}`}>{p.symbol}</button>{/each}</span></td>
              <td class="n">{money(c.value)}</td>
              <td class="n">{pct(share(c.value), 1)}<span class="sub">{pct(n.value ? c.value / n.value * 100 : 0, 0)} {t('of')} {n.label}</span></td>
              <td class="n {sign(rc)}">{rc == null ? '' : signedPct(rc, 1)}</td>
            </tr>
          {/each}
        {/each}
      </tbody>
    </table>
  </div>
</div>

<style>
  /* The chart column is wider than the ring: the style names sit outside it, left and right. */
  .split { display: grid; grid-template-columns: minmax(300px, 520px) minmax(0, 1fr); gap: var(--sp-7); align-items: center; }
  .burst { position: relative; width: 100%; max-width: 520px; margin: 0 auto; }
  svg { width: 100%; height: auto; display: block; aspect-ratio: 344 / 248; overflow: visible; }
  path { transition: opacity 0.15s var(--ease); stroke: var(--card); stroke-width: 0.6; }
  path.dim, text.dim { opacity: 0.28; }
  /* Size letters sit on the slice: light text on the two darker shades, dark on the lightest. */
  .lab { text-anchor: middle; dominant-baseline: central; pointer-events: none; font-size: 9px; font-weight: 700; fill: #fff; }
  .lab.dark { fill: #1b1f27; }
  .bracket { stroke: none; }
  .glab { font-size: 9.5px; font-weight: 650; fill: var(--ink); dominant-baseline: central; pointer-events: none; }
  .gpct { font-weight: 500; fill: var(--muted); }
  /* The readout fills the hole; the key sits under the ring. */
  .centre { position: absolute; left: 50%; top: calc(50% - 14px); width: 26%; aspect-ratio: 1; translate: -50% -50%; display: grid; place-content: center; text-align: center; pointer-events: none; }
  .top { font-size: 12.5px; color: var(--ink-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .main { font: 750 clamp(20px, 2.6vw, 28px)/1.1 var(--font-display); letter-spacing: -0.03em; font-variant-numeric: lining-nums tabular-nums; }
  .hint { font-size: 11px; color: var(--muted); }
  .key { display: flex; justify-content: center; gap: var(--sp-4); margin-top: var(--sp-2); }
  .legend { max-height: 520px; overflow-y: auto; }
  .legend thead th { position: sticky; top: 0; background: var(--card); z-index: 1; }
  .sw { display: inline-block; width: 11px; height: 11px; border-radius: 50%; margin-right: 8px; vertical-align: -1px; }
  .sw.small { width: 9px; height: 9px; }
  tr.lvl1 td { border-top: 1px solid var(--line); padding-top: 10px; }
  tr.lvl2 td:first-child { padding-left: 26px; }
  tr.lit td { background: var(--sunk); }
  .syms { display: flex; flex-wrap: wrap; gap: 2px 8px; margin-top: 3px; padding-left: 0; }
  .lvl1 .syms { padding-left: 19px; }
  .syms button { font-size: 11.5px; color: var(--muted); font-weight: 500; }
  .syms button:hover { color: var(--accent); text-decoration: underline; }
  .sub { display: block; font-size: 11px; color: var(--muted); }
  @media (max-width: 820px) { .split { grid-template-columns: minmax(0, 1fr); } .burst { max-width: 440px; } }
</style>
