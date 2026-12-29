<script lang="ts">
  // The whole portfolio a trade belongs to, largest holding first, with the stock being traded
  // picked out. While a trade or a plan is typed its bar, its rank and the cash follow along.
  // Folds away with a click; the headline keeps the stock's own before and after either way.
  import { flip } from 'svelte/animate';
  import { allocationAfter } from '../../core/portalloc.ts';
  import { pct } from '../../core/format.ts';
  import type { Model } from '../../core/types.ts';
  import { app } from '../../state/app.svelte.ts';

  let { model, symbol, portfolio, then }: {
    model: Model; symbol: string; portfolio: string;
    /** What the stock would be worth once the trade or plan has run; null while nothing is typed. */
    then: number | null;
  } = $props();

  const t = app.t;
  const money = $derived(app.money);
  const TOP = 8;
  const KEY = 'portapp.next.tradeAlloc';
  let open = $state((() => { try { return localStorage.getItem(KEY) !== 'closed'; } catch { return true; } })());
  $effect(() => { try { localStorage.setItem(KEY, open ? 'open' : 'closed'); } catch { /* storage blocked */ } });
  let all = $state(false);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const a = $derived(allocationAfter(model.positions, model.cash, symbol, then));
  const scale = $derived(Math.max(1e-9, ...a.rows.map(r => Math.max(r.now, r.after))));
  const mine = $derived(a.rows.find(r => r.symbol === symbol));
  // The largest few, and always the stock being traded, wherever it ranks.
  const shown = $derived(all ? a.rows : a.rows.filter((r, i) => i < TOP || r.symbol === symbol));
  const rest = $derived(a.rows.filter(r => !shown.includes(r)));
  const moved = (now: number, after: number) => Math.abs(after - now) >= 0.05;
</script>

{#snippet change(now: number, after: number)}
  {#if moved(now, after)}<span class="muted">{pct(now, 1)}</span>{' '}<span aria-hidden="true" class="muted">→</span>{' '}<strong>{pct(after, 1)}</strong>{:else}{pct(after, 1)}{/if}
{/snippet}

{#if a.rows.length}
  <details bind:open>
    <summary>{t('Allocation')}{' '}<span class="muted small">{portfolio}</span>{#if mine}<span class="head">{symbol}{' '}{@render change(mine.now, mine.after)}</span>{/if}</summary>
    <ul>
      {#each shown as r (r.symbol)}
        <li class:mine={r.symbol === symbol} animate:flip={{ duration: calm ? 0 : 220 }}>
          <span class="s">{r.symbol}</span>
          <span class="bar">
            <span class="keep" style:width="{Math.min(r.now, r.after) / scale * 100}%"></span>
            {#if r.symbol === symbol && r.after !== r.now}<span class={r.after > r.now ? 'add' : 'cut'} style:width="{Math.abs(r.after - r.now) / scale * 100}%"></span>{/if}
          </span>
          <span class="v">{@render change(r.now, r.after)}</span>
        </li>
      {/each}
    </ul>
    {#if rest.length || all && a.rows.length > TOP}
      <button type="button" class="more" onclick={() => all = !all}>{all ? t('Show fewer') : `${t('Show')} ${rest.length} ${t('more')}, ${pct(rest.reduce((s, r) => s + r.after, 0), 1)}`}</button>
    {/if}
    <div class="cash"><span>{model.limit ? t('Room to buy') : t('Cash')}</span><span class="muted">{money(a.cash)}</span><span class="v">{@render change(a.cashNow, a.cashAfter)}</span></div>
  </details>
{/if}

<style>
  summary { cursor: pointer; font-size: 14px; color: var(--ink-2); padding-bottom: var(--sp-2); }
  .head { float: right; color: var(--ink); font-weight: 600; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  li { display: grid; grid-template-columns: 58px minmax(0, 1fr) 104px; gap: 10px; align-items: center; min-height: 26px; padding-inline: 8px; border-radius: var(--radius-xs); font-size: 13px; }
  li.mine { background: var(--accent-soft); }
  .s { color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; }
  .mine .s { color: var(--ink); font-weight: 650; }
  .v { text-align: right; white-space: nowrap; }
  strong { font-weight: 650; }
  .bar { display: flex; height: 10px; }
  .bar span { min-width: 0; }
  .keep { background: color-mix(in oklab, var(--ink-2) 34%, var(--card)); border-radius: 2px; }
  .mine .keep { background: var(--accent); }
  /* The same marks as the target bar above: lighter is what is added, hatched is what is let go. */
  .add { background: color-mix(in oklab, var(--accent) 45%, var(--card)); border-radius: 0 2px 2px 0; }
  .cut { background: repeating-linear-gradient(135deg, color-mix(in oklab, var(--accent) 55%, var(--card)) 0 3px, transparent 3px 6px); }
  .more { margin: 4px 8px; font-size: 12px; color: var(--accent-ink); }
  .cash { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 10px; margin-top: 4px; padding: 8px 8px 0; border-top: 1px solid var(--line-soft); font-size: 13px; }
</style>
