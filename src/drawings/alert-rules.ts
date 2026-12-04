import type { Timeframe } from '../data/instruments';
import type { MoexCandle } from '../data/moex';
import type { Drawing } from './model';

export interface DrawingAlert {
  enabled: boolean;
  activation: string;
  since: number;
  afterMinute?: number | null;
  frame?: Timeframe;
}

export interface AlertEvent {
  price: number;
  time: number;
}

const minute = 60;
export function alertCursor(alert: DrawingAlert, latest: number, saved?: number): number {
  if (saved !== undefined) return saved;
  if (alert.afterMinute !== undefined) return alert.afterMinute ?? latest;
  // Старые оповещения хранят время устройства и могут опережать биржевой снимок.
  return Math.min(alert.since - minute, latest);
}

type TimeScale = (time: number) => number;

export function isLevel(line: Drawing): boolean {
  return line.type === 'horizontal-line' || line.type === 'horizontal-ray';
}

export function supportsAlert(line: Pick<Drawing, 'type'>): boolean {
  return ['horizontal-line', 'horizontal-ray', 'vertical-line', 'trend-line', 'extended-line',
    'ray', 'trend-angle', 'info-line', 'channel'].includes(line.type);
}

export function alertBounds(line: Drawing): [number, number] {
  const [a, b] = line.points;
  if (line.type === 'channel') {
    const times = line.points.map(point => point.time);
    return [Math.min(...times), Math.max(...times)];
  }
  if (line.type === 'horizontal-ray') return [a.time, Infinity];
  if (line.type === 'vertical-line') return [a.time, a.time];
  if (line.type === 'horizontal-line' || line.type === 'extended-line') return [-Infinity, Infinity];
  if (line.type === 'trend-line' && b.time !== a.time) {
    const first = line.extendStart ? (b.time > a.time ? -Infinity : Infinity) : a.time;
    const last = line.extendEnd ? (b.time > a.time ? Infinity : -Infinity) : b.time;
    return [Math.min(first, last), Math.max(first, last)];
  }
  if (line.type === 'ray' && b.time !== a.time) return b.time > a.time ? [a.time, Infinity] : [-Infinity, a.time];
  return [Math.min(a.time, b.time), Math.max(a.time, b.time)];
}

export function alertPrice(line: Drawing, time: number, scale: TimeScale = value => value): number | undefined {
  const [a, b] = line.points;
  const [start, end] = alertBounds(line);
  if (time < start || time > end) return;
  if (isLevel(line)) return a.price;
  if (!b || a.time === b.time) return;
  return a.price + (scale(time) - scale(a.time)) * (b.price - a.price) / (scale(b.time) - scale(a.time));
}

export function checkAlert(
  line: Drawing, candle: MoexCandle, previous?: MoexCandle, scale?: TimeScale,
): AlertEvent | undefined {
  if (line.type === 'channel') {
    const axis = scale ?? (time => time);
    const [a, b, c] = line.points;
    const slope = (b.price - a.price) / (axis(b.time) - axis(a.time));
    if (!Number.isFinite(slope)) return;
    const [start, end] = alertBounds(line);
    for (const origin of [a, c]) {
      const points = [start, end].map(time => ({ time, price: origin.price + slope * (axis(time) - axis(origin.time)) }));
      const hit = checkAlert({ ...line, type: 'trend-line', points }, candle, previous, axis);
      if (hit) return hit;
    }
    return;
  }
  const [a, b] = line.points;
  const { time } = candle;
  const min = Math.min(candle.low, candle.open, candle.close);
  const max = Math.max(candle.high, candle.open, candle.close);
  if (line.type === 'vertical-line' || a.time === b?.time) {
    if (a.time < time || a.time >= time + minute) return;
    if (line.type === 'vertical-line' || line.type === 'extended-line') return { time, price: candle.close };
    if (line.type === 'ray') {
      if (b.price > a.price && max >= a.price) return { time, price: Math.max(min, a.price) };
      if (b.price < a.price && min <= a.price) return { time, price: Math.min(max, a.price) };
      return;
    }
    const first = line.extendStart ? (b.price > a.price ? -Infinity : Infinity) : a.price;
    const last = line.extendEnd ? (b.price > a.price ? Infinity : -Infinity) : b.price;
    const lower = Math.max(min, Math.min(first, last));
    if (lower <= Math.min(max, Math.max(first, last))) return { time, price: lower };
    return;
  }

  const [start, end] = alertBounds(line);
  if (start >= time + minute || end < time) return;
  const from = alertPrice(line, Math.max(time, start), scale);
  const to = alertPrice(line, Math.min(time + minute, end), scale);
  if (from === undefined || to === undefined) return;
  const lower = Math.max(min, Math.min(from, to));
  if (lower <= Math.min(max, Math.max(from, to))) return { time, price: lower };

  const previousLevel = previous && alertPrice(line, previous.time, scale);
  if (previous && previousLevel !== undefined
    && ((previous.close < previousLevel && min > Math.max(from, to))
      || (previous.close > previousLevel && max < Math.min(from, to)))) return { time, price: from };
}
