import { candleStart } from './aggregate';
import type { Timeframe } from './instruments';

// Количество из QUANTITY выражено в лотах (контрактах для фьючерсов).
export type Level = [price: number, sell: number, buy: number, unknown: number];
export type MinuteLevel = [minute: number, ...Level];
export interface Tape {
  updatedAt: string;
  security: string;
  levels: MinuteLevel[];
}

export function groupTape(levels: MinuteLevel[], frame: Timeframe): Map<number, Level[]> {
  const bars = new Map<number, Map<number, Level>>();
  let lastMinute: number | undefined;
  let prices = new Map<number, Level>();
  for (const [minute, price, sell, buy, unknown] of levels) {
    if (minute !== lastMinute) {
      const start = candleStart(minute, frame);
      prices = bars.get(start) ?? new Map();
      bars.set(start, prices);
      lastMinute = minute;
    }
    const row = prices.get(price) ?? [price, 0, 0, 0];
    row[1] += sell;
    row[2] += buy;
    row[3] += unknown;
    prices.set(price, row);
  }
  return new Map([...bars].map(([time, prices]) => [time, [...prices.values()]]));
}

export function priceBins(levels: Level[], step: number, ticks: number): Map<number, Level> {
  const bins = new Map<number, Level>();
  for (const [price, sell, buy, unknown] of levels) {
    const index = Math.floor(Math.round(price / step) / ticks);
    const bin = bins.get(index) ?? [index * ticks * step, 0, 0, 0];
    bin[1] += sell;
    bin[2] += buy;
    bin[3] += unknown;
    bins.set(index, bin);
  }
  return bins;
}
