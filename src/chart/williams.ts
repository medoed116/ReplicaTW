import type { UTCTimestamp } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';

type Point = { time: UTCTimestamp; value: number };

function average(data: Point[], period: number): Point[] {
  let sum = 0;
  return data.flatMap((item, index) => {
    sum += item.value;
    if (index >= period) sum -= data[index - period].value;
    return index >= period - 1 ? [{ time: item.time, value: sum / period }] : [];
  });
}

export function williamsOscillators(candles: readonly MoexCandle[]) {
  const median = candles.map(candle => ({ time: candle.time as UTCTimestamp, value: (candle.high + candle.low) / 2 }));
  const short = average(median, 5);
  const long = average(median, 34);
  const shortByTime = new Map(short.map(item => [item.time, item.value]));
  const ao = long.map(item => ({ time: item.time, value: shortByTime.get(item.time)! - item.value }));
  const signal = average(ao, 5);
  const aoByTime = new Map(ao.map(item => [item.time, item.value]));
  return { ao, ac: signal.map(item => ({ time: item.time, value: aoByTime.get(item.time)! - item.value })) };
}

export function alligator(candles: readonly MoexCandle[], period: number, shift: number): Point[] {
  if (candles.length < period) return [];
  let value = candles.slice(0, period).reduce((sum, candle) => sum + (candle.high + candle.low) / 2, 0) / period;
  const result: Point[] = [];
  for (let i = period - 1; i < candles.length; i++) {
    if (i >= period) value = (value * (period - 1) + (candles[i].high + candles[i].low) / 2) / period;
    if (candles[i + shift]) result.push({ time: candles[i + shift].time as UTCTimestamp, value });
  }
  return result;
}

export function fractals(candles: readonly MoexCandle[]) {
  return candles.flatMap((candle, index) => {
    if (index < 2 || index + 2 >= candles.length) return [];
    const neighbors = [candles[index - 2], candles[index - 1], candles[index + 1], candles[index + 2]];
    const markers = [];
    if (neighbors.every(other => candle.high > other.high)) markers.push({
      time: candle.time as UTCTimestamp, position: 'aboveBar' as const, color: '#ef7083', shape: 'arrowDown' as const,
    });
    if (neighbors.every(other => candle.low < other.low)) markers.push({
      time: candle.time as UTCTimestamp, position: 'belowBar' as const, color: '#36c8a5', shape: 'arrowUp' as const,
    });
    return markers;
  });
}
