import { expect, test } from 'bun:test';
import { IncrementalFvgEngine, FvgDeltaConsumer, fairValueGaps } from '../src/trading-intelligence/smc';
import type { SmcInput, DisplacementOptions } from '../src/trading-intelligence/smc';
import { referenceFvg } from './helpers/fvg-reference';
import { candles, lifecycle, mirror } from './fixtures/ifvg/golden';
import { imbalanceInput } from './fixtures/imbalance/performance';
function prefixes(input: SmcInput, impulse?: DisplacementOptions) {
    const e = new IncrementalFvgEngine({ ...input, bars: [] }, 1, impulse), s = e.openDeltaSession(), initial = s.synchronize(), c = new FvgDeltaConsumer(initial);
    const old: {
        value: ReturnType<typeof e.snapshot>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        const delta = s.read();
        c.apply(delta);
        const part = { ...input, bars: input.bars.slice(0, n) }, result = c.snapshot();
        expect(result).toEqual(e.snapshot());
        expect(result).toEqual(fairValueGaps(part, 1, impulse));
        expect(result).toEqual(referenceFvg(part, 1, impulse));
        expect(c.metadata.processedBars).toBe(e.processedBars);
        for (const x of old)
            expect(JSON.stringify(x.value)).toBe(x.json);
        old.push({ value: result, json: JSON.stringify(result) });
    }
}
test('Delta каждого префикса: displacement on/off, mirrors, terminal, initial sync nonempty', () => {
    for (const input of [lifecycle, mirror(lifecycle), imbalanceInput(40, 'ordinary').input])
        for (const p of [undefined, { period: 1, bodyRatio: .1, atrMultiple: .1 }, { period: 3, bodyRatio: .1, atrMultiple: .1 }, { period: 14, bodyRatio: .1, atrMultiple: .1 }])
            prefixes(input, p);
    const e = new IncrementalFvgEngine(lifecycle), s = e.openDeltaSession(), c = new FvgDeltaConsumer(s.synchronize());
    c.apply(s.read());
    expect(c.snapshot()).toEqual(referenceFvg(lifecycle));
});
test('Advance/open/snapshot/packet/delayed, пустые delta, metadata и накопленный пакет', () => {
    for (const packet of [false, true]) {
        const input = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) };
        const e = new IncrementalFvgEngine({ ...input, bars: [], asOf: 0 }), s = e.openDeltaSession(), c = new FvgDeltaConsumer(s.synchronize());
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            c.apply(s.read());
            expect(c.snapshot()).toEqual(referenceFvg({ ...input, asOf }));
            expect(c.metadata.asOf).toBe(asOf);
        }
    }
    const input = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) }, e = new IncrementalFvgEngine(input), s = e.openDeltaSession(), c = new FvgDeltaConsumer(s.synchronize());
    e.updateOpen(3, { ...input.bars[3], high: 100 }, input.asOf);
    expect(s.read().changes).toEqual([]);
    // Пустой пакет тоже имеет sequence; consumer обязан получить его.
    c.synchronize(s.synchronize());
    e.updateOpen(3, lifecycle.bars[3], input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(referenceFvg(lifecycle));
    e.updateSnapshot(lifecycle);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(e.snapshot());
    const x = new IncrementalFvgEngine({ ...lifecycle, bars: [], asOf: 0 }), t = x.openDeltaSession(), d = new FvgDeltaConsumer(t.synchronize());
    for (const asOf of [180, 300, lifecycle.asOf]) {
        x.updateSnapshot({ ...lifecycle, asOf });
        d.apply(t.read());
        expect(d.snapshot()).toEqual(referenceFvg({ ...lifecycle, asOf }));
    }
});
test('Контроль duplicate/missing/reordered/stale, resync, context и атомарный отказ', () => {
    for (const mode of ['duplicate', 'missing', 'reorder', 'context', 'offset'] as const) {
        const e = new IncrementalFvgEngine({ ...lifecycle, bars: [] }), s = e.openDeltaSession(), c = new FvgDeltaConsumer(s.synchronize());
        e.append(lifecycle.bars.slice(0, 3), lifecycle.asOf);
        const a = s.read();
        e.append(lifecycle.bars.slice(3, 4), lifecycle.asOf);
        const b = s.read();
        if (mode === 'duplicate') {
            c.apply(a);
            expect(() => c.apply(a)).toThrow();
        }
        else if (mode === 'missing' || mode === 'reorder')
            expect(() => c.apply(b)).toThrow();
        else if (mode === 'context')
            expect(() => c.apply({ ...a, context: { ...a.context, tickSize: .2 } })).toThrow();
        else {
            c.apply(a);
            const old = c.snapshot();
            const bad = structuredClone(b);
            bad.changes.push({ kind: 'append', zoneId: 'missing', from: 0, transition: lifecycle.bars[0] as never });
            expect(() => c.apply(bad)).toThrow();
            expect(c.snapshot()).toEqual(old);
        }
        expect(() => c.apply(a)).toThrow();
        const sync = s.synchronize();
        c.synchronize(sync);
        expect(c.snapshot()).toEqual(e.snapshot());
        expect(() => c.synchronize(sync)).toThrow();
        expect(() => c.apply(b)).toThrow();
    }
});
test('Bounded unread backlog, reset/revision/смена фильтра, один handle и mutation isolation', () => {
    const e = new IncrementalFvgEngine({ ...lifecycle, bars: [] }), s = e.openDeltaSession(1), initial = s.synchronize(), c = new FvgDeltaConsumer(initial);
    e.append(lifecycle.bars, lifecycle.asOf);
    expect(() => s.read()).toThrow();
    c.synchronize(s.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
    expect(() => e.updateSnapshot({ ...lifecycle, version: 'v2' })).toThrow();
    c.apply(s.read());
    e.reset({ ...lifecycle, version: 'v2' }, 1, { period: 1, bodyRatio: .1, atrMultiple: .1 });
    expect(() => s.read()).toThrow();
    expect(() => s.synchronize()).toThrow();
    const next = e.openDeltaSession(), sync = next.synchronize();
    c.synchronize(sync);
    expect(c.snapshot()).toEqual(e.snapshot());
    const newer = e.openDeltaSession();
    expect(() => next.read()).toThrow();
    expect(() => newer.read()).toThrow();
    newer.close();
    expect(() => newer.synchronize()).toThrow();
    expect(() => e.openDeltaSession(0)).toThrow();
    const x = new IncrementalFvgEngine({ ...lifecycle, bars: [] }), t = x.openDeltaSession(), d = new FvgDeltaConsumer(t.synchronize());
    x.append(lifecycle.bars.slice(0, 3), lifecycle.asOf);
    const delta = t.read(), copy = structuredClone(delta);
    d.apply(delta);
    if (delta.changes[0].kind === 'create')
        delta.changes[0].zone.high = 999;
    expect(d.snapshot()).toEqual(x.snapshot());
    const detached = d.snapshot();
    detached[0].low = -999;
    expect(d.snapshot()).toEqual(x.snapshot());
    x.append(lifecycle.bars.slice(3), lifecycle.asOf);
    const changes = t.read();
    d.apply(changes);
    expect(d.snapshot()).toEqual(x.snapshot());
    expect(copy.changes[0].kind === 'create' && copy.changes[0].zone.transitions).toHaveLength(1);
    e.reset(lifecycle, 1, null);
    expect(e.snapshot()).toEqual(referenceFvg(lifecycle));
});
test('Версия протокола, отложенный старый пакет после reset, detached initial/header и retirement', () => {
    const e = new IncrementalFvgEngine(lifecycle), s = e.openDeltaSession(), sync = s.synchronize(), c = new FvgDeltaConsumer(sync);
    sync.zones[0].high = 999;
    sync.context.symbol = 'mutated';
    expect(c.snapshot()).toEqual(e.snapshot());
    const meta = c.metadata;
    meta.context.version = 'mutated';
    expect(c.metadata.context.version).toBe(lifecycle.version);
    const old = s.read();
    e.reset({ ...lifecycle, version: 'revision' });
    const next = e.openDeltaSession(), fresh = next.synchronize();
    c.synchronize(fresh);
    expect(() => c.synchronize({ ...sync, context: { ...fresh.context } })).toThrow();
    expect(() => c.apply(old)).toThrow();
    c.synchronize(next.synchronize());
    const bad = next.read();
    expect(() => c.apply({ ...bad, apiVersion: 2 as never })).toThrow();
    c.synchronize(next.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
});
test('Synchronize сохраняет context сессии независимо от generation и порядка полей', () => {
    const impulse = { period: 1, bodyRatio: .1, atrMultiple: .1 };
    const engine = new IncrementalFvgEngine(lifecycle, 1, impulse);
    const session = engine.openDeltaSession(), initial = session.synchronize();
    const consumer = new FvgDeltaConsumer(initial);
    const resync = session.synchronize();
    const beforeMetadata = consumer.metadata, beforeResult = consumer.snapshot();
    for (const change of [{ symbol: 'other' }, { timeframe: '5m' }, { version: 'v2' }, { tickSize: .2 }, { minTicks: 2 }, { displacement: null }, { displacement: { ...impulse, period: 3 } }]) {
        expect(() => consumer.synchronize({ ...resync, context: { ...resync.context, ...change }, zones: [] })).toThrow('Session context cannot change');
        expect(consumer.metadata).toEqual(beforeMetadata);
        expect(consumer.snapshot()).toEqual(beforeResult);
    }
    const p = resync.context;
    const reordered = { displacement: { atrMultiple: .1, bodyRatio: .1, period: 1 }, minTicks: p.minTicks, tickSize: p.tickSize, version: p.version, timeframe: p.timeframe, symbol: p.symbol };
    consumer.synchronize({ ...resync, context: reordered });
    expect(consumer.metadata.generation).toBe(resync.generation);
    expect(consumer.snapshot()).toEqual(engine.snapshot());
    consumer.apply(session.read());
    consumer.synchronize(session.synchronize());
    expect(consumer.snapshot()).toEqual(engine.snapshot());
    engine.reset({ ...lifecycle, version: 'legitimate-revision', tickSize: .2 }, 2, null);
    const next = engine.openDeltaSession(), fresh = next.synchronize();
    consumer.synchronize(fresh);
    expect(consumer.metadata).toEqual({ apiVersion: fresh.apiVersion, sessionId: fresh.sessionId, generation: fresh.generation, sequence: fresh.sequence, context: fresh.context, processedBars: fresh.processedBars, asOf: fresh.asOf });
    expect(consumer.snapshot()).toEqual(engine.snapshot());
    consumer.apply(next.read());
});
