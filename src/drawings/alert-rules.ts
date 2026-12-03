import type { MoexCandle } from '../data/moex';
import type { Drawing } from './model';

export interface DrawingAlert {
  enabled: boolean;
  activation: string;
  since: number;
}

export interface AlertEvent {
  price: number;
  time: number;
}

export function supportsAlert(line: Drawing): boolean {
  return line.type === 'horizontal-line'
    || (line.type === 'trend-line' && line.points.length === 2 && line.points[0].time !== line.points[1].time);
}

export function alertPrice(line: Drawing, time: number): number | undefined {
  const [a, b] = line.points;
  if (line.type === 'horizontal-line') return a.price;
  if (line.type !== 'trend-line' || !b || a.time === b.time || time < Math.min(a.time, b.time)) return;
  return a.price + (time - a.time) * (b.price - a.price) / (b.time - a.time);
}

export function checkAlert(line: Drawing, candle: MoexCandle, previous?: MoexCandle): AlertEvent | undefined {
  const price = alertPrice(line, candle.time);
  if (price === undefined) return;
  const previousLevel = previous && alertPrice(line, previous.time);
  const min = Math.min(candle.low, candle.open, candle.close);
  const max = Math.max(candle.high, candle.open, candle.close);
  const touched = min <= price && max >= price;
  const crossed = previous && previousLevel !== undefined
    && ((previous.close < previousLevel && min > price) || (previous.close > previousLevel && max < price));
  if (touched || crossed) return { time: candle.time, price };
}
