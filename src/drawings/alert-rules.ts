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

export function supportsAlert(line: Drawing): boolean {
  return line.type === 'horizontal-line' || (line.type === 'trend-line' && line.points.length === 2);
}

export function alertPrice(line: Drawing, time: number, scale: TimeScale = value => value): number | undefined {
  const [a, b] = line.points;
  if (line.type === 'horizontal-line') return a.price;
  if (line.type !== 'trend-line' || !b || a.time === b.time || time < Math.min(a.time, b.time)
    || time > Math.max(a.time, b.time)) return;
  const start = scale(a.time);
  return a.price + (scale(time) - start) * (b.price - a.price) / (scale(b.time) - start);
}

export function checkAlert(
  line: Drawing, candle: MoexCandle, previous?: MoexCandle, scale?: TimeScale,
): AlertEvent | undefined {
  const [a, b] = line.points;
  const { time } = candle;
  const min = Math.min(candle.low, candle.open, candle.close);
  const max = Math.max(candle.high, candle.open, candle.close);
  if (line.type === 'trend-line' && a.time === b?.time) {
    if (a.time < time || a.time >= time + minute) return;
    const lower = Math.max(min, Math.min(a.price, b.price));
    if (lower <= Math.min(max, Math.max(a.price, b.price))) return { time, price: lower };
    return;
  }

  const start = line.type === 'trend-line' ? Math.min(a.time, b.time) : time;
  const end = line.type === 'trend-line' ? Math.max(a.time, b.time) : time + minute;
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
