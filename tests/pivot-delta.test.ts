import { expect, test } from 'bun:test';
import { isDeepStrictEqual } from 'node:util';
import { IncrementalPivotEngine, PivotDeltaConsumer, pivots } from '../src/trading-intelligence/smc';
import type { SmcInput, PivotOptions } from '../src/trading-intelligence/smc';
import { candles, mirror } from './fixtures/ifvg/golden';
const data = candles([[10, 11, 9, 10], [10, 15, 5, 10], [10, 12, 8, 10], [10, 12, 8, 10], [10, 17, 4, 10], [10, 13, 7, 10], [10, 14, 6, 10], [10, 11, 9, 10]]);
const options: PivotOptions = { left: 1, right: 1, scale: 'swing', equalPolicy: 'reject' };
function prefixes(input: SmcInput, o: PivotOptions) {
    const e = new IncrementalPivotEngine({ ...input, bars: [] }, o), s = e.openDeltaSession(), c = new PivotDeltaConsumer(s.synchronize()), old: {
        r: ReturnType<typeof pivots>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        c.apply(JSON.parse(JSON.stringify(s.read())));
        const r = c.snapshot();
        expect(isDeepStrictEqual(r, e.snapshot())).toBe(true);
        expect(isDeepStrictEqual(r, pivots({ ...input, bars: input.bars.slice(0, n) }, o))).toBe(true);
        for (const x of old)
            expect(JSON.stringify(x.r)).toBe(x.json);
        old.push({ r, json: JSON.stringify(r) });
    }
    return c.snapshot();
}
test('Каждый prefix: asymmetric windows/internal/swing, dual/equal/mirrors и undefined', () => {
    for (const input of [data, mirror(data)])
        for (const [left, right] of [[1, 1], [1, 3], [3, 1], [2, 3]])
            for (const scale of ['internal', 'swing'] as const)
                prefixes(input, { ...options, left, right, scale });
    expect(prefixes(data, options).filter(p => p.index === 1).map(p => p.kind)).toEqual(['high', 'low']);
    const equal = candles([[10, 11, 9, 10], [10, 15, 5, 10], [10, 15, 5, 10], [10, 11, 9, 10]]);
    expect(prefixes(equal, options).filter(p => p.status === 'confirmed')).toEqual([]);
    const e = new IncrementalPivotEngine(data, options), s = e.openDeltaSession(), c = new PivotDeltaConsumer(JSON.parse(JSON.stringify(s.synchronize())));
    expect(isDeepStrictEqual(c.snapshot(), e.snapshot())).toBe(true);
});
test('Preliminary creation/change/removal/confirmation и replacement только при изменении', () => {
    const input = { ...data, bars: data.bars.map((b, i) => i === 2 ? { ...b, closed: false } : b) }, e = new IncrementalPivotEngine(input, options), s = e.openDeltaSession(), c = new PivotDeltaConsumer(s.synchronize()), old = c.snapshot();
    e.updateOpen(2, { ...input.bars[2], high: 16, low: 4 }, input.asOf);
    const d = s.read();
    expect(d.changes.filter(c => c.kind === 'preliminary')).toHaveLength(1);
    c.apply(d);
    expect(c.snapshot()).toEqual(pivots({ ...input, bars: input.bars.map((b, i) => i === 2 ? { ...b, high: 16, low: 4 } : b) }, options));
    expect(c.snapshot().some(p => p.index === 1)).toBe(false);
    e.updateOpen(2, input.bars[2], input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(old);
    e.updateOpen(2, data.bars[2], input.asOf);
    c.apply(s.read());
    expect(isDeepStrictEqual(c.snapshot(), e.snapshot())).toBe(true);
    expect(new Set(c.snapshot().map(p => p.id)).size).toBe(c.snapshot().length);
    e.updateSnapshot(data);
    const unchanged = s.read();
    expect(unchanged.changes).toEqual([]);
    c.apply(unchanged);
    e.advance(input.asOf + 1);
    const empty = s.read();
    expect(empty.changes).toEqual([]);
    c.apply(empty);
    expect(old.filter(p => p.index === 1).every(p => p.status === 'preliminary')).toBe(true);
});
test('Delayed/open/packet/asOf, накопленные append и updateSnapshot', () => {
    for (const packet of [false, true]) {
        const input = { ...data, asOf: 10000, bars: data.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 2 ? 5000 : b.availableAt })) }, e = new IncrementalPivotEngine({ ...input, bars: [], asOf: 0 }, options), s = e.openDeltaSession(), c = new PivotDeltaConsumer(s.synchronize());
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            c.apply(s.read());
            expect(isDeepStrictEqual(c.snapshot(), pivots({ ...input, asOf }, options))).toBe(true);
            expect(c.snapshot()).toEqual(e.snapshot());
        }
    }
    const e = new IncrementalPivotEngine({ ...data, bars: [], asOf: 0 }, { ...options, right: 3 }), s = e.openDeltaSession(), c = new PivotDeltaConsumer(s.synchronize());
    for (const asOf of [120, 240, data.asOf])
        e.updateSnapshot({ ...data, asOf });
    c.apply(s.read());
    expect(c.snapshot()).toEqual(pivots(data, { ...options, right: 3 }));
});
test('Offsets/canonical IDs/options/order/confirmation: отказ атомарен', () => {
    for (const mode of ['offset', 'id', 'options', 'kindOrder', 'confirmationIndex', 'confirmedAt', 'availableAt', 'duplicate', 'badTail'] as const) {
        const e = new IncrementalPivotEngine({ ...data, bars: [] }, options), s = e.openDeltaSession(), c = new PivotDeltaConsumer(s.synchronize());
        e.append(data.bars, data.asOf);
        const d = s.read(), bad = structuredClone(d), first = bad.changes.find(c => c.kind === 'confirmed')!;
        if (first.kind !== 'confirmed')
            throw new Error('Fixture');
        if (mode === 'offset')
            first.from++;
        else if (mode === 'id')
            first.pivot.id = 'bad';
        else if (mode === 'options')
            first.pivot.options.right = 2;
        else if (mode === 'kindOrder') {
            const a = bad.changes.filter(c => c.kind === 'confirmed');
            [a[0].pivot, a[1].pivot] = [a[1].pivot, a[0].pivot];
        }
        else if (mode === 'confirmationIndex')
            first.pivot.confirmationIndex = 99;
        else if (mode === 'confirmedAt')
            first.pivot.confirmedAt = 0;
        else if (mode === 'availableAt')
            first.pivot.availableAt = 0;
        else if (mode === 'duplicate')
            bad.changes.push({ ...first, from: bad.changes.filter(c => c.kind === 'confirmed').length });
        else
            bad.changes.push({ kind: 'preliminary', pivots: [{ ...first.pivot, status: 'preliminary', confirmationIndex: undefined, confirmedAt: undefined }] });
        const old = c.snapshot(), meta = c.metadata;
        expect(() => c.apply(bad)).toThrow();
        expect(c.snapshot()).toEqual(old);
        expect(c.metadata).toEqual(meta);
        expect(() => c.apply(d)).toThrow();
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
});
test('Weighted overflow учитывает размер единственного tail replacement; reset/context/continuity/isolation', () => {
    const input = candles([[10, 11, 9, 10], [10, 15, 5, 10], [10, 12, 8, 10]]);
    input.bars[2].closed = false;
    const e = new IncrementalPivotEngine(input, { ...options, right: 5 }), s = e.openDeltaSession(1), c = new PivotDeltaConsumer(s.synchronize());
    e.updateOpen(2, { ...input.bars[2], low: 4 }, input.asOf);
    expect(() => s.read()).toThrow();
    c.synchronize(s.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
    const sync = s.synchronize(), old = c.snapshot(), meta = c.metadata;
    expect(() => c.synchronize({ ...sync, context: { ...sync.context, tickSize: .2 } })).toThrow();
    expect(c.snapshot()).toEqual(old);
    expect(c.metadata).toEqual(meta);
    c.synchronize(sync);
    const empty = s.read();
    c.apply(empty);
    expect(() => c.apply(empty)).toThrow();
    c.synchronize(s.synchronize());
    expect(() => e.updateSnapshot({ ...input, version: 'new' })).toThrow();
    e.reset({ ...data, version: 'new', tickSize: .2 }, options);
    expect(() => s.read()).toThrow();
    const t = e.openDeltaSession();
    c.synchronize(t.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
    const x = new IncrementalPivotEngine({ ...data, bars: [] }, options), j = x.openDeltaSession(), d = new PivotDeltaConsumer(j.synchronize());
    x.append(data.bars.slice(0, 3), data.asOf);
    const a = j.read();
    x.append(data.bars.slice(3), data.asOf);
    const b = j.read();
    expect(() => d.apply(b)).toThrow();
    d.synchronize(j.synchronize());
    expect(() => d.apply(a)).toThrow();
    d.synchronize(j.synchronize());
    const result = d.snapshot();
    result[0].price = 999;
    expect(d.snapshot()).toEqual(x.snapshot());
});
test('Empty tail replacement и confirmed append удаляют preliminary того же ID; payload detached', () => {
    const source = { ...data, bars: data.bars.slice(0, 3).map((b, i) => i === 2 ? { ...b, closed: false } : b) }, e = new IncrementalPivotEngine(source, options), s = e.openDeltaSession(), c = new PivotDeltaConsumer(s.synchronize());
    e.updateOpen(2, { ...source.bars[2], high: 15, low: 5 }, source.asOf);
    const cleared = s.read();
    expect(cleared.changes).toContainEqual({ kind: 'preliminary', pivots: [] });
    c.apply(cleared);
    expect(c.snapshot()).toEqual([]);
    const x = new IncrementalPivotEngine({ ...data, bars: data.bars.slice(0, 2) }, options), t = x.openDeltaSession(), d = new PivotDeltaConsumer(t.synchronize());
    x.append([data.bars[2]], data.asOf);
    const update = t.read();
    d.apply({ ...update, changes: update.changes.filter(c => c.kind === 'confirmed') });
    expect(d.snapshot()).toEqual(x.snapshot());
    const first = update.changes.find(c => c.kind === 'confirmed')!;
    if (first.kind === 'confirmed')
        first.pivot.price = 999;
    expect(d.snapshot()).toEqual(x.snapshot());
});
