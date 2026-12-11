import { expect, test } from 'bun:test';
import { IncrementalDealingRangeEngine, dealingRanges } from '../src/trading-intelligence/smc';
import type { SmcInput } from '../src/trading-intelligence/smc';
import type { DealingRangeOptions } from '../src/trading-intelligence/smc/dealing-range';
import { referenceDealingRanges } from './helpers/dealing-range-reference';
import { ascending, descending, lifecycle, replacement, prices, candles, mirror, expectedVersions } from './fixtures/dealing-range/golden';
const options = { left: 1, right: 1 };
function prefixes(input: SmcInput, p: DealingRangeOptions = options) {
    const e = new IncrementalDealingRangeEngine({ ...input, bars: [] }, p), old: {
        value: ReturnType<typeof dealingRanges>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        const part = { ...input, bars: input.bars.slice(0, n) }, value = e.snapshot();
        expect(value).toEqual(dealingRanges(part, p));
        expect(value).toEqual(referenceDealingRanges(part, p));
        for (const s of old)
            expect(JSON.stringify(s.value)).toBe(s.json);
        old.push({ value, json: JSON.stringify(value) });
        for (const r of value.ranges)
            for (const event of r.history)
                expect(event).toBe(value.events.find(e => e.id === event.id));
    }
    return e.snapshot();
}
test('Каждый prefix с frozen main: направления, asymmetric, supersede/replacement, OTE/Fibonacci', () => {
    for (const input of [ascending, descending, lifecycle, replacement])
        for (const data of [input, mirror(input)])
            for (const [left, right] of [[1, 1], [1, 3], [3, 1], [2, 3]])
                for (const custom of [{}, { fibonacci: [1, .5, 0, .5], ote: { start: .5, end: .75, level: .625 } }])
                    prefixes(data, { left, right, ...custom });
    const r = prefixes(lifecycle);
    expect(r.ranges.map(r => ({ index: r.index, startIndex: r.startIndex, endIndex: r.endIndex, low: r.low, high: r.high, direction: r.direction, history: r.history.map(e => [e.index, e.kind]) }))).toEqual(expectedVersions.map(x => ({ ...x, history: x.history.map(y => [...y]) })));
    expect(prefixes(ascending).ranges[0].ote).toEqual({ low: 119, high: 138, ratio: .705, level: 129.5 });
    expect(prefixes(descending).ranges[0].ote).toEqual({ low: 162, high: 181, ratio: .705, level: 170.5 });
});
test('Dual, invalid geometry/outside, запрет реактивации, epsilon и tickSize', () => {
    const dual = candles([[150, 160, 140, 150], [150, 200, 100, 150], [150, 160, 140, 150]]);
    expect(prefixes(dual).exclusions[0].reason).toBe('ambiguous-same-index');
    for (const high of [90, 100])
        for (const input of [prices([150, 100, 160, 200, 160, 80, 80, high, 70]), mirror(prices([150, 100, 160, 200, 160, 80, 80, high, 70]))])
            expect(prefixes(input).exclusions.at(-1)?.reason).toBe('invalid-geometry');
    expect(prefixes(prices([150, 100, 160, 200, 90])).exclusions.at(-1)?.reason).toBe('outside-on-confirmation');
    const broken = prefixes(prices([150, 100, 160, 200, 160, 99, 98, 97]));
    expect(broken.ranges).toHaveLength(1);
    expect(broken.observations.map(e => e.index)).toEqual([4, 5]);
    for (const close of [100, 100 - 5e-11, 100 - 2e-10, 150 + 5e-11, 150 + 2e-10, 200, 200 + 2e-10])
        prefixes(prices([150, 100, 160, 200, 160, close]));
    for (const tickSize of [.1, .2, 1e-8])
        prefixes({ ...lifecycle, tickSize });
});
test('Open/delayed/batch/asOf и reset/revisions/параметры/aliases', () => {
    for (const packet of [false, true]) {
        const input = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) };
        const e = new IncrementalDealingRangeEngine({ ...input, bars: [], asOf: 0 }, options);
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            expect(e.snapshot()).toEqual(referenceDealingRanges({ ...input, asOf }, options));
        }
        prefixes(input);
    }
    const open = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 4 ? { ...b, closed: false } : b) }, e = new IncrementalDealingRangeEngine(open, options), old = e.snapshot(), json = JSON.stringify(old);
    e.updateOpen(4, { ...open.bars[4], high: 1000, low: -1000 }, open.asOf);
    expect(e.snapshot()).toEqual(referenceDealingRanges(open, options));
    e.updateOpen(4, lifecycle.bars[4], open.asOf);
    expect(e.snapshot()).toEqual(referenceDealingRanges(lifecycle, options));
    expect(JSON.stringify(old)).toBe(json);
    const revision = { ...lifecycle, version: 'v2', bars: lifecycle.bars.map((b, i) => i === 0 ? { ...b, high: 999 } : b) };
    expect(() => e.updateSnapshot(revision)).toThrow();
    expect(() => e.updateSnapshot({ ...revision, version: lifecycle.version })).toThrow();
    expect(() => e.updateSnapshot({ ...lifecycle, tickSize: .2 })).toThrow();
    expect(() => e.advance(0)).toThrow();
    for (const p of [options, { left: 2, right: 3, fibonacci: [0, .5, 1] }]) {
        e.reset(revision, p);
        expect(e.snapshot()).toEqual(referenceDealingRanges(revision, p));
    }
    const s = new IncrementalDealingRangeEngine({ ...lifecycle, bars: [], asOf: 0 }, options);
    for (const asOf of [180, 300, lifecycle.asOf]) {
        s.updateSnapshot({ ...lifecycle, asOf });
        expect(s.snapshot()).toEqual(referenceDealingRanges({ ...lifecycle, asOf }, options));
    }
});
