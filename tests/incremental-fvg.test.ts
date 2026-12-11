import { expect, test } from 'bun:test';
import { IncrementalFvgEngine, displacement, fairValueGaps } from '../src/trading-intelligence/smc';
import type { SmcInput, DisplacementOptions } from '../src/trading-intelligence/smc/contracts';
import { referenceFvg } from './helpers/fvg-reference';
import { candles, mirror, lifecycle } from './fixtures/ifvg/golden';
import { imbalanceInput } from './fixtures/imbalance/performance';
function prefixes(input: SmcInput, minTicks = 1, impulse?: DisplacementOptions) {
    const engine = new IncrementalFvgEngine({ ...input, bars: [] }, minTicks, impulse), published: {
        value: ReturnType<typeof fairValueGaps>;
        saved: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            engine.append([input.bars[n - 1]], input.asOf);
        const part = { ...input, bars: input.bars.slice(0, n) }, value = engine.snapshot();
        expect(value).toEqual(fairValueGaps(part, minTicks, impulse));
        expect(value).toEqual(referenceFvg(part, minTicks, impulse));
        for (const p of published)
            expect(JSON.stringify(p.value)).toBe(p.saved);
        published.push({ value, saved: JSON.stringify(value) });
    }
}
test('Каждый prefix, зеркала и все регрессии full/узких зон/дробных и отрицательных цен', () => {
    const wide = candles([[9, 10, 8, 9], [11, 13, 11, 12], [14, 15, 14, 14.5], [14, 15, 10 + 1.5e-10, 14], [14, 15, 10 + .75e-10, 14]]);
    const narrow = candles([[.8, 1, .7, .9], [1.1, 1.8, 1.1, 1.7], [1.5, 2, 1 + 5e-11, 1.5], [1.5, 2, 1, 1.5]]);
    for (const input of [wide, narrow, lifecycle, imbalanceInput(40, 'ordinary').input])
        for (const value of [input, mirror(input)])
            prefixes(value, input === narrow ? 0 : 1);
    const e = new IncrementalFvgEngine(wide);
    expect(e.snapshot()[0].transitions.map(t => t.state)).toEqual(['active', 'partial', 'filled']);
});
test('Open updates, delayed prefix, batch append, повторный snapshot и рост asOf', () => {
    const data = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: i === 3 ? 5000 : b.availableAt })) };
    const e = new IncrementalFvgEngine({ ...data, asOf: 180, bars: data.bars.slice(0, 3) });
    e.append(data.bars.slice(3), 4000);
    expect(e.processedBars).toBe(3);
    expect(e.snapshot()).toEqual(fairValueGaps({ ...data, asOf: 4000 }));
    for (const asOf of [4000, 4999, 5000, 10000]) {
        e.advance(asOf);
        expect(e.snapshot()).toEqual(referenceFvg({ ...data, asOf }));
    }
    const open = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) };
    const o = new IncrementalFvgEngine(open), old = o.snapshot(), saved = JSON.stringify(old);
    o.updateOpen(3, { ...open.bars[3], high: 100, closed: false }, open.asOf);
    expect(o.processedBars).toBe(3);
    o.updateOpen(3, lifecycle.bars[3], open.asOf);
    expect(o.snapshot()).toEqual(fairValueGaps(lifecycle));
    expect(JSON.stringify(old)).toBe(saved);
    o.updateSnapshot(lifecycle);
    expect(o.snapshot()).toEqual(fairValueGaps(lifecycle));
    const batch = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 9000 })) };
    const p = new IncrementalFvgEngine({ ...batch, asOf: 8999 });
    expect(p.snapshot()).toEqual([]);
    p.advance(9000);
    expect(p.snapshot()).toEqual(referenceFvg({ ...batch, asOf: 9000 }));
});
test('Snapshot обнаруживает revision/context, reset явный, параметры и caller mutations', () => {
    const data = structuredClone(lifecycle), e = new IncrementalFvgEngine(data), old = e.snapshot();
    data.bars[0].high = 11;
    expect(e.snapshot()).toEqual(old);
    expect(() => e.updateSnapshot(data)).toThrow();
    expect(() => e.append([lifecycle.bars[0]], lifecycle.asOf)).toThrow();
    expect(() => e.advance(0)).toThrow();
    for (const context of [{ ...lifecycle, version: 'v2' }, { ...lifecycle, tickSize: .2 }, { ...lifecycle, timeframe: 'other' }, { ...lifecycle, symbol: 'other' }]) {
        expect(() => e.updateSnapshot(context)).toThrow();
        e.reset(context, 0);
        expect(e.snapshot()).toEqual(fairValueGaps(context, 0));
        e.reset(lifecycle, 1);
    }
    const revised = { ...data, version: 'revised' };
    e.reset(revised);
    expect(e.snapshot()).toEqual(referenceFvg(revised));
    expect(old).toEqual(fairValueGaps(lifecycle));
    const pending = new IncrementalFvgEngine({ ...lifecycle, bars: [], asOf: 0 });
    pending.updateSnapshot({ ...lifecycle, asOf: 120 });
    pending.updateSnapshot(lifecycle);
    expect(pending.snapshot()).toEqual(fairValueGaps(lifecycle));
});
test('Terminal filled/invalidated и stateful displacement: полное сравнение префиксов', () => {
    for (const data of [lifecycle, mirror(lifecycle)])
        for (const period of [1, 3, 14])
            prefixes(data, 1, { period, bodyRatio: .1, atrMultiple: .1 });
    const ordinary = imbalanceInput(40, 'ordinary').input;
    for (const period of [1, 3, 14])
        prefixes(ordinary, 1, { period, bodyRatio: .1, atrMultiple: .1 });
    const e = new IncrementalFvgEngine(lifecycle, 1, { period: 1, bodyRatio: .1, atrMultiple: .1 });
    expect(e.mode).toBe('incremental');
    e.reset(lifecycle, 1, null);
    expect(e.mode).toBe('incremental');
    expect(e.snapshot()).toEqual(fairValueGaps(lifecycle));
    prefixes(imbalanceInput(40, 'ordinary').input, 1, {period:3,bodyRatio:.1,atrMultiple:.1});
    const full = fairValueGaps(lifecycle);
    for (const z of full)
        if (['filled', 'invalidated'].includes(z.transitions.at(-1)!.state))
            expect(z.transitions.slice(0, -1).some(t => ['filled', 'invalidated'].includes(t.state))).toBe(false);
});
test('FVG использует impulse предыдущего бара, не текущего', () => {
    const data = candles([[9, 10, 8, 9], [9, 10, 8, 9], [9, 10, 8, 9], [12, 14, 12, 14], [13, 15, 13, 15]]);
    const options = { period: 3, bodyRatio: .1, atrMultiple: .1 };
    expect(displacement(data, options).map(x => x.index)).toContain(3);
    const zones = fairValueGaps(data, 1, options);
    expect(zones.some(x => x.transitions[0].index === 3)).toBe(false);
    expect(zones.some(x => x.transitions[0].index === 4)).toBe(true);
    prefixes(data, 1, options);
});
