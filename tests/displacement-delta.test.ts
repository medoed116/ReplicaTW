import { closedPrefix } from '../src/trading-intelligence/smc/contracts';
import { expect, test } from 'bun:test';
import { atr } from '../src/trading-intelligence/math';
import { IncrementalDisplacementEngine, DisplacementDeltaConsumer, displacement } from '../src/trading-intelligence/smc';
import type { SmcInput, DisplacementOptions } from '../src/trading-intelligence/smc';
import { candles, mirror, lifecycle } from './fixtures/ifvg/golden';
import { imbalanceInput } from './fixtures/imbalance/performance';
function expected(input: SmcInput, p: DisplacementOptions) { const { length } = closedPrefix(input); return { atr: atr(input.bars.slice(0, length), p.period), impulses: displacement(input, p) }; }
function prefixes(input: SmcInput, p: DisplacementOptions) {
    const e = new IncrementalDisplacementEngine({ ...input, bars: [] }, p), s = e.openDeltaSession(), c = new DisplacementDeltaConsumer(s.synchronize()), old: {
        result: ReturnType<typeof e.snapshot>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        c.apply(s.read());
        const result = c.snapshot();
        expect(result).toEqual(e.snapshot());
        expect(result).toEqual(expected({ ...input, bars: input.bars.slice(0, n) }, p));
        for (const x of old)
            expect(JSON.stringify(x.result)).toBe(x.json);
        old.push({ result, json: JSON.stringify(result) });
    }
    return c.snapshot();
}
test('Каждый prefix ATR/impulse: period1/3/14, warmup/flat/gaps/mirrors и ручной baseline', () => {
    const ordinary = imbalanceInput(35, 'ordinary').input, gap = { ...ordinary, asOf: 100000, bars: ordinary.bars.map((b, i) => ({ ...b, time: b.time + (i >= 10 ? 86400 : 0), closeTime: b.closeTime + (i >= 10 ? 86400 : 0), availableAt: b.availableAt + (i >= 10 ? 86400 : 0) })) };
    for (const input of [ordinary, gap, lifecycle, candles(Array(20).fill([5, 5, 5, 5]))])
        for (const data of [input, mirror(input)])
            for (const period of [1, 3, 14])
                prefixes(data, { period, bodyRatio: .5, atrMultiple: 1 });
    const input = candles([[9, 10, 8, 9], [10, 13, 10, 12], [15, 16, 14, 15], [15, 18, 15, 17]]), r = prefixes(input, { period: 3, bodyRatio: .5, atrMultiple: .9 });
    expect(r.atr.map(p => p.value)).toEqual([10 / 3, 10 / 3 + (3 - 10 / 3) / 3]);
    expect(r.impulses[0].baselineAtr).toBe(10 / 3);
});
test('Threshold equality, previous ATR и initial sync populated', () => {
    const input = candles([[9, 10, 8, 9], [9, 11, 8, 11]]);
    for (const p of [{ period: 1, bodyRatio: 2 / 3, atrMultiple: 1.5 }, { period: 1, bodyRatio: .7, atrMultiple: 1.5 }, { period: 1, bodyRatio: 2 / 3, atrMultiple: 1.5001 }])
        prefixes(input, p);
    const p = { period: 1, bodyRatio: 2 / 3, atrMultiple: 1.5 }, e = new IncrementalDisplacementEngine(input, p), s = e.openDeltaSession(), c = new DisplacementDeltaConsumer(JSON.parse(JSON.stringify(s.synchronize())));
    expect(c.snapshot().impulses).toHaveLength(1);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(expected(input, p));
});
test('Delayed/open/packet/asOf/updateSnapshot и изменения до read', () => {
    const p = { period: 3, bodyRatio: .1, atrMultiple: .1 };
    for (const packet of [false, true]) {
        const input = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) };
        const e = new IncrementalDisplacementEngine({ ...input, bars: [], asOf: 0 }, p), s = e.openDeltaSession(), c = new DisplacementDeltaConsumer(s.synchronize());
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            c.apply(s.read());
            expect(c.snapshot()).toEqual(e.snapshot());
            expect(c.snapshot()).toEqual(expected({ ...input, asOf }, p));
        }
    }
    const input = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) }, e = new IncrementalDisplacementEngine(input, p), s = e.openDeltaSession(), c = new DisplacementDeltaConsumer(s.synchronize());
    e.updateOpen(3, { ...input.bars[3], high: 100 }, input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(expected(input, p));
    e.updateOpen(3, lifecycle.bars[3], input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(expected(lifecycle, p));
    const x = new IncrementalDisplacementEngine({ ...lifecycle, bars: [], asOf: 0 }, p), t = x.openDeltaSession(), d = new DisplacementDeltaConsumer(t.synchronize());
    for (const asOf of [180, 300, lifecycle.asOf]) {
        x.updateSnapshot({ ...lifecycle, asOf });
        d.apply(t.read());
        expect(d.snapshot()).toEqual(expected({ ...lifecycle, asOf }, p));
    }
});
test('Offsets/order/ID/baseline: атомарный отказ после valid additions', () => {
    const input = imbalanceInput(30, 'ordinary').input, p = { period: 1, bodyRatio: .1, atrMultiple: .1 };
    for (const mode of ['atrOffset', 'impulseOffset', 'atrOrder', 'impulseOrder', 'duplicateID', 'time', 'index', 'confirmedAt', 'availableAt', 'id', 'baseline', 'missingAtr', 'duplicate'] as const) {
        const e = new IncrementalDisplacementEngine({ ...input, bars: [] }, p), s = e.openDeltaSession(), c = new DisplacementDeltaConsumer(s.synchronize());
        e.append(input.bars, input.asOf);
        const delta = s.read(), bad = structuredClone(delta), a = bad.changes.find(c => c.kind === 'atr')!, b = bad.changes.find(c => c.kind === 'impulse')!;
        if (a.kind !== 'atr' || b.kind !== 'impulse')
            throw new Error('Fixture');
        if (mode === 'atrOrder') {
            const points = bad.changes.filter(c => c.kind === 'atr');
            points[1].point.time = points[0].point.time;
        }
        else if (mode === 'impulseOrder') {
            const events = bad.changes.filter(c => c.kind === 'impulse');
            events[1].impulse.index = events[0].impulse.index;
        }
        else if (mode === 'duplicateID') {
            const events = bad.changes.filter(c => c.kind === 'impulse');
            events[1].impulse.id = events[0].impulse.id;
        }
        else if (mode === 'atrOffset')
            a.from++;
        else if (mode === 'impulseOffset')
            b.from++;
        else if (mode === 'time')
            a.point.time = Infinity;
        else if (mode === 'index')
            b.impulse.index = 0;
        else if (mode === 'confirmedAt')
            b.impulse.confirmedAt = 0;
        else if (mode === 'availableAt')
            b.impulse.availableAt = 0;
        else if (mode === 'id')
            b.impulse.id = 'wrong';
        else if (mode === 'baseline')
            b.impulse.baselineAtr += 1;
        else if (mode === 'missingAtr')
            bad.changes = bad.changes.filter(c => c !== a);
        else
            bad.changes.push(b);
        const old = c.snapshot(), meta = c.metadata;
        expect(() => c.apply(bad)).toThrow();
        expect(c.snapshot()).toEqual(old);
        expect(c.metadata).toEqual(meta);
        expect(() => c.apply(delta)).toThrow();
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
});
test('Continuity/overflow/context/revisions/reset и mutation isolation', () => {
    const p = { period: 1, bodyRatio: .1, atrMultiple: .1 }, e = new IncrementalDisplacementEngine({ ...lifecycle, bars: [] }, p), s = e.openDeltaSession(), c = new DisplacementDeltaConsumer(s.synchronize());
    e.append(lifecycle.bars.slice(0, 3), lifecycle.asOf);
    const first = s.read();
    e.append(lifecycle.bars.slice(3), lifecycle.asOf);
    const second = s.read();
    expect(() => c.apply(second)).toThrow();
    c.synchronize(s.synchronize());
    expect(() => c.apply(first)).toThrow();
    c.synchronize(s.synchronize());
    const empty = s.read();
    c.apply(empty);
    expect(() => c.apply(empty)).toThrow();
    c.synchronize(s.synchronize());
    const sync = s.synchronize(), before = c.snapshot(), meta = c.metadata;
    expect(() => c.synchronize({ ...sync, context: { ...sync.context, parameters: { ...p, period: 3 } } })).toThrow();
    expect(c.snapshot()).toEqual(before);
    expect(c.metadata).toEqual(meta);
    c.synchronize({ ...sync, context: { ...sync.context, parameters: { atrMultiple: .1, bodyRatio: .1, period: 1 } } });
    const old = c.snapshot();
    sync.result.atr[0].value = 999;
    expect(c.snapshot()).toEqual(old);
    expect(() => e.updateSnapshot({ ...lifecycle, version: 'new' })).toThrow();
    e.reset({ ...lifecycle, version: 'new', tickSize: .2 }, { period: 3, bodyRatio: 0, atrMultiple: 1 });
    expect(() => s.read()).toThrow();
    const t = e.openDeltaSession();
    c.synchronize(t.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
    const x = new IncrementalDisplacementEngine({ ...lifecycle, bars: [] }, p), tiny = x.openDeltaSession(1), d = new DisplacementDeltaConsumer(tiny.synchronize());
    x.append(lifecycle.bars, lifecycle.asOf);
    expect(() => tiny.read()).toThrow();
    d.synchronize(tiny.synchronize());
    expect(d.snapshot()).toEqual(x.snapshot());
    const y = new IncrementalDisplacementEngine({ ...lifecycle, bars: [] }, p), u = y.openDeltaSession(), v = new DisplacementDeltaConsumer(u.synchronize());
    y.append(lifecycle.bars, lifecycle.asOf);
    const payload = u.read();
    v.apply(payload);
    payload.changes.length = 0;
    const detached = v.snapshot();
    detached.atr[0].value = 999;
    expect(v.snapshot()).toEqual(y.snapshot());
});
test('Initial snapshot preflight не меняет result/metadata при неверных временах и ID', () => {
    const p = { period: 1, bodyRatio: .1, atrMultiple: .1 }, input = imbalanceInput(30, 'ordinary').input, e = new IncrementalDisplacementEngine(input, p), s = e.openDeltaSession(), c = new DisplacementDeltaConsumer(s.synchronize());
    for (const mode of ['time', 'duplicate', 'count', 'baseline'] as const) {
        const sync = s.synchronize(), bad = structuredClone(sync), before = c.snapshot(), meta = c.metadata;
        if (mode === 'time')
            bad.result.atr[1].time = bad.result.atr[0].time;
        else if (mode === 'duplicate')
            bad.result.impulses[1].id = bad.result.impulses[0].id;
        else if (mode === 'count')
            bad.result.atr.pop();
        else
            bad.result.impulses[0].baselineAtr += 1;
        expect(() => c.synchronize(bad)).toThrow();
        expect(c.snapshot()).toEqual(before);
        expect(c.metadata).toEqual(meta);
        c.synchronize(sync);
    }
});
