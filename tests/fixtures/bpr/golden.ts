import type { SmcInput } from '../../../src/trading-intelligence/smc';
export function candles(rows: readonly (readonly number[])[]): SmcInput { return { symbol: 'BPR-SYNTH', timeframe: '1m', version: 'bpr-gold-1', tickSize: .1, asOf: rows.length * 60, bars: rows.map(([open, high, low, close], i) => ({ open, high, low, close, volume: 1, time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60, closed: true })) }; }
// Вручную: bull2=[10,14], bull3=[13,16]. Bear5=[12,16] заполняет bull3,
// но bull2 остаётся partial. На баре5 единственная строгая пара bull2/bear5 -> [12,14], CE13.
export const setup = [[9, 10, 8, 9], [12, 13, 11, 12], [14, 17, 14, 16], [16, 18, 16, 17], [17, 18, 17, 17]] as const;
export const lifecycle = candles([...setup, [12, 12, 11.5, 12], [12, 13, 11, 13], [13, 15, 13, 15], [11, 11, 10, 11], [13, 15, 11, 13], [16, 17, 16, 17]]);
export const expected = [[5, 'fresh', 'created'], [6, 'inside', 'enter'], [7, 'above', 'exit-up'], [8, 'below', 'gap-down'], [9, 'inside', 'enter'], [10, 'above', 'gap-up']] as const;
export function mirror(a: SmcInput): SmcInput { return { ...a, bars: a.bars.map(b => ({ ...b, open: -b.open, close: -b.close, high: -b.low, low: -b.high })) }; }
