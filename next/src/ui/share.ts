// Pictures to share: composed on a canvas from live figures, not screenshots of the page.
//
// Drawing straight to a canvas needs no library. A canvas can only be exported if every image on it
// was served with permission to be read, so logos come from the one source that grants it, and a
// symbol it does not have gets a lettered disc instead.
import { colorFor } from '../core/format.ts';
/** The day as raw figures. The card words and formats them itself, in Thai, whatever the app is set to. */
export interface DayCard {
  name: string;
  /** The market day, yyyy-MM-dd. */
  day: string;
  dayChange: number; dayPct: number;
  /** Baht per dollar. */
  fx: number;
  /** The S&P 500's move today, percent, if known. */
  spxPct: number | null;
  bars: { r: number; today?: boolean }[];
  up: { symbol: string; pct: number; dollars: number }[];
  down: { symbol: string; pct: number; dollars: number }[];
  value: number;
  /** Unrealized gain over the cost of what is held, percent: the figure beside Portfolio value in the app. */
  unrealizedPct: number;
  /** Profit since the start, in baht, and what it is measured against. */
  bahtReturn: number; bahtPct: number; bahtNote: 'paid-in' | 'converted';
}
export interface SymbolCard {
  symbol: string; name: string; price: string; dayPct: number | null; dayLabel: string;
  /** Sector, style and the like, drawn as pills under the name. */
  tags: string[];
  /** Morningstar's stars, 1-5, drawn as the first pill. */
  stars: number | null;
  /** The closes to draw, oldest first, with their dates so trades can be placed on them. */
  points: { d: string; v: number }[];
  /** Average cost, drawn as a line across the chart. */
  avg: number | null;
  /** Buys and sales, each marked on the close of its day. */
  marks: { d: string; type: string }[];
  labels: { avg: string; buy: string; sell: string; chart: string; range: string; low: string; high: string };
  /** Trailing returns in percent, one cell each; null cells are left out. */
  returns: { label: string; v: number | null }[];
  /** Up to two panels side by side: the holding, and what the targets say. */
  panels: CardPanel[];
  /** The 52-week range with today's price in it, and a note for its right end (next earnings). */
  range: { lo: number; hi: number; price: number; note?: string } | null;
  foot: string;
}
export interface CardPanel {
  title: string;
  hero?: { value: string; note?: string; tone?: number };
  /** Price against fair value: 1 is fair, under is cheap. */
  gauge?: { ratio: number; band: 'under' | 'fair' | 'over'; word: string; note: string; cheap: string; dear: string };
  /** A strong row is a total: drawn larger, under a heavier rule. */
  rows: { label: string; value: string; tone?: number; strong?: boolean }[];
}

const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
/** A canvas doesn't wait for a font, and with the app in English nothing has asked for the Thai one yet. */
const fontsReady = async () => { await document.fonts.load('400 20px "Noto Thai"', 'ก').catch(() => {}); await document.fonts.ready; };
const DISPLAY = '"Bricolage Grotesque", "Noto Thai", "IBM Plex Sans Thai", system-ui, sans-serif';
const BODY = 'Geist, "Noto Thai", "IBM Plex Sans Thai", system-ui, sans-serif';

function stage(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const c = canvas.getContext('2d')!;
  const tone = { bg: css('--bg'), card: css('--card'), ink: css('--ink'), ink2: css('--ink-2'), muted: css('--muted'), gain: css('--gain'), loss: css('--loss'), line: css('--line'), accent: css('--accent'), honey: css('--honey') };
  c.fillStyle = tone.bg; c.fillRect(0, 0, w, h);
  c.textBaseline = 'alphabetic';
  const text = (s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left') => {
    c.font = font; c.fillStyle = color; c.textAlign = align; c.fillText(s, x, y);
  };
  const box = (x: number, y: number, bw: number, bh: number, r: number, color: string) => {
    c.fillStyle = color; c.beginPath(); c.roundRect(x, y, bw, bh, r); c.fill();
  };
  const done = () => new Promise<Blob>((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('Could not draw the picture')), 'image/png'));
  return { c, tone, text, box, done };
}
const logos = new Map<string, Promise<HTMLImageElement | null>>();
// The page shows the same logos in plain <img> tags, and a browser (Safari above all) may answer a
// later request for the picture from that cached copy, which a canvas is not allowed to read: the
// logo then fails and the card falls back to a letter. So the card fetches its own copy, under an
// address of its own so no cached copy can answer for it, and draws it from a local blob. If that
// fails it tries the plain way once; a failure is not remembered, so the next share tries again.
const imageFrom = (src: string, cors: boolean) => new Promise<HTMLImageElement | null>(res => {
  const img = new Image();
  if (cors) img.crossOrigin = 'anonymous';
  img.onload = () => res(img); img.onerror = () => res(null);
  img.src = src;
});
async function fetchLogo(sym: string): Promise<HTMLImageElement | null> {
  const url = `https://financialmodelingprep.com/image-stock/${encodeURIComponent(sym)}.png`;
  try {
    const r = await fetch(`${url}?card=1`, { mode: 'cors', cache: 'no-store' });
    if (r.ok) {
      const blob = await r.blob();
      if (blob.size) {
        const img = await imageFrom(URL.createObjectURL(blob), false);
        if (img) return img;
      }
    }
  } catch { /* fall through */ }
  return imageFrom(`${url}?card=2`, true);
}
function loadLogo(sym: string) {
  let p = logos.get(sym);
  if (!p) {
    p = fetchLogo(sym).then(img => { if (!img) logos.delete(sym); return img; });
    logos.set(sym, p);
  }
  return p;
}
/** A round logo, or the symbol's first letter on its own colour. Call after every logo needed has been awaited. */
async function drawLogo(c: CanvasRenderingContext2D, sym: string, x: number, y: number, size: number, backing: string) {
  const img = await loadLogo(sym), r = size / 2;
  c.save();
  c.beginPath(); c.arc(x + r, y + r, r, 0, Math.PI * 2); c.closePath();
  c.fillStyle = img ? backing : colorFor(sym); c.fill();
  c.clip();
  if (img) {
    const k = Math.min(size * 0.72 / img.width, size * 0.72 / img.height), w = img.width * k, h = img.height * k;
    c.drawImage(img, x + r - w / 2, y + r - h / 2, w, h);
  } else {
    c.font = `700 ${Math.round(size * 0.44)}px ${DISPLAY}`; c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(sym.slice(0, 1), x + r, y + r + 1); c.textBaseline = 'alphabetic';
  }
  c.restore();
}

const signed = (n: number, dp = 2) => (n > 0 ? '+' : '') + n.toFixed(dp) + '%';

// The daily card is a picture for Thai readers and is always in Thai, like the card it replaces:
// the wording is fixed here and does not follow the app's language switch.
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const thaiDate = (day: string) => { const [y, m, d] = day.split('-').map(Number); return `${d} ${TH_MONTHS[m - 1]} ${y + 543}`; };
const NOTE = { 'paid-in': 'เทียบเงินบาทที่ใส่เข้าไป', converted: 'แปลงจากผลตอบแทนดอลลาร์' };
const plus = (n: number) => n >= 0 ? '+' : '−';
const usdAbs = (n: number) => '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const bahtAbs = (n: number) => '฿' + Math.round(Math.abs(n)).toLocaleString('en-US');
const pctAbs = (n: number, dp = 2) => Math.abs(n).toFixed(dp) + '%';

export async function drawDayCard(d: DayCard): Promise<Blob> {
  await fontsReady();
  const W = 1080, H = 1350, M = 72;
  const { c, tone, text, box, done } = stage(W, H);
  const hue = (n: number) => n >= 0 ? tone.gain : tone.loss;
  const width = (s: string, font: string) => { c.font = font; return c.measureText(s).width; };

  // ── Whose day, and which day ──
  // The app's own logo leads the name. It is served from beside the app, so it is safe to draw; if
  // it cannot be loaded the name simply starts at the margin.
  const mark = await new Promise<HTMLImageElement | null>(res => {
    const img = new Image();
    img.onload = () => res(img); img.onerror = () => res(null);
    img.src = './favicon-white.png';
  });
  const S = 48;
  if (mark) {
    c.save();
    c.beginPath(); c.roundRect(M, 66, S, S, 12); c.clip();
    c.drawImage(mark, M, 66, S, S);
    c.restore();
  }
  text(d.name, M + (mark ? S + 16 : 0), 104, `700 38px ${DISPLAY}`, tone.ink);
  text('ผลตอบแทนวันนี้', M, 160, `500 30px ${BODY}`, tone.muted);
  text(`ปิดตลาด ${thaiDate(d.day)}`, W - M, 160, `500 28px ${BODY}`, tone.muted, 'right');

  // ── Today: the dollars lead, the percent and the baht sit under them ──
  const day = hue(d.dayChange), money = plus(d.dayChange) + usdAbs(d.dayChange);
  // Sized to fit: seven figures of dollars must not run into the S&P figure on the right.
  let size = 132;
  while (size > 84 && width(money, `800 ${size}px ${DISPLAY}`) > W - M * 2 - (d.spxPct == null ? 0 : 250)) size -= 6;
  text(money, M - 4, 300, `800 ${size}px ${DISPLAY}`, day);
  const pctText = plus(d.dayPct) + pctAbs(d.dayPct), pctFont = `700 50px ${DISPLAY}`;
  text(pctText, M, 372, pctFont, day);
  text(plus(d.dayChange) + bahtAbs(d.dayChange * d.fx), M + width(pctText, pctFont) + 26, 372, `500 36px ${BODY}`, tone.muted);
  if (d.spxPct != null) {
    text('เทียบ S&P 500', W - M, 258, `500 28px ${BODY}`, tone.muted, 'right');
    text(plus(d.spxPct) + pctAbs(d.spxPct), W - M, 306, `650 40px ${DISPLAY}`, hue(d.spxPct), 'right');
  }

  // ── The last trading days: gains rise from the middle line, losses hang below it ──
  const n = d.bars.length, top = 500, bh = 250, mid = top + bh / 2;
  if (n) {
    const max = Math.max(1e-9, ...d.bars.map(b => Math.abs(b.r)));
    const last = d.bars[n - 1].r, best = last > 0 && last >= Math.max(...d.bars.map(b => b.r));
    text(`${n} วันทำการล่าสุด`, M, 462, `500 28px ${BODY}`, tone.muted);
    // "Strongest day" is only said when today actually rose; on an all-red run it would mean least bad.
    text(best ? `วันนี้ขึ้นแรงที่สุดในรอบ ${n} วัน` : `สูงสุด ±${max.toFixed(2)}%`, W - M, 462, `600 28px ${BODY}`, tone.ink2, 'right');
    const gap = 8, bw = (W - M * 2 - gap * (n - 1)) / n;
    c.fillStyle = tone.line; c.fillRect(M, mid - 1, W - M * 2, 2);
    d.bars.forEach((b, i) => {
      const len = Math.max(3, Math.abs(b.r) / max * (bh / 2 - 8)), x = M + i * (bw + gap);
      c.globalAlpha = b.today ? 1 : 0.55;
      c.fillStyle = hue(b.r);
      c.beginPath();
      if (b.r >= 0) c.roundRect(x, mid - len, bw, len, [6, 6, 0, 0]); else c.roundRect(x, mid, bw, len, [0, 0, 6, 6]);
      c.fill();
    });
    c.globalAlpha = 1;
    const ups = String(d.bars.filter(b => b.r > 0).length), downs = String(d.bars.filter(b => b.r < 0).length);
    const f = `500 26px ${BODY}`, fb = `650 26px ${BODY}`;
    let x = M;
    for (const [s, font, color] of [[ups, fb, tone.gain], [' วันขึ้น, ', f, tone.muted], [downs, fb, tone.loss], [' วันลง', f, tone.muted]] as const) { text(s, x, top + bh + 46, font, color); x += width(s, font); }
    text('ความสูงคือขนาดการเปลี่ยนแปลง', W - M, top + bh + 46, f, tone.muted, 'right');
  }

  // ── What moved it ──
  const col = async (x: number, title: string, rows: DayCard['up'], none: string) => {
    text(title, x, 882, `500 28px ${BODY}`, tone.muted);
    c.fillStyle = tone.line; c.fillRect(x, 900, 444, 2);
    if (!rows.length) text(none, x, 962, `500 28px ${BODY}`, tone.muted);
    for (const [i, r] of rows.entries()) {
      const y = 958 + i * 54;
      await drawLogo(c, r.symbol, x, y - 32, 40, tone.card);
      text(r.symbol, x + 54, y, `700 32px ${DISPLAY}`, tone.ink);
      text(plus(r.pct) + pctAbs(r.pct), x + 316, y, `650 30px ${BODY}`, hue(r.pct), 'right');
      text(plus(r.dollars) + usdAbs(r.dollars), x + 444, y, `500 22px ${BODY}`, tone.muted, 'right');
    }
  };
  await col(M, 'ขึ้นมากสุด', d.up, 'ไม่มีตัวที่ขึ้นวันนี้');
  await col(W / 2 + 24, 'ลงมากสุด', d.down, 'ไม่มีตัวที่ลงวันนี้');

  // ── The account, in baht: what it is worth, and what it has made since the start ──
  box(M, 1110, W - M * 2, 180, 32, tone.card);
  const L = M + 40, R = W - M - 40;
  text('มูลค่าพอร์ต', L, 1160, `500 26px ${BODY}`, tone.muted);
  const worth = bahtAbs(d.value * d.fx), worthFont = `750 54px ${DISPLAY}`;
  text(worth, L, 1222, worthFont, tone.ink);
  text(plus(d.unrealizedPct) + pctAbs(d.unrealizedPct), L + width(worth, worthFont) + 18, 1222, `650 30px ${DISPLAY}`, hue(d.unrealizedPct));
  text(usdAbs(d.value), L, 1262, `500 24px ${BODY}`, tone.muted);
  text('กำไรรวมตั้งแต่เริ่ม', R, 1160, `500 26px ${BODY}`, tone.muted, 'right');
  const rp = plus(d.bahtPct) + pctAbs(d.bahtPct), rpFont = `600 32px ${DISPLAY}`;
  text(rp, R, 1222, rpFont, hue(d.bahtReturn), 'right');
  text(plus(d.bahtReturn) + bahtAbs(d.bahtReturn), R - width(rp, rpFont) - 16, 1222, `750 46px ${DISPLAY}`, hue(d.bahtReturn), 'right');
  text(NOTE[d.bahtNote], R, 1262, `500 22px ${BODY}`, tone.muted, 'right');
  return done();
}

export async function drawSymbolCard(d: SymbolCard): Promise<Blob> {
  await fontsReady();
  const W = 1080, M = 64, cw = W - M * 2;
  const rets = d.returns.filter(r => r.v != null) as { label: string; v: number }[];
  const panels = d.panels.slice(0, 2);
  // The card is as tall as what it has to say: a watchlist name with no targets is a shorter picture.
  // Panels side by side share one height: the taller one's, so every row shows.
  const panelH = (pn: CardPanel) => 46 + (pn.hero ? 132 : 0) + (pn.gauge ? 152 : 0) + pn.rows.reduce((h, r) => h + (r.strong ? 50 : 40), 0) + 34;
  const HEAD = 318, CHART = 420, RETS = rets.length ? 124 : 0, PANEL = panels.length ? Math.max(...panels.map(panelH)) + 28 : 0, RANGE = d.range ? 128 : 0, FOOT = 86;
  const H = HEAD + CHART + RETS + PANEL + RANGE + FOOT;
  const { c, tone, text, box, done } = stage(W, H);
  // Nothing gained or lost is no colour at all, not green.
  const hue = (n: number | null | undefined) => n == null || Math.abs(n) < 0.005 ? tone.ink : n > 0 ? tone.gain : tone.loss;
  const width = (str: string, font: string) => { c.font = font; return c.measureText(str).width; };
  const fit = (str: string, font: string, max: number) => {
    if (width(str, font) <= max) return str;
    while (str.length > 1 && width(str + '…', font) > max) str = str.slice(0, -1);
    return str + '…';
  };

  // ── Who: logo, symbol and name on the left; price and the day on the right ──
  await drawLogo(c, d.symbol, M, 58, 108, tone.card);
  const priceFont = `750 72px ${DISPLAY}`, priceW = width(d.price, priceFont);
  let symSize = 96;
  while (symSize > 56 && width(d.symbol, `800 ${symSize}px ${DISPLAY}`) > cw - 132 - priceW - 40) symSize -= 4;
  text(d.symbol, M + 132, 146, `800 ${symSize}px ${DISPLAY}`, tone.ink);
  text(d.price, W - M, 128, priceFont, tone.ink, 'right');
  if (d.dayPct != null) text(`${signed(d.dayPct)} ${d.dayLabel}`, W - M, 182, `600 32px ${BODY}`, hue(d.dayPct), 'right');
  text(fit(d.name, `500 30px ${BODY}`, cw - 260), M, 218, `500 30px ${BODY}`, tone.muted);

  // Pills: the stars first, then the tags, as many as fit on one line.
  let px = M;
  const pill = (label: string, color: string, font = `600 24px ${BODY}`) => {
    const w = width(label, font) + 36;
    if (px + w > W - M) return;
    box(px, 244, w, 46, 23, tone.card);
    text(label, px + 18, 275, font, color);
    px += w + 12;
  };
  if (d.stars) pill('★'.repeat(d.stars) + '☆'.repeat(5 - d.stars), tone.honey, `600 24px ${BODY}`);
  for (const tg of d.tags) pill(tg, tone.ink2);

  // ── The chart: a year of closes over a soft fill, the cost line, every trade, highs and lows named ──
  let y0 = HEAD;
  const ch = CHART - 32, pad = 34, top = y0;
  box(M, top, cw, ch, 32, tone.card);
  text(d.labels.chart, M + pad, top + 46, `500 24px ${BODY}`, tone.muted);
  const pts = d.points, n = pts.length;
  if (n > 1) {
    let lo = Infinity, hi = -Infinity, iLo = 0, iHi = 0;
    pts.forEach((p, i) => { if (p.v < lo) { lo = p.v; iLo = i; } if (p.v > hi) { hi = p.v; iHi = i; } });
    const showAvg = d.avg != null && d.avg > lo * 0.6 && d.avg < hi * 1.4;
    let a = lo, b = hi;
    if (showAvg) { a = Math.min(a, d.avg!); b = Math.max(b, d.avg!); }
    const span = b - a || 1, gt = top + 100, gb = top + ch - 96, gl = M + pad, gr = M + cw - pad - 120;
    const x = (i: number) => gl + i / (n - 1) * (gr - gl);
    const y = (v: number) => gt + (1 - (v - a) / span) * (gb - gt);
    const up = pts[n - 1].v >= pts[0].v, lineColor = up ? tone.gain : tone.loss;

    // The fill: the line's own colour fading to nothing at the floor.
    const grad = c.createLinearGradient(0, gt, 0, gb);
    c.save();
    c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(x(i), y(p.v)) : c.moveTo(x(i), y(p.v)));
    c.lineTo(x(n - 1), gb); c.lineTo(x(0), gb); c.closePath();
    grad.addColorStop(0, lineColor); grad.addColorStop(1, tone.card);
    c.globalAlpha = 0.16; c.fillStyle = grad; c.fill();
    c.restore();

    if (showAvg) {
      c.save(); c.strokeStyle = tone.accent; c.lineWidth = 3; c.setLineDash([12, 9]);
      c.beginPath(); c.moveTo(gl, y(d.avg!)); c.lineTo(gr, y(d.avg!)); c.stroke(); c.restore();
    }
    c.strokeStyle = lineColor; c.lineWidth = 4; c.lineJoin = 'round'; c.lineCap = 'round'; c.beginPath();
    pts.forEach((p, i) => i ? c.lineTo(x(i), y(p.v)) : c.moveTo(x(i), y(p.v)));
    c.stroke();

    // The year's high and low, named where they happened.
    const tagAt = (i: number, above: boolean, label: string) => {
      const f = `600 22px ${BODY}`, str = `${label} ${usdAbs(pts[i].v)}`, w = width(str, f);
      const tx = Math.min(Math.max(x(i) - w / 2, gl), gr - w), ty = above ? y(pts[i].v) - 16 : y(pts[i].v) + 34;
      text(str, tx, ty, f, tone.muted);
    };
    if (iHi !== n - 1) tagAt(iHi, true, d.labels.high);
    if (iLo !== n - 1) tagAt(iLo, false, d.labels.low);

    let buys = 0, sells = 0;
    for (const mk of d.marks) {
      if (mk.d < pts[0].d) continue;
      let i = n - 1;
      while (i > 0 && pts[i].d > mk.d) i--;
      const buy = mk.type === 'Buy';
      if (buy) buys++; else sells++;
      c.beginPath(); c.arc(x(i), y(pts[i].v), 11, 0, Math.PI * 2); c.fillStyle = tone.card; c.fill();
      c.beginPath(); c.arc(x(i), y(pts[i].v), 7.5, 0, Math.PI * 2); c.fillStyle = buy ? tone.accent : tone.honey; c.fill();
    }

    // Today: a dot on the end of the line and the price beside it; the cost under or over it.
    const ly = y(pts[n - 1].v);
    c.beginPath(); c.arc(gr, ly, 12, 0, Math.PI * 2); c.fillStyle = tone.card; c.fill();
    c.beginPath(); c.arc(gr, ly, 8, 0, Math.PI * 2); c.fillStyle = lineColor; c.fill();
    const nowF = `750 26px ${DISPLAY}`, nowS = usdAbs(pts[n - 1].v);
    box(gr + 18, ly - 21, width(nowS, nowF) + 20, 42, 12, lineColor);
    text(nowS, gr + 28, ly + 9, nowF, tone.card);
    if (showAvg) {
      let ay = y(d.avg!);
      if (Math.abs(ay - ly) < 44) ay = ay >= ly ? ly + 44 : ly - 44;
      text(usdAbs(d.avg!), gr + 28, ay + 9, `700 24px ${DISPLAY}`, tone.accent);
    }

    const font = `500 22px ${BODY}`, ky = top + ch - 20;
    let kx = M + pad;
    const key = (label: string, mark: () => void, w: number) => { mark(); text(label, kx + w + 10, ky, font, tone.muted); kx += w + 10 + width(label, font) + 28; };
    const dot = (color: string) => () => { c.beginPath(); c.arc(kx + 7, ky - 7, 7, 0, Math.PI * 2); c.fillStyle = color; c.fill(); };
    if (buys) key(d.labels.buy, dot(tone.accent), 14);
    if (sells) key(d.labels.sell, dot(tone.honey), 14);
    if (showAvg) key(d.labels.avg, () => { c.save(); c.strokeStyle = tone.accent; c.lineWidth = 3; c.setLineDash([8, 6]); c.beginPath(); c.moveTo(kx, ky - 7); c.lineTo(kx + 30, ky - 7); c.stroke(); c.restore(); }, 30);
    const chg = (pts[n - 1].v / pts[0].v - 1) * 100;
    text(signed(chg, 1), M + cw - pad, top + 46, `700 26px ${DISPLAY}`, hue(chg), 'right');
  }
  y0 += CHART;

  // ── Trailing returns, one tinted cell each ──
  if (rets.length) {
    const gap = 12, w = (cw - gap * (rets.length - 1)) / rets.length;
    rets.forEach((r, i) => {
      const x = M + i * (w + gap);
      box(x, y0, w, 96, 22, tone.card);
      c.save(); c.globalAlpha = Math.min(0.28, 0.06 + Math.abs(r.v) / 100 * 0.6); box(x, y0, w, 96, 22, hue(r.v)); c.restore();
      text(r.label, x + w / 2, y0 + 36, `600 22px ${BODY}`, tone.muted, 'center');
      text(signed(r.v, Math.abs(r.v) >= 100 ? 0 : 1), x + w / 2, y0 + 76, `750 30px ${DISPLAY}`, hue(r.v), 'center');
    });
    y0 += RETS;
  }

  // ── The panels: the holding on the left, the valuation on the right ──
  if (panels.length) {
    const gap = 20, pw = (cw - gap * (panels.length - 1)) / panels.length, ph = PANEL - 28;
    panels.forEach((pn, i) => {
      const x = M + i * (pw + gap), L = x + 32, R = x + pw - 32;
      box(x, y0, pw, ph, 28, tone.card);
      text(pn.title, L, y0 + 46, `600 24px ${BODY}`, tone.muted);
      let y = y0 + 46;
      if (pn.hero) {
        text(fit(pn.hero.value, `750 50px ${DISPLAY}`, R - L), L, y + 64, `750 50px ${DISPLAY}`, tone.ink);
        if (pn.hero.note) text(fit(pn.hero.note, `600 26px ${BODY}`, R - L), L, y + 102, `600 26px ${BODY}`, pn.hero.tone == null ? tone.muted : hue(pn.hero.tone));
        y += 132;
      }
      if (pn.gauge) {
        const g = pn.gauge, col = g.band === 'under' ? tone.gain : g.band === 'over' ? tone.loss : tone.honey;
        // The note sits on the panel's title line: beside the word it collides with a long one (Thai).
        text(fit(g.word, `750 44px ${DISPLAY}`, R - L), L, y + 60, `750 44px ${DISPLAY}`, col);
        text(g.note, R, y, `600 24px ${BODY}`, tone.muted, 'right');
        // Cheap to dear, half fair value to one and a half times it; the fair band in the middle.
        const by = y + 90, bl = L, br = R, at = (r: number) => bl + (Math.min(1.5, Math.max(0.5, r)) - 0.5) * (br - bl);
        c.save(); c.globalAlpha = 0.3;
        box(bl, by, at(0.9) - bl - 3, 12, 6, tone.gain);
        box(at(0.9), by, at(1.1) - at(0.9), 12, 6, tone.honey);
        box(at(1.1) + 3, by, br - at(1.1) - 3, 12, 6, tone.loss);
        c.restore();
        const mx = at(g.ratio);
        c.beginPath(); c.arc(mx, by + 6, 14, 0, Math.PI * 2); c.fillStyle = tone.card; c.fill();
        c.beginPath(); c.arc(mx, by + 6, 10, 0, Math.PI * 2); c.fillStyle = col; c.fill();
        text(g.cheap, bl, by + 44, `500 20px ${BODY}`, tone.muted);
        text(g.dear, br, by + 44, `500 20px ${BODY}`, tone.muted, 'right');
        y += 152;
      }
      let ry = y;
      pn.rows.forEach((r, k) => {
        ry += r.strong ? 50 : 40;
        if (r.strong) { c.fillStyle = tone.ink2; c.fillRect(L, ry - 34, R - L, 2); }
        else if (k) { c.fillStyle = tone.line; c.fillRect(L, ry - 28, R - L, 1); }
        const vf = r.strong ? `750 30px ${DISPLAY}` : `650 26px ${DISPLAY}`, vw = width(r.value, vf);
        const lf = r.strong ? `650 24px ${BODY}` : `500 24px ${BODY}`;
        text(fit(r.label, lf, R - L - vw - 16), L, ry, lf, r.strong ? tone.ink : tone.muted);
        text(r.value, R, ry, vf, r.tone == null ? tone.ink : hue(r.tone), 'right');
      });
    });
    y0 += PANEL;
  }

  // ── The year's range, with today in it ──
  if (d.range) {
    const r = d.range, L = M, R = W - M;
    text(d.labels.range, L, y0 + 24, `600 24px ${BODY}`, tone.muted);
    if (r.note) text(r.note, R, y0 + 24, `600 24px ${BODY}`, tone.ink2, 'right');
    const by = y0 + 50, f = Math.min(1, Math.max(0, (r.price - r.lo) / (r.hi - r.lo || 1)));
    box(L, by, R - L, 14, 7, tone.line);
    c.save(); c.globalAlpha = 0.55; box(L, by, Math.max(14, (R - L) * f), 14, 7, tone.accent); c.restore();
    const mx = L + (R - L) * f;
    c.beginPath(); c.arc(mx, by + 7, 15, 0, Math.PI * 2); c.fillStyle = tone.bg; c.fill();
    c.beginPath(); c.arc(mx, by + 7, 11, 0, Math.PI * 2); c.fillStyle = tone.accent; c.fill();
    text(usdAbs(r.lo), L, by + 52, `650 24px ${DISPLAY}`, tone.ink2);
    text(usdAbs(r.hi), R, by + 52, `650 24px ${DISPLAY}`, tone.ink2, 'right');
    const pctOf = `${Math.round(f * 100)}%`;
    text(pctOf, Math.min(Math.max(mx, L + 140), R - 140), by + 52, `700 24px ${DISPLAY}`, tone.accent, 'center');
    y0 += RANGE;
  }

  // ── Foot ──
  c.fillStyle = tone.line; c.fillRect(M, H - FOOT + 14, cw, 2);
  text(d.foot, M, H - 30, `500 22px ${BODY}`, tone.muted);
  return done();
}

/** Hand a picture to the system share sheet. False when this device has none for files. */
export async function sharePicture(blob: Blob, filename: string): Promise<boolean> {
  const file = new File([blob], filename, { type: 'image/png' });
  if (!navigator.canShare?.({ files: [file] })) return false;
  try { await navigator.share({ files: [file] }); } catch { /* dismissed: not an error */ }
  return true;
}
export const canSharePictures = () => {
  try { return !!navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] }); } catch { return false; }
};

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** A table as a CSV file a spreadsheet opens cleanly: quoted where needed, with a byte-order mark. */
export function downloadCsv(filename: string, rows: readonly (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  download(new Blob(['﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), filename);
}

// ── A table as a picture (the Positions list) ────────────────────────────────────────────────────
export interface TableCell { main: string; sub?: string; tone?: string; subTone?: string }
export interface TablePicture {
  title: string; subtitle: string;
  columns: { label: string; left?: boolean }[];
  rows: { symbol: string; name: string; cells: TableCell[] }[];
  foot?: { label: string; cells: string[] };
}

/** Sized to its content: wide enough for every column, tall enough for every row, capped for phone browsers. */
export async function drawTable(d: TablePicture): Promise<Blob> {
  await fontsReady();
  const M = 56, ROW = 78, SYM = 300, COL = 190, HEAD = 190;
  const W = Math.max(900, M * 2 + SYM + d.columns.length * COL);
  const rows = d.rows.slice(0, 60);
  const H = HEAD + rows.length * ROW + (d.foot ? ROW : 0) + M;
  const { c, tone, text, box, done } = stage(W, H);
  const ink = (t?: string) => t === 'gain' ? tone.gain : t === 'loss' ? tone.loss : t === 'muted' ? tone.muted : t === 'ink2' ? tone.ink2 : tone.ink;

  text(d.title, M, 84, `750 52px ${DISPLAY}`, tone.ink);
  text(d.subtitle, W - M, 84, `500 28px ${BODY}`, tone.muted, 'right');
  box(M - 20, 116, W - (M - 20) * 2, H - 116 - M + 20, 28, tone.card);
  const colX = (i: number, left?: boolean) => M + SYM + i * COL + (left ? 0 : COL - 16);
  d.columns.forEach((col, i) => text(col.label, colX(i, col.left), HEAD - 22, `500 22px ${BODY}`, tone.muted, col.left ? 'left' : 'right'));

  await Promise.all(rows.map(r => loadLogo(r.symbol)));
  for (const [n, r] of rows.entries()) {
    const y = HEAD + n * ROW;
    c.fillStyle = tone.line; c.globalAlpha = 0.5; c.fillRect(M, y, W - M * 2, 1); c.globalAlpha = 1;
    await drawLogo(c, r.symbol, M, y + 17, 44, tone.bg);
    text(r.symbol, M + 60, y + 36, `700 28px ${DISPLAY}`, tone.ink);
    text(r.name.length > 20 ? r.name.slice(0, 19) + '…' : r.name, M + 60, y + 62, `400 19px ${BODY}`, tone.muted);
    r.cells.forEach((cell, i) => {
      const left = d.columns[i].left, x = colX(i, left), align = left ? 'left' : 'right';
      text(cell.main, x, y + (cell.sub ? 36 : 47), `600 25px ${BODY}`, ink(cell.tone), align);
      if (cell.sub) text(cell.sub, x, y + 62, `400 19px ${BODY}`, cell.subTone ? ink(cell.subTone) : tone.muted, align);
    });
  }
  if (d.foot) {
    const y = HEAD + rows.length * ROW;
    c.fillStyle = tone.line; c.fillRect(M, y, W - M * 2, 2);
    text(d.foot.label, M, y + 48, `600 25px ${BODY}`, tone.ink2);
    d.foot.cells.forEach((v, i) => text(v, colX(i, d.columns[i].left), y + 48, `700 25px ${BODY}`, tone.ink, d.columns[i].left ? 'left' : 'right'));
  }
  return done();
}
