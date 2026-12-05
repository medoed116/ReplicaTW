import type { MoexCandle } from '../data/moex';

type Point = { time: number; value: number };
export type Divergence = { kind: 'bullish' | 'bearish'; price: [Point, Point]; ao: [Point, Point] };

export function findDivergences(candles: readonly MoexCandle[], ao: readonly Point[], strength = 5, lookback = 150): Divergence[] {
  const start = Math.max(0, candles.length - lookback);
  const values = new Map(ao.map(point => [point.time, point.value]));
  const result: Divergence[] = [];
  if (!Number.isInteger(strength) || strength < 1 || lookback < strength * 2 + 2) return result;
  for (const kind of ['bullish', 'bearish'] as const) {
    const priceValue = (index: number) => kind === 'bullish' ? candles[index].low : candles[index].high;
    const isPivot = (index: number, get: (index: number) => number) => {
      const value = get(index);
      return Number.isFinite(value) && Array.from({ length: strength * 2 }, (_, n) => index - strength + n + (n >= strength ? 1 : 0))
        .every(other => kind === 'bullish' ? value < get(other) : value > get(other));
    };
    const pivots: number[] = [];
    for (let index = start + strength; index < candles.length - strength; index++) {
      if (isPivot(index, priceValue)) pivots.push(index);
    }
    for (let index = 1; index < pivots.length; index++) {
      const first = pivots[index - 1], second = pivots[index];
      if (kind === 'bullish' ? priceValue(second) >= priceValue(first) : priceValue(second) <= priceValue(first)) continue;
      const matching = [first, second].map(at => {
        let best: number | undefined;
        for (let i = Math.max(start + strength, at - strength); i <= Math.min(candles.length - strength - 1, at + strength); i++) {
          if (values.has(candles[i].time) && isPivot(i, j => values.get(candles[j].time) ?? NaN)
            && (best === undefined || Math.abs(i - at) < Math.abs(best - at))) best = i;
        }
        return best;
      });
      if (matching[0] === undefined || matching[1] === undefined || matching[0] >= matching[1]) continue;
      const a = values.get(candles[matching[0]].time)!, b = values.get(candles[matching[1]].time)!;
      if (kind === 'bullish' ? b <= a : b >= a) continue;
      result.push({ kind, price: [first, second].map(i => ({ time: candles[i].time, value: priceValue(i) })) as [Point, Point],
        ao: [matching[0], matching[1]].map(i => ({ time: candles[i].time, value: values.get(candles[i].time)! })) as [Point, Point] });
    }
  }
  return result.sort((a, b) => a.price[1].time - b.price[1].time).slice(-6);
}
