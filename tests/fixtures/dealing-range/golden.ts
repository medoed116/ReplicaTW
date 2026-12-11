import type { SmcInput } from '../../../src/trading-intelligence/smc/contracts';
export function candles(rows: readonly (readonly number[])[]): SmcInput {
    return { symbol: 'DR-GOLD', timeframe: '1m', version: '9-v1', tickSize: .1, asOf: rows.length * 60, bars: rows.map(([open, high, low, close], i) => ({ open, high, low, close, volume: 1, time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60, closed: true })) };
}
export function prices(points: readonly number[]): SmcInput { return candles(points.map(x => [x, x, x, x])); }
export const ascending = prices([150, 100, 160, 200, 160]);
export const descending = prices([150, 200, 140, 100, 140]);
export const lifecycle = prices([150, 100, 160, 200, 160, 150, 130, 120, 170, 210, 170]);
// Ручное ожидание: low1/high3 подтверждены2/4, low7 подтверждён8,
// high9 подтверждён10. Close210 на9 пробивает версию [120,200].
export const expectedVersions = [
    { index: 4, startIndex: 1, endIndex: 3, low: 100, high: 200, direction: 'ascending', history: [[4, 'created'], [8, 'superseded']] },
    { index: 8, startIndex: 3, endIndex: 7, low: 120, high: 200, direction: 'descending', history: [[8, 'created'], [9, 'broken-up']] },
    { index: 10, startIndex: 7, endIndex: 9, low: 120, high: 210, direction: 'ascending', history: [[10, 'created']] },
] as const;
export const replacement = candles([[150, 150, 150, 150], [100, 100, 100, 100], [160, 160, 160, 160], [170, 200, 150, 170], [160, 180, 140, 160], [160, 190, 130, 160], [145, 170, 120, 145]]);
export function mirror(input: SmcInput): SmcInput { return { ...input, bars: input.bars.map(b => ({ ...b, open: -b.open, high: -b.low, low: -b.high, close: -b.close })) }; }
