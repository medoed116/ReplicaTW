import { expect, test } from 'bun:test';
import { atr, trueRange } from '../src/trading-intelligence/math';
import { IncrementalAtrCore, IncrementalDisplacementEngine, displacement } from '../src/trading-intelligence/smc';
import type { DisplacementOptions, SmcInput } from '../src/trading-intelligence/smc/contracts';
import { candles, mirror, lifecycle } from './fixtures/ifvg/golden';
import { imbalanceInput } from './fixtures/imbalance/performance';
function expected(input: SmcInput, p: DisplacementOptions) { let n = 0; for (const b of input.bars) {
    if (!b.closed || b.closeTime > input.asOf || b.availableAt > input.asOf)
        break;
    n++;
} return { atr: atr(input.bars.slice(0, n), p.period), impulses: displacement(input, p) }; }
function prefixes(input: SmcInput, p: DisplacementOptions) {
    const e = new IncrementalDisplacementEngine({ ...input, bars: [] }, p), old: {
        result: ReturnType<typeof e.snapshot>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        const result = e.snapshot();
        expect(result).toEqual(expected({ ...input, bars: input.bars.slice(0, n) }, p));
        for (const x of old)
            expect(JSON.stringify(x.result)).toBe(x.json);
        old.push({ result, json: JSON.stringify(result) });
    }
}
test('Ручной TR/SMA seed/Wilder и предыдущий ATR; period1/flat/gap', () => {
    const x = candles([[9, 10, 8, 9], [10, 13, 10, 12], [15, 16, 14, 15], [15, 18, 15, 17]]);
    expect(trueRange(x.bars).map(x => x.value)).toEqual([2, 4, 4, 3]);
    const a = new IncrementalAtrCore(3), values = x.bars.map(b => a.push(b)?.value);
    expect(values).toEqual([undefined, undefined, 10 / 3, 10 / 3 + (3 - 10 / 3) / 3]);
    const p = { period: 3, bodyRatio: .5, atrMultiple: .9 }, r = new IncrementalDisplacementEngine(x, p).snapshot();
    expect(r.impulses).toHaveLength(1);
    expect(r.impulses[0]).toMatchObject({ index: 3, baselineAtr: 10 / 3, confirmedAt: 240, availableAt: 240 });
    for (const period of [1, 3, 14]) {
        prefixes(x, { period, bodyRatio: .5, atrMultiple: 1 });
        prefixes(candles(Array.from({ length: 18 }, () => [5, 5, 5, 5])), { period, bodyRatio: 0, atrMultiple: 1 });
    }
});
test('Каждый prefix exact batch: period1/3/14, mirrors, сессионный gap, пороги', () => {
    const ordinary = imbalanceInput(35, 'ordinary').input, gap = { ...ordinary, bars: ordinary.bars.map((b, i) => ({ ...b, time: b.time + (i >= 10 ? 86400 : 0), closeTime: b.closeTime + (i >= 10 ? 86400 : 0), availableAt: b.availableAt + (i >= 10 ? 86400 : 0) })), asOf: 100000 };
    for (const data of [lifecycle, ordinary, gap])
        for (const input of [data, mirror(data)])
            for (const period of [1, 3, 14])
                prefixes(input, { period, bodyRatio: .5, atrMultiple: 1 });
    const threshold = candles([[9, 10, 8, 9], [9, 11, 8, 11]]);
    expect(new IncrementalDisplacementEngine(threshold, { period: 1, bodyRatio: 2 / 3, atrMultiple: 1.5 }).snapshot().impulses).toHaveLength(1);
    expect(new IncrementalDisplacementEngine(threshold, { period: 1, bodyRatio: .7, atrMultiple: 1.5 }).snapshot().impulses).toHaveLength(0);
    expect(new IncrementalDisplacementEngine(threshold, { period: 1, bodyRatio: 2 / 3, atrMultiple: 1.5001 }).snapshot().impulses).toHaveLength(0);
});
test('Open/delayed/batch/asOf, snapshots/revision/reset/параметры', () => {
    const p = { period: 3, bodyRatio: .5, atrMultiple: 1 }, delayed = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: i === 3 ? 5000 : b.availableAt })) };
    const e = new IncrementalDisplacementEngine({ ...delayed, bars: delayed.bars.slice(0, 3), asOf: 180 }, p);
    e.append(delayed.bars.slice(3), 4000);
    expect(e.processedBars).toBe(3);
    e.advance(5000);
    expect(e.snapshot()).toEqual(expected({ ...delayed, asOf: 5000 }, p));
    const open = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) }, o = new IncrementalDisplacementEngine(open, p), old = o.snapshot(), json = JSON.stringify(old);
    o.updateOpen(3, { ...open.bars[3], high: 100 }, open.asOf);
    expect(o.processedBars).toBe(3);
    o.updateOpen(3, lifecycle.bars[3], open.asOf);
    expect(o.snapshot()).toEqual(expected(lifecycle, p));
    o.updateSnapshot(lifecycle);
    expect(JSON.stringify(old)).toBe(json);
    const packet = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 9000 })) }, b = new IncrementalDisplacementEngine({ ...packet, asOf: 8999 }, p);
    b.advance(9000);
    expect(b.snapshot()).toEqual(expected(packet, p));
    expect(() => o.advance(0)).toThrow();
    const revision = { ...lifecycle, version: 'new', tickSize: .2 };
    expect(() => o.updateSnapshot(revision)).toThrow();
    const changed = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 0 ? { ...b, high: 11 } : b) };
    expect(() => o.updateSnapshot(changed)).toThrow();
    o.reset(revision, { period: 1, bodyRatio: 0, atrMultiple: 1 });
    expect(o.snapshot()).toEqual(expected(revision, { period: 1, bodyRatio: 0, atrMultiple: 1 }));
    expect(() => new IncrementalAtrCore(0)).toThrow();
});
