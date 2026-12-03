import type { Pixel } from './geometry';
import type { Drawing } from './model';
import type { Transform } from './shapes';

interface Label {
  point: Pixel;
  text: string;
  position?: 'above' | 'below';
}

export interface Overlay {
  strokes: Pixel[][];
  fills: { corners: Pixel[]; color: string; opacity?: number }[];
  labels: Label[];
}

const number = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 8 });
const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const signed = (value: number, format = number) => (value > 0 ? '+' : '') + format.format(value);

function change(from: number, to: number): string {
  if (!from) return '—';
  return signed((to - from) / Math.abs(from) * 100, percent) + ' %';
}

export function measurement(drawing: Drawing, pixels: Pixel[], transform: Transform): Overlay {
  const overlay: Overlay = { strokes: [], fills: [], labels: [] };
  const [a, b, c] = pixels;
  const [first, second, third] = drawing.points;
  const left = Math.min(...pixels.map(p => p.x));
  const right = Math.max(left + 1, ...pixels.map(p => p.x));
  const labelX = Math.max(left, 0);
  function level(y: number, text: string, end = right): void {
    overlay.strokes.push([{ x: left, y }, { x: end, y }]);
    if (end >= 0 && left < transform.size.width) overlay.labels.push({ point: { x: labelX, y }, text });
  }
  switch (drawing.type) {
    case 'fib-extension':
    case 'fib-retracement': {
      const extension = drawing.type === 'fib-extension';
      const ratios = extension ? [0, 0.618, 1, 1.272, 1.618, 2, 2.618]
        : [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
      overlay.strokes.push(pixels);
      for (const ratio of ratios) {
        const price = extension ? third.price + ratio * (second.price - first.price)
          : second.price + ratio * (first.price - second.price);
        const at = transform.point({ time: first.time, price });
        if (at) level(at.y, number.format(ratio) + ' · ' + transform.formatPriceLabel(price), Math.max(right, left + 68));
      }
      break;
    }
    case 'channel': {
      const slope = (b.y - a.y) / (b.x - a.x);
      const at = (origin: Pixel, x: number) => ({ x, y: origin.y + (x - origin.x) * slope });
      const lower = [at(a, left), at(a, right)];
      const upper = [at(c, left), at(c, right)];
      overlay.strokes.push(lower, upper);
      overlay.fills.push({ corners: [lower[0], lower[1], upper[1], upper[0]], color: drawing.style.color });
      break;
    }
    case 'ruler': {
      overlay.strokes.push([a, b]);
      const { count, estimated } = transform.candleSpan(first.time, second.time);
      if (right >= 0 && left < transform.size.width) overlay.labels.push({
        point: { x: labelX, y: (a.y + b.y) / 2 },
        text: 'Δ ' + transform.formatPriceLabel(second.price - first.price, true) + ' · ' + change(first.price, second.price)
          + ' · Свечей ' + (estimated ? '≈' : '') + count,
      });
      break;
    }
    case 'long-position':
    case 'short-position': {
      const end = Math.max(right, left + 50);
      const zone = (y: number) => [{ x: left, y }, { x: end, y }, { x: end, y: a.y }, { x: left, y: a.y }];
      overlay.fills.push({ corners: zone(b.y), color: '#35caa5' }, { corners: zone(c.y), color: '#f06a80' });
      const ratio = Math.abs((second.price - first.price) / (third.price - first.price));
      level(a.y, 'Вход ' + number.format(first.price) + ' · П/Р ' + percent.format(ratio), end);
      level(b.y, 'Цель ' + number.format(second.price) + ' · ' + change(first.price, second.price), end);
      level(c.y, 'Стоп ' + number.format(third.price) + ' · ' + change(first.price, third.price), end);
      break;
    }
  }
  return overlay;
}

export function paintOverlay(context: CanvasRenderingContext2D, overlay: Overlay, size: Transform['size'], transparentLabels = false): void {
  function trace(points: Pixel[]): void {
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) context.lineTo(points[i].x, points[i].y);
  }
  context.save();
  for (const { corners, color, opacity } of overlay.fills) {
    trace(corners);
    context.fillStyle = color;
    context.globalAlpha = opacity ?? 0.2;
    context.fill();
  }
  context.globalAlpha = 1;
  for (const stroke of overlay.strokes) {
    trace(stroke);
    context.stroke();
  }
  context.font = '11px system-ui, sans-serif';
  context.textBaseline = 'middle';
  function label(text: string, x: number, y: number, center = false): void {
    const width = Math.min(size.width, context.measureText(text).width + 8);
    const left = Math.max(0, Math.min(size.width - width, center ? x - width / 2 : x + 2));
    if (!transparentLabels) {
      context.fillStyle = '#151e2b';
      context.fillRect(left, y - 7, width, 14);
    }
    context.fillStyle = '#edf2fa';
    context.fillText(text, left + 4, y, Math.max(1, width - 8));
  }
  for (const { point, text, position } of overlay.labels) {
    if (!position || point.x < 0 || point.x > size.width || point.y < 0 || point.y > size.height) continue;
    let y = point.y + (position === 'above' ? -19 : 19);
    if (y < 8 || y > size.height - 8) y = 2 * point.y - y;
    label(text, point.x, Math.max(8, Math.min(size.height - 8, y)), true);
  }
  const labels = overlay.labels.filter(({ point, position }) => !position && point.y >= 0 && point.y <= size.height)
    .sort((a, b) => a.point.y - b.point.y);
  let previousY = -8;
  for (let i = 0; i < labels.length; i++) {
    const { text, point } = labels[i];
    const remaining = (labels.length - i - 1) * 15;
    const y = Math.max(previousY + 15, Math.min(size.height - 8 - remaining, point.y - 8));
    if (y > size.height - 7) break;
    previousY = y;
    label(text, point.x, y);
  }
  context.restore();
}
