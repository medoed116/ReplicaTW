import { expect, test } from 'bun:test';
import { IncrementalBprEngine, balancedPriceRanges } from '../src/trading-intelligence/smc';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
import type { BprOptions } from '../src/trading-intelligence/smc/bpr';
import { referenceBpr } from './helpers/bpr-reference';
import { candles, lifecycle, mirror, setup } from './fixtures/bpr/golden';
import { imbalanceInput } from './fixtures/imbalance/performance';
function prefixes(input: SmcInput, options: BprOptions = {}) {
    const e = new IncrementalBprEngine({ ...input, bars: [] }, options), old: {
        result: ReturnType<typeof e.snapshot>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        const result = e.snapshot(), part = { ...input, bars: input.bars.slice(0, n) };
        expect(result).toEqual(balancedPriceRanges(part, options));
        expect(result).toEqual(referenceBpr(part, options));
        for (const saved of old)
            expect(JSON.stringify(saved.result)).toBe(saved.json);
        old.push({ result, json: JSON.stringify(result) });
        for (const z of result.zones)
            expect(z.history[0]).toBe(result.events.find(t => t.id === z.history[0].id));
    }
}
test('Полные prefixes/mirrors: terminal родителя, несколько пар, контакты/gaps и expiry', () => {
    const multi = candles([...setup, [13.5, 13.5, 13.4, 13.5], [14, 15, 13, 14], [12, 12, 11, 12]]);
    for (const input of [lifecycle, multi])
        for (const data of [input, mirror(input)])
            for (const options of [{}, { maxAgeBars: 2, maxFormationDistanceBars: 3 }])
                prefixes(data, options);
    const terminal = candles([[9, 10, 8, 9], [14, 17, 14, 16], [14, 15, 14, 14.5], [10, 10, 10, 10]]);
    prefixes(terminal);
    prefixes(mirror(terminal));
    expect(new IncrementalBprEngine(terminal).snapshot().zones).toHaveLength(0);
    expect(new IncrementalBprEngine(multi).snapshot().zones.filter(z => z.index === 5)).toHaveLength(2);
});
test('Open/delayed/batch/asOf, полный snapshot-update и стабильность старых снимков', () => {
    const packet = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 9000 })) };
    prefixes(packet);
    const e = new IncrementalBprEngine({ ...packet, asOf: 8999 });
    expect(e.processedBars).toBe(0);
    e.advance(9000);
    expect(e.snapshot()).toEqual(referenceBpr({ ...packet, asOf: 9000 }));
    const delayed = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: i === 3 ? 5000 : b.availableAt })) };
    const d = new IncrementalBprEngine({ ...delayed, bars: delayed.bars.slice(0, 3), asOf: 180 });
    d.append(delayed.bars.slice(3), 4000);
    expect(d.processedBars).toBe(3);
    d.advance(5000);
    expect(d.snapshot()).toEqual(referenceBpr({ ...delayed, asOf: 5000 }));
    const open = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 5 ? { ...b, closed: false } : b) }, o = new IncrementalBprEngine(open), old = o.snapshot(), json = JSON.stringify(old);
    o.updateOpen(5, { ...open.bars[5], high: 100 }, open.asOf);
    expect(o.processedBars).toBe(5);
    o.updateOpen(5, lifecycle.bars[5], open.asOf);
    expect(o.snapshot()).toEqual(referenceBpr(lifecycle));
    expect(JSON.stringify(old)).toBe(json);
    o.updateSnapshot(lifecycle);
    expect(o.snapshot()).toEqual(referenceBpr(lifecycle));
});
test('Revisions/reset/tickSize/параметры и stateful displacement', () => {
    const e = new IncrementalBprEngine(lifecycle), old = e.snapshot(), json = JSON.stringify(old), revision = { ...lifecycle, version: 'revision' };
    expect(() => e.updateSnapshot(revision)).toThrow();
    expect(() => e.advance(0)).toThrow();
    expect(() => e.append([lifecycle.bars[0]], lifecycle.asOf)).toThrow();
    const changed = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 0 ? { ...b, high: 11 } : b) };
    expect(() => e.updateSnapshot(changed)).toThrow();
    e.reset({ ...changed, version: 'v2' }, { maxAgeBars: 1 });
    expect(e.snapshot()).toEqual(referenceBpr({ ...changed, version: 'v2' }, { maxAgeBars: 1 }));
    e.reset({ ...lifecycle, tickSize: .2 }, {});
    expect(e.snapshot()).toEqual(referenceBpr({ ...lifecycle, tickSize: .2 }));
    expect(JSON.stringify(old)).toBe(json);
    const ordinary = imbalanceInput(40, 'ordinary').input;
    for (const period of [1, 3, 14]) {
        const options = { fvgDisplacement: { period, bodyRatio: .1, atrMultiple: .1 } };
        prefixes(ordinary, options);
        prefixes(mirror(ordinary), options);
        prefixes(lifecycle, options);
    }
    const options = { fvgDisplacement: { period: 1, bodyRatio: .1, atrMultiple: .1 } };
    const f = new IncrementalBprEngine(lifecycle, options);
    expect(f.mode).toBe('incremental');
    f.reset(lifecycle, {});
    expect(f.mode).toBe('incremental');
    expect(f.snapshot()).toEqual(referenceBpr(lifecycle));
});
