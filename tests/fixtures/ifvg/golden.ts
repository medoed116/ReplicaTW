import type { SmcInput } from '../../../src/trading-intelligence/smc';
export function candles(rows: readonly (readonly number[])[]): SmcInput { return { symbol: 'IFVG-SYNTH', timeframe: '1m', version: 'ifvg-gold-1', tickSize: .1, asOf: rows.length * 60, bars: rows.map(([open, high, low, close], i) => ({ open, high, low, close, time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60, volume: 1, closed: true })) }; }
export const setup = [[9, 10, 8, 9], [11, 13, 11, 12], [14, 15, 14, 14.5]] as const;
export const lifecycle = candles([...setup, [14, 15, 10, 14], [9.5, 10, 9, 9], [9.5, 10, 9, 9.5], [9.5, 10, 9, 9.5], [9.5, 12, 9, 9.5], [9.5, 11, 9, 9.5], [9.5, 14, 9, 9.5], [10, 15, 9, 14.2]]);
// Исходный FVG [10,14] filled3, но наблюдатель впервые нарушен только4.
export const expectedZoneHistory = [[5, 'fresh', 0], [6, 'tested', 0], [7, 'partial', .5], [9, 'full', 1], [10, 'invalidated', 1]] as const;
export function mirror(input: SmcInput): SmcInput { return { ...input, bars: input.bars.map(b => ({ ...b, open: -b.open, close: -b.close, high: -b.low, low: -b.high })) }; }
