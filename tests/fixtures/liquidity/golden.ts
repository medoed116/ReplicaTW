import type { SmcInput } from '../../../src/trading-intelligence/smc';
export function bars(rows: readonly (readonly number[])[]): SmcInput {
    return { symbol: 'SYNTH', timeframe: '1m', version: 'gold-1', tickSize: .1, asOf: rows.length * 60,
        bars: rows.map(([open, high, low, close], index) => ({ time: index * 60, closeTime: (index + 1) * 60, availableAt: (index + 1) * 60, closed: true, open, high, low, close, volume: 1 })) };
}
export const highSeed = [[8, 9, 7, 8], [9, 10, 8, 9], [8, 9, 7, 8]] as const;
export const lifecycle = bars([...highSeed, [9, 10, 8, 9], [9, 10.1, 8, 9], [10.2, 11, 10.2, 10.5], [10.2, 11, 10, 10.3], [9, 9.5, 8, 9]]);
// kind, index, state, overlap, gap — полная история одиночного high индекса 1.
export const expectedLifecycle = [['created', 2, 'active', false, false], ['activated', 2, 'active', false, false],
    ['touch', 3, 'touched', true, false], ['sweep', 4, 'swept', true, false], ['run', 5, 'broken', false, true],
    ['retest', 6, 'retested', true, false], ['invalidated', 7, 'invalidated', false, true]] as const;
export const expansion = bars([[8, 9, 7, 8], [9, 10, 8, 9], [8, 9, 7, 8], [9, 10.1, 8, 9], [8, 9, 7, 8], [9, 10.05, 8, 9], [8, 9, 7, 8]]);
export const expectedGroup = [{ index: 4, low: 10, high: 10.1, mean: 10.05, count: 2, added: [1, 3] },
    { index: 6, low: 10, high: 10.1, mean: 10.05, count: 3, added: [5] }];
export function reflected(input: SmcInput): SmcInput { return { ...input, bars: input.bars.map(b => ({ ...b, open: -b.open, close: -b.close, high: -b.low, low: -b.high })) }; }
