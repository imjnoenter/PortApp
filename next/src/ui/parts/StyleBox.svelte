<script lang="ts">
  // Morningstar's style box: sizes down (Large, Mid, Small), styles across (Value, Core, Growth).
  // Two faces of one grid:
  //   mini  – one stock: its own box filled, the other eight empty (the Valuation tab);
  //   full  – a portfolio: each box shaded by the share of money in it, with row and column totals.
  import { SIZES, STYLES } from '../../core/style.ts';
  import { pct } from '../../core/format.ts';
  import { app } from '../../state/app.svelte.ts';
  import { tip } from '../tip.ts';

  interface Cell { pct: number; label?: string; tip?: string; count?: number }
  let { mini = false, mark = null, cells = null, bySize = null, byStyle = null, onpick }: {
    mini?: boolean;
    /** mini: the stock's own box. */
    mark?: { size: number; style: number } | null;
    /** full: the nine boxes, rows Large → Small, columns Value → Growth. */
    cells?: Cell[][] | null;
    bySize?: number[] | null;
    byStyle?: number[] | null;
    onpick?: (size: number, style: number) => void;
  } = $props();

  const t = app.t;
  const max = $derived(cells ? Math.max(1, ...cells.flat().map(c => c.pct)) : 1);
  // Shade by share of the fullest box, so a portfolio concentrated in one box still shows its shape.
  const shade = (p: number) => p <= 0 ? 0 : 10 + Math.min(1, p / max) * 58;
</script>

{#if mini}
  <div class="mini" role="img" aria-label={mark ? `${t(SIZES[mark.size])} ${t(STYLES[mark.style])}` : t('Style unknown')}>
    {#each SIZES as _, i (i)}{#each STYLES as _, j (j)}<span class:on={mark?.size === i && mark?.style === j}></span>{/each}{/each}
  </div>
{:else if cells}
  <div class="full">
    <span></span>
    {#each STYLES as s, j (s)}<span class="colh">{t(s)}</span>{/each}
    <span class="colh tot">{t('Total')}</span>
    {#each SIZES as sz, i (sz)}
      <span class="rowh">{t(sz)}</span>
      {#each STYLES as s, j (s)}
        {@const c = cells[i][j]}
        <button class="cell" class:empty={c.pct <= 0} style:--shade="{shade(c.pct)}%" disabled={!onpick || c.pct <= 0}
          use:tip={c.tip || `${t(sz)} ${t(s)}: ${pct(c.pct, 1)}`} onclick={() => onpick?.(i, j)}
          aria-label="{t(sz)} {t(s)}, {pct(c.pct, 1)}">
          <span class="cp">{c.pct > 0 ? pct(c.pct, c.pct < 10 ? 1 : 0) : '—'}</span>
          {#if c.count}<span class="cn">{c.count} {c.count === 1 ? t('stock') : t('stocks')}</span>{/if}
        </button>
      {/each}
      <span class="tot">{bySize ? pct(bySize[i], 0) : ''}</span>
    {/each}
    <span class="rowh tot">{t('Total')}</span>
    {#each STYLES as s, j (s)}<span class="tot">{byStyle ? pct(byStyle[j], 0) : ''}</span>{/each}
    <span></span>
  </div>
{/if}

<style>
  .mini { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; width: 46px; height: 46px; flex: none; }
  .mini span { border-radius: 2px; background: var(--wash); outline: 1px solid var(--line-soft); outline-offset: -1px; }
  .mini span.on { background: var(--ink); outline-color: var(--ink); }

  .full { display: grid; grid-template-columns: 52px repeat(3, minmax(0, 1fr)) 48px; gap: 6px; align-items: center; }
  .colh, .rowh { font-size: 12px; color: var(--muted); }
  .colh { text-align: center; }
  .tot { font-size: 12px; color: var(--ink-2); text-align: center; font-weight: 600; font-variant-numeric: tabular-nums; }
  .colh.tot, .rowh.tot { color: var(--muted); font-weight: 400; }
  .cell { aspect-ratio: 1.35; min-height: 58px; border-radius: var(--radius-sm); display: grid; place-content: center; gap: 2px; text-align: center;
    background: color-mix(in oklab, var(--accent) var(--shade), var(--card)); border: 1px solid color-mix(in oklab, var(--accent) calc(var(--shade) * 0.6), var(--line-soft));
    transition: transform 0.15s var(--ease), box-shadow 0.15s var(--ease); }
  .cell:not(:disabled) { cursor: pointer; }
  .cell:not(:disabled):hover { transform: translateY(-1px); box-shadow: 0 0 0 2px color-mix(in oklab, var(--accent) 45%, transparent); }
  .cell.empty { background: var(--sunk); border-style: dashed; }
  .cp { font: 700 17px/1 var(--font-display); letter-spacing: -0.02em; font-variant-numeric: lining-nums tabular-nums; color: var(--ink); }
  .empty .cp { color: var(--muted); font-weight: 500; }
  .cn { font-size: 11px; color: var(--ink-2); }
  @media (max-width: 700px) { .full { grid-template-columns: 40px repeat(3, minmax(0, 1fr)) 38px; gap: 4px; } .cell { min-height: 50px; } .cp { font-size: 15px; } }
</style>
