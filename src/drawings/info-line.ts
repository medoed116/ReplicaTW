import type { Pixel } from './geometry';
import type { DrawingPoint } from './model';
import type { Overlay } from './measurements';
import type { Transform } from './shapes';

const signed = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });

function elapsed(seconds: number): string {
  const parts: string[] = [];
  for (const [unit, width] of [['д', 86400], ['ч', 3600], ['мин', 60], ['с', 1]] as const) {
    const count = Math.floor(seconds / width);
    if (count) parts.push(`${count} ${unit}`);
    seconds %= width;
  }
  return parts.join(' ') || '0 с';
}

export function infoLine(points: readonly DrawingPoint[], pixels: Pixel[], transform: Transform): Overlay {
  const [start, end] = points;
  const [a, b] = pixels;
  const { count, estimated } = transform.candleSpan(start.time, end.time);
  const { tickSize, formatPriceLabel } = transform;
  const round = (price: number) => tickSize ? Math.sign(price) * Math.round(Math.abs(price) / tickSize) * tickSize : price;
  const from = round(start.price), to = round(end.price);
  const delta = to - from;
  const percent = from === 0 ? '—' : signed.format(delta / Math.abs(from) * 100) + ' %';
  const ticks = tickSize ? ` · ${signed.format(Math.round(delta / tickSize))} тиков` : '';
  const angle = Math.atan2((a.y - b.y) * (b.x < a.x ? -1 : 1), Math.abs(b.x - a.x)) * 180 / Math.PI;
  const point = { x: (a.x + b.x) / 2, y: Math.max(16, Math.min(transform.size.height - 24, (a.y + b.y) / 2)) };
  const outside = Math.max(a.x, b.x) < 0 || Math.min(a.x, b.x) > transform.size.width
    || Math.max(a.y, b.y) < 0 || Math.min(a.y, b.y) > transform.size.height;
  const labels = outside ? [] : [
    { point, text: `Δ ${formatPriceLabel(delta, true)} · ${percent}${ticks}` },
    { point: { x: point.x, y: point.y + 15 },
      text: `${estimated ? '≈' : ''}${count} свеч. · ${elapsed(Math.abs(end.time - start.time))} · ${signed.format(angle)}°` },
  ];
  return { strokes: [[a, b]], fills: [], labels };
}
