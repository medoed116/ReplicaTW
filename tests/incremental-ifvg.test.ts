import { expect, test } from 'bun:test';
import { IncrementalIfvgEngine, inverseFairValueGaps } from '../src/trading-intelligence/smc';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
import type { IfvgOptions, IfvgResult } from '../src/trading-intelligence/smc/ifvg';
import { referenceIfvg } from './helpers/ifvg-reference';
import { candles, mirror, lifecycle } from './fixtures/ifvg/golden';
import { imbalanceInput } from './fixtures/imbalance/performance';
function prefixes(input: SmcInput, options: IfvgOptions = {}) {
    const e = new IncrementalIfvgEngine({ ...input, bars: [] }, options), old: {
        result: IfvgResult;
        saved: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        const part = { ...input, bars: input.bars.slice(0, n) }, result = e.snapshot();
        expect(result).toEqual(inverseFairValueGaps(part, options));
        expect(result).toEqual(referenceIfvg(part, options));
        for (const x of old)
            expect(JSON.stringify(x.result)).toBe(x.saved);
        if (n % 10 === 0)
            old.push({ result, saved: JSON.stringify(result) });
    }
}
test('Каждый prefix: filled→candidate→retest, full/re-entry/expiry/invalidation, зеркала', () => {
    const repeated = candles([...lifecycle.bars.slice(0, 10).map(b => [b.open, b.high, b.low, b.close]), [9.5, 9.8, 9, 9.5], [9.5, 12, 9, 9.5], [14, 15, 9, 14.5]]);
    for (const data of [lifecycle, repeated])
        for (const value of [data, mirror(data)])
            for (const opts of [{}, { maxAgeBars: 2 }, { sourceMaxAgeBars: 3, candidateWaitBars: 1 }, { breakTicks: 1, breakComparison: 'beyond' as const }])
                prefixes(value, opts);
});
test('Численные регрессии: narrow zone, sub-epsilon full, tiny/large/negative цены', () => {
    const narrow = candles([[.8, 1, .7, .9], [1.1, 1.8, 1.1, 1.7], [1.5, 2, 1 + 5e-11, 1.5], [.8, .9, .7, .8], [.8, 1, .7, .8], [.8, 1 + 5e-11, .7, .8]]);
    const edge = candles([[9, 10, 8, 9], [11, 13, 11, 12], [14, 15, 14, 14.5], [14, 15, 10, 14], [9.5, 10, 9, 9], [9.5, 10, 9, 9.5], [9.5, 14 - 1.5e-10, 9, 9.5], [9.5, 14 - .75e-10, 9, 9.5]]);
    for (const data of [narrow, edge])
        for (const value of [data, mirror(data)])
            prefixes(value, { minFvgTicks: 0 });
    for (const scale of [1e-8, 1e8])
        prefixes({ ...lifecycle, tickSize: lifecycle.tickSize * scale, bars: lifecycle.bars.map(b => ({ ...b, open: b.open * scale, high: b.high * scale, low: b.low * scale, close: b.close * scale })) });
});
test('Mass inversion/constant contact: реальные источники и каждый prefix', () => {
    for (const scenario of ['ordinary', 'mass-inversion', 'constant-contact'] as const) {
        const x = imbalanceInput(70, scenario);
        prefixes(x.input);
        prefixes(mirror(x.input));
    }
});
test('Open/closed, delayed availableAt, advance, batch append и повторный snapshot', () => {
    const data = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: i === 3 ? 5000 : b.availableAt })) };
    const e = new IncrementalIfvgEngine({ ...data, bars: data.bars.slice(0, 3), asOf: 180 });
    e.append(data.bars.slice(3), 4000);
    expect(e.processedBars).toBe(3);
    for (const asOf of [4000, 4999, 5000, 10000]) {
        e.advance(asOf);
        expect(e.snapshot()).toEqual(referenceIfvg({ ...data, asOf }));
    }
    const open = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) }, o = new IncrementalIfvgEngine(open), old = o.snapshot(), saved = JSON.stringify(old);
    o.updateOpen(3, { ...open.bars[3], high: 100 }, open.asOf);
    expect(o.processedBars).toBe(3);
    o.updateOpen(3, lifecycle.bars[3], open.asOf);
    expect(o.snapshot()).toEqual(referenceIfvg(lifecycle));
    expect(JSON.stringify(old)).toBe(saved);
    o.updateSnapshot(lifecycle);
    expect(o.snapshot()).toEqual(inverseFairValueGaps(lifecycle));
    const packet = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 9000 })) }, p = new IncrementalIfvgEngine({ ...packet, asOf: 8999 });
    expect(p.snapshot().zones).toEqual([]);
    p.advance(9000);
    expect(p.snapshot()).toEqual(referenceIfvg({ ...packet, asOf: 9000 }));
});
test('Явные reset/revisions, параметры, tickSize, валидация и immutable snapshots', () => {
    const e = new IncrementalIfvgEngine(lifecycle), old = e.snapshot(), saved = JSON.stringify(old), revised = { ...lifecycle, version: 'revision2', bars: lifecycle.bars.map((b, i) => i === 0 ? { ...b, high: 11 } : b) };
    expect(() => e.updateSnapshot({ ...revised, version: lifecycle.version })).toThrow();
    expect(() => e.updateSnapshot(revised)).toThrow();
    e.reset(revised, { breakTicks: 1 });
    expect(e.snapshot()).toEqual(referenceIfvg(revised, { breakTicks: 1 }));
    e.reset({ ...lifecycle, tickSize: .2 }, {});
    expect(e.snapshot()).toEqual(inverseFairValueGaps({ ...lifecycle, tickSize: .2 }));
    expect(() => e.advance(0)).toThrow();
    expect(() => e.append([lifecycle.bars[0]], lifecycle.asOf)).toThrow();
    expect(() => e.updateOpen(0, lifecycle.bars[0], lifecycle.asOf)).toThrow();
    expect(JSON.stringify(old)).toBe(saved);
    const p = new IncrementalIfvgEngine({ ...lifecycle, bars: [], asOf: 0 });
    p.updateSnapshot({ ...lifecycle, asOf: 180 });
    p.updateSnapshot(lifecycle);
    expect(p.snapshot()).toEqual(referenceIfvg(lifecycle));
    const changed = structuredClone(lifecycle), copy = new IncrementalIfvgEngine(changed);
    changed.bars[0].high = 11;
    expect(copy.snapshot()).toEqual(referenceIfvg(lifecycle));
});
test('Stateful displacement на каждом prefix: периоды 1/3/14, зеркала и reset без фильтра', () => {
    const ordinary = imbalanceInput(40, 'ordinary').input;
    for (const period of [1, 3, 14]) {
        const options = { fvgDisplacement: { period, bodyRatio: .1, atrMultiple: .1 } };
        prefixes(ordinary, options);
        prefixes(mirror(ordinary), options);
        prefixes(lifecycle, options);
    }
    const options = { fvgDisplacement: { period: 3, bodyRatio: .1, atrMultiple: .1 } };
    const e = new IncrementalIfvgEngine(lifecycle, options);
    expect(e.mode).toBe('incremental');
    e.reset(lifecycle, {});
    expect(e.mode).toBe('incremental');
    expect(e.snapshot()).toEqual(referenceIfvg(lifecycle));
});
