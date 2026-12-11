import { expect, test } from 'bun:test';
import { isDeepStrictEqual } from 'node:util';
import { IncrementalStructureEngine, StructureDeltaConsumer, structure } from '../src/trading-intelligence/smc';
import type { SmcInput, PivotOptions, StructureOptions, Pivot, StructureLevel } from '../src/trading-intelligence/smc';
import { referenceStructure } from './helpers/structure-reference';
import { candles, prices, pivotOptions } from './fixtures/smc-validation/structure';
import { candles as ohlc, mirror } from './fixtures/ifvg/golden';
function aliases(r: ReturnType<typeof structure>) {
    const pivots = new Map<string, Pivot>(), levels = new Map<string, StructureLevel>();
    const p = (x: Pivot | undefined) => { if (!x)
        return; if (pivots.has(x.id))
        expect(x).toBe(pivots.get(x.id));
    else
        pivots.set(x.id, x); };
    for (const s of r.states) {
        for (const x of [s.high, s.low, s.protectedHigh, s.protectedLow])
            p(x);
        for (const l of [s.highLevel, s.lowLevel, s.protectedHighLevel, s.protectedLowLevel]) {
            if (!l)
                continue;
            p(l.pivot);
            if (levels.has(l.id))
                expect(l).toBe(levels.get(l.id));
            else
                levels.set(l.id, l);
        }
    }
    expect(r.protectedHigh).toBe(r.states.at(-1)?.protectedHigh);
    expect(r.protectedLow).toBe(r.states.at(-1)?.protectedLow);
}
function prefixes(input: SmcInput, p: PivotOptions = pivotOptions, o: StructureOptions | number = {}) {
    const e = new IncrementalStructureEngine({ ...input, bars: [] }, p, o), s = e.openDeltaSession(), c = new StructureDeltaConsumer(s.synchronize()), old: {
        r: ReturnType<typeof structure>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        c.apply(JSON.parse(JSON.stringify(s.read())));
        const part = { ...input, bars: input.bars.slice(0, n) }, r = c.snapshot();
        expect(isDeepStrictEqual(r, e.snapshot())).toBe(true);
        expect(r).toEqual(structure(part, p, o));
        expect(r).toEqual(referenceStructure(part, p, o));
        aliases(r);
        for (const x of old)
            expect(JSON.stringify(x.r)).toBe(x.json);
        old.push({ r, json: JSON.stringify(r) });
    }
    return c.snapshot();
}
test('Полные prefixes/frozen/aliases: labels/BOS/CHoCH, modes/legacy, dual/asymmetric/mirrors', () => {
    const dual = ohlc([[10, 11, 9, 10], [10, 15, 5, 10], [10, 12, 8, 10], [10, 12, 8, 10], [10, 17, 4, 10], [10, 13, 7, 10], [10, 14, 6, 10]]);
    for (const input of [candles(prices), dual])
        for (const data of [input, mirror(input)])
            for (const [left, right] of [[1, 1], [1, 3], [3, 1]])
                for (const o of [0, 1, {}, { changeLevel: 'protected' as const }, { breakTicks: 0, breakComparison: 'beyond' as const }])
                    prefixes(data, { ...pivotOptions, left, right }, o);
    const reactivation = ohlc([...prices.slice(0, 7).map(p => [p, p, p, p]), [14.1, 15, 9.9, 9.9], [14.2, 15, 14.2, 14.2]]);
    for (const input of [reactivation, mirror(reactivation)])
        expect(prefixes(input, pivotOptions, { changeLevel: 'protected' }).events.filter(e => e.kind === 'CHoCH').map(e => e.index)).toEqual([7, 8]);
});
test('Initial sync JSON: refs один раз, empty result, transient activation и undefined', () => {
    for (const input of [candles([]), candles(prices), candles([...prices.slice(0, 5), 14.1])]) {
        const e = new IncrementalStructureEngine(input, pivotOptions), s = e.openDeltaSession(), sync = s.synchronize(), c = new StructureDeltaConsumer(JSON.parse(JSON.stringify(sync)));
        expect(isDeepStrictEqual(c.snapshot(), e.snapshot())).toBe(true);
        aliases(c.snapshot());
        expect(new Set(sync.pivots.map(p => p.id)).size).toBe(sync.pivots.length);
        expect(new Set(sync.levels.map(l => l.id)).size).toBe(sync.levels.length);
        for (const event of sync.events)
            if (event.levelId)
                expect(sync.levels.some(l => l.id === event.levelId)).toBe(true);
        c.apply(s.read());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
});
test('Delayed/open/packet/updateSnapshot, accumulated updates', () => {
    const original = candles(prices);
    for (const packet of [false, true]) {
        const input = { ...original, asOf: 10000, bars: original.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) }, e = new IncrementalStructureEngine({ ...input, bars: [], asOf: 0 }, pivotOptions), s = e.openDeltaSession(), c = new StructureDeltaConsumer(s.synchronize());
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            c.apply(s.read());
            expect(c.snapshot()).toEqual(referenceStructure({ ...input, asOf }, pivotOptions));
            aliases(c.snapshot());
        }
    }
    const input = { ...original, bars: original.bars.map((b, i) => i === 5 ? { ...b, closed: false } : b) }, e = new IncrementalStructureEngine(input, pivotOptions), s = e.openDeltaSession(), c = new StructureDeltaConsumer(s.synchronize());
    e.updateOpen(5, { ...input.bars[5], high: 100 }, input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(structure(input, pivotOptions));
    e.updateOpen(5, original.bars[5], input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(e.snapshot());
    aliases(c.snapshot());
    const x = new IncrementalStructureEngine({ ...original, bars: [], asOf: 0 }, pivotOptions), t = x.openDeltaSession(), d = new StructureDeltaConsumer(t.synchronize());
    for (const asOf of [180, 420, original.asOf])
        x.updateSnapshot({ ...original, asOf });
    d.apply(t.read());
    expect(d.snapshot()).toEqual(referenceStructure(original, pivotOptions));
    aliases(d.snapshot());
});
test('Canonical refs/activation/offset/timing malformed: atomic refusal', () => {
    const input = candles(prices);
    for (const mode of ['pivot', 'level', 'event', 'state', 'activation', 'eventOffset', 'stateOffset', 'time', 'duplicate'] as const) {
        const e = new IncrementalStructureEngine({ ...input, bars: [] }, pivotOptions), s = e.openDeltaSession(), c = new StructureDeltaConsumer(s.synchronize());
        e.append(input.bars, input.asOf);
        const delta = s.read(), bad = structuredClone(delta), level = bad.changes.find(c => c.kind === 'level')!, event = bad.changes.find(c => c.kind === 'event')!, state = bad.changes.find(c => c.kind === 'state' && c.value.high)!;
        if (level.kind !== 'level' || event.kind !== 'event' || state.kind !== 'state')
            throw new Error('Fixture');
        if (mode === 'pivot')
            level.value.pivotId = 'missing';
        else if (mode === 'level')
            level.value.id = 'wrong';
        else if (mode === 'event')
            event.value.pivotId = 'missing';
        else if (mode === 'state')
            state.value.highLevel = 'missing';
        else if (mode === 'activation')
            level.value.index = 999;
        else if (mode === 'eventOffset')
            event.from++;
        else if (mode === 'stateOffset')
            state.from++;
        else if (mode === 'time')
            event.value.availableAt = 0;
        else
            bad.changes.push(level);
        const old = c.snapshot(), meta = c.metadata;
        expect(() => c.apply(bad)).toThrow();
        expect(c.snapshot()).toEqual(old);
        expect(c.metadata).toEqual(meta);
        expect(() => c.apply(delta)).toThrow();
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
        aliases(c.snapshot());
    }
});
test('Continuity/overflow/reset/context/legacy normalization и mutation isolation', () => {
    const input = candles(prices), e = new IncrementalStructureEngine({ ...input, bars: [] }, pivotOptions, 1), s = e.openDeltaSession(), c = new StructureDeltaConsumer(s.synchronize());
    e.append(input.bars.slice(0, 6), input.asOf);
    const a = s.read();
    e.append(input.bars.slice(6), input.asOf);
    const b = s.read();
    expect(() => c.apply(b)).toThrow();
    c.synchronize(s.synchronize());
    expect(() => c.apply(a)).toThrow();
    c.synchronize(s.synchronize());
    const empty = s.read();
    c.apply(empty);
    expect(() => c.apply(empty)).toThrow();
    c.synchronize(s.synchronize());
    const sync = s.synchronize(), before = c.snapshot(), meta = c.metadata;
    expect(() => c.synchronize({ ...sync, context: { ...sync.context, structureOptions: { ...sync.context.structureOptions, breakComparison: 'at-least' } } })).toThrow();
    expect(c.snapshot()).toEqual(before);
    expect(c.metadata).toEqual(meta);
    c.synchronize(sync);
    expect(c.metadata.context.structureOptions.breakComparison).toBe('beyond');
    expect(() => e.updateSnapshot({ ...input, version: 'new' })).toThrow();
    e.reset({ ...input, version: 'new', tickSize: .2 }, pivotOptions, { changeLevel: 'protected' });
    expect(() => s.read()).toThrow();
    const t = e.openDeltaSession();
    c.synchronize(t.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
    aliases(c.snapshot());
    const x = new IncrementalStructureEngine({ ...input, bars: [] }, pivotOptions), tiny = x.openDeltaSession(1), d = new StructureDeltaConsumer(tiny.synchronize());
    x.append(input.bars, input.asOf);
    expect(() => tiny.read()).toThrow();
    d.synchronize(tiny.synchronize());
    expect(d.snapshot()).toEqual(x.snapshot());
    const y = new IncrementalStructureEngine({ ...input, bars: [] }, pivotOptions), u = y.openDeltaSession(), v = new StructureDeltaConsumer(u.synchronize());
    y.append(input.bars, input.asOf);
    const payload = u.read();
    v.apply(payload);
    payload.changes.length = 0;
    const detached = v.snapshot();
    detached.states[2].high!.price = 999;
    expect(v.snapshot()).toEqual(y.snapshot());
    aliases(v.snapshot());
});
test('Initial snapshot links/aliases и canonical property-order resync', () => {
    const input = candles(prices), e = new IncrementalStructureEngine(input, pivotOptions), s = e.openDeltaSession(), c = new StructureDeltaConsumer(s.synchronize());
    for (const mode of ['level', 'state', 'event', 'duplicate', 'missingState'] as const) {
        const sync = s.synchronize(), bad = structuredClone(sync), old = c.snapshot(), meta = c.metadata;
        if (mode === 'level')
            bad.levels[0].pivotId = 'missing';
        else if (mode === 'state')
            bad.states.find(s => s.high)!.high = 'missing';
        else if (mode === 'event')
            bad.events[0].id = 'bad';
        else if (mode === 'duplicate')
            bad.pivots.push(bad.pivots[0]);
        else
            bad.states.pop();
        expect(() => c.synchronize(bad)).toThrow();
        expect(c.snapshot()).toEqual(old);
        expect(c.metadata).toEqual(meta);
        c.synchronize(sync);
        aliases(c.snapshot());
    }
    const sync = s.synchronize(), o = sync.context.structureOptions;
    c.synchronize({ ...sync, context: { ...sync.context, pivotOptions: { equalPolicy: 'reject', scale: 'swing', right: 1, left: 1 }, structureOptions: { changeLevel: o.changeLevel, breakComparison: o.breakComparison, breakTicks: o.breakTicks, equalToleranceTicks: o.equalToleranceTicks } } });
    c.apply(s.read());
    expect(c.snapshot()).toEqual(e.snapshot());
    aliases(c.snapshot());
});
