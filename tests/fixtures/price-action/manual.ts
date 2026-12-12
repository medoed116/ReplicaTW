import type { SmcInput } from '../../../src/trading-intelligence/smc/contracts';
import type { PatternKind, PriceActionOptions } from '../../../src/trading-intelligence/price-action/patterns';
export type Ohlc = [
    number,
    number,
    number,
    number
];
export function input(rows: Ohlc[]): SmcInput {
    return { symbol: 'MANUAL', timeframe: '1', version: '1', tickSize: .1, asOf: 10000, bars: rows.map(([open, high, low, close], i) => ({ time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60, closed: true, open, high, low, close, volume: 0 })) };
}
export const pivot = { left: 1, right: 1, scale: 'swing', equalPolicy: 'reject' } as const;
export const geometry = { pivot, pin: { minTailBody: 2, maxNoseFraction: .1, bodyZoneFraction: .25 }, railroad: { minBodyFraction: .7, endpointTicks: 0 } };
// Полные OHLC и ожидаемые события заданы вручную до запуска production-функции.
export const manual: {
    kind: PatternKind;
    rows: Ohlc[];
    index: number;
    direction: 'bullish' | 'neutral';
}[] = [
    { kind: 'pin', rows: [[9.2, 10, 0, 9.5]], index: 0, direction: 'bullish' },
    { kind: 'inside', rows: [[5, 10, 0, 6], [5, 9, 1, 7]], index: 1, direction: 'neutral' },
    { kind: 'outside', rows: [[5, 9, 1, 6], [5, 10, 0, 7]], index: 1, direction: 'neutral' },
    { kind: 'railroad', rows: [[9, 10, 0, 1], [1, 10, 0, 9]], index: 1, direction: 'bullish' },
    { kind: 'reversal', rows: [[6, 8, 4, 5], [5, 7, 3, 6]], index: 1, direction: 'bullish' },
    { kind: 'engulfing', rows: [[8, 9, 3, 4], [3, 10, 2, 9]], index: 1, direction: 'bullish' },
];
export const falseBreak: Ohlc[] = [[7, 8, 6, 7], [7, 10, 5, 8], [8, 9, 6, 8], [8, 10.1, 7, 9], [8, 9, 4.9, 7]];
export function mirror(source: SmcInput): SmcInput { return { ...source, bars: source.bars.map(b => ({ ...b, open: -b.open, high: -b.low, low: -b.high, close: -b.close })) }; }
export function options(kind: PatternKind): PriceActionOptions { return { ...geometry, patterns: [kind] }; }
