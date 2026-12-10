import type { SmcInput } from '../../../src/trading-intelligence/smc';

// Полные синтетические point-OHLC свечи. Цены и таблицы рассчитаны вручную.
export const prices = [10, 12, 8, 14, 10, 13, 14.1, 12, 13, 11.9, 10, 11, 14.2];
export function candles(values: readonly number[], received?: number): SmcInput {
  return { symbol: 'SYNTH', timeframe: '1m', tickSize: .1, version: 'fixture-1', asOf: received ?? values.length * 60,
    bars: values.map((price, index) => ({ time: index * 60, closeTime: (index + 1) * 60, availableAt: received ?? (index + 1) * 60,
      closed: true, open: price, high: price, low: price, close: price, volume: 1 })) };
}
export const pivotOptions = { left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const };
export const structureEvents = [
  ['HH', 3, 4, 14, 'neutral'],
  ['HL', 4, 5, 10, 'neutral'],
  ['BOS', 3, 6, 14, 'bullish'],
  ['EH', 6, 7, 14.1, 'neutral'],
  ['HL', 7, 8, 12, 'neutral'],
  ['LH', 8, 9, 13, 'neutral'],
  ['CHoCH', 7, 9, 12, 'bearish'],
  ['LL', 10, 11, 10, 'neutral'],
  ['CHoCH', 8, 12, 13, 'bullish'],
] as const;
// trend, last high index, last low index, protected high index, protected low index.
export const structureStates = [
  ['unknown', null, null, null, null],
  ['unknown', null, null, null, null],
  ['unknown', 1, null, null, null],
  ['unknown', 1, 2, null, null],
  ['unknown', 3, 2, null, null],
  ['bullish', 3, 4, null, 4],
  ['bullish', 3, 4, null, 4],
  ['bullish', 6, 4, null, 4],
  ['bullish', 6, 7, null, 4],
  ['bearish', 8, 7, 8, null],
  ['bearish', 8, 7, 8, null],
  ['bearish', 8, 10, 8, null],
  ['bullish', 8, 10, null, 10],
] as const;
export const protectedEvents = [
  ['HH', 3, 4, 14, 'neutral'], ['HL', 4, 5, 10, 'neutral'], ['BOS', 3, 6, 14, 'bullish'],
  ['EH', 6, 7, 14.1, 'neutral'], ['HL', 7, 8, 12, 'neutral'], ['LH', 8, 9, 13, 'neutral'],
  ['LL', 10, 11, 10, 'neutral'], ['BOS', 8, 12, 13, 'bullish'],
] as const;
