import type { MoexCandle } from '../data/moex';
import type { Drawing } from './model';
import type { Pixel } from './geometry';
import type { Overlay } from './measurements';
import type { Transform } from './shapes';

const rowLimit = 24;
const valueAreaFraction = 0.7;
const volumeFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });

export function calculateVolumeProfile(bars: readonly MoexCandle[], tickSize?: number) {
  if (!bars.length) return undefined;
  let low = Infinity;
  let high = -Infinity;
  let volume = 0;
  for (const bar of bars) {
    low = Math.min(low, bar.low);
    high = Math.max(high, bar.high);
    volume += bar.volume;
  }
  if (volume <= 0) return undefined;
  if (low === high) {
    const margin = (tickSize ?? Math.max(Math.abs(low) * 0.0001, 0.0001)) / 2;
    low -= margin;
    high += margin;
  }
  const rowCount = tickSize ? Math.max(1, Math.min(rowLimit, Math.round((high - low) / tickSize))) : rowLimit;
  const step = (high - low) / rowCount;
  const edge = (index: number) => low + index * step;
  const row = (price: number) => Math.max(0, Math.min(rowCount - 1, Math.floor((price - low) / step)));
  const bins = Array<number>(rowCount).fill(0);
  for (const bar of bars) {
    const first = row(bar.low), last = row(bar.high);
    const span = bar.high - bar.low;
    let remaining = bar.volume;
    for (let i = first; i < last; i++) {
      const overlap = Math.max(0, Math.min(edge(i + 1), bar.high) - Math.max(edge(i), bar.low));
      const portion = Math.min(remaining, bar.volume * overlap / span);
      bins[i] += portion;
      remaining -= portion;
    }
    // Последний ряд получает остаток, включая свечи с одной ценой.
    bins[last] += remaining;
  }
  const peak = Math.max(...bins);
  const poc = bins.indexOf(peak);
  let bottom = poc, top = poc, accumulated = peak;
  while (accumulated < volume * valueAreaFraction && (bottom > 0 || top < rowCount - 1)) {
    if ((bins[bottom - 1] ?? -1) >= (bins[top + 1] ?? -1)) accumulated += bins[--bottom];
    else accumulated += bins[++top];
  }
  return { bins, edge, peak, poc, bottom, top, volume };
}

function sample(bars: readonly MoexCandle[], from: number, to: number) {
  function bound(time: number, inclusive: boolean): number {
    let left = 0;
    let right = bars.length;
    while (left < right) {
      const mid = Math.floor((left + right) / 2);
      if (bars[mid].time < time || (inclusive && bars[mid].time === time)) left = mid + 1;
      else right = mid;
    }
    return left;
  }
  return bars.slice(bound(from, false), bound(to, true));
}

const cache = new WeakMap<Drawing, { bars: Transform['bars']; result: ReturnType<typeof calculateVolumeProfile> }>();

export function rangeVolume(drawing: Drawing, points: Pixel[], transform: Transform): Overlay {
  const overlay: Overlay = { strokes: [], fills: [], labels: [] };
  const [a, b] = points;
  const left = Math.max(0, Math.min(a.x, b.x));
  const right = Math.max(a.x, b.x);
  if (right <= left || left >= transform.size.width) return overlay;
  const from = Math.min(drawing.points[0].time, drawing.points[1].time);
  const to = Math.max(drawing.points[0].time, drawing.points[1].time);
  const { bars, tickSize } = transform;
  let entry = cache.get(drawing);
  if (!entry || entry.bars !== bars) {
    entry = { bars, result: calculateVolumeProfile(sample(bars, from, to), tickSize) };
    cache.set(drawing, entry);
  }
  const profile = entry.result;
  if (!profile) {
    overlay.strokes.push([a, b]);
    overlay.labels.push({ point: { x: left, y: (a.y + b.y) / 2 }, text: 'Нет объёма в диапазоне' });
    return overlay;
  }
  const { bins, edge, peak, poc, bottom, top, volume } = profile;
  const width = Math.min(140, Math.abs(b.x - a.x) * 0.65);
  for (let i = 0; i < bins.length; i++) {
    if (bins[i] <= 0) continue;
    const y0 = transform.priceY(edge(i)), y1 = transform.priceY(edge(i + 1));
    if (y0 === null || y1 === null) continue;
    const start = right - width * bins[i] / peak;
    overlay.fills.push({ color: drawing.style.color, opacity: i === poc ? 0.65 : i >= bottom && i <= top ? 0.42 : 0.20,
      corners: [{ x: start, y: y0 }, { x: right, y: y0 }, { x: right, y: y1 }, { x: start, y: y1 }] });
  }
  const lowY = transform.priceY(edge(0)), highY = transform.priceY(edge(bins.length));
  if (lowY === null || highY === null) return overlay;
  for (const x of [a.x, b.x]) overlay.strokes.push([{ x, y: lowY }, { x, y: highY }]);
  for (const [label, price] of [['POC', (edge(poc) + edge(poc + 1)) / 2],
    ['VAH', edge(top + 1)], ['VAL', edge(bottom)]] as const) {
    const y = transform.priceY(price);
    if (y === null) continue;
    overlay.strokes.push([{ x: label === 'POC' ? left : right - width, y }, { x: right, y }]);
    overlay.labels.push({ point: { x: left, y }, text: `${label} ${transform.formatPriceLabel(price)}` });
  }
  const partial = from < bars[0].time || to > bars[bars.length - 1].time;
  const text = `${partial ? 'Частичный объём' : 'Объём'} ${volumeFormat.format(volume)}`;
  overlay.labels.push({ point: { x: left, y: Math.max(14, Math.min(transform.size.height - 8, highY - 10)) }, text });
  return overlay;
}
