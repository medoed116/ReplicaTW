import { expect, test } from 'bun:test';
import { isDeepStrictEqual } from 'node:util';
import { IncrementalLiquidityEngine, LiquidityDeltaConsumer, liquidity } from '../src/trading-intelligence/smc';
import type { LiquidityResult, LiquidityOptions, LiquidityStats, SmcInput, Pivot, LiquidityDeltaUpdate } from '../src/trading-intelligence/smc';
import { referenceLiquidity } from './helpers/liquidity-reference';
import { bars, lifecycle, expansion, reflected, highSeed, tickIdentity, expectedLifecycle, expectedGroup } from './fixtures/liquidity/golden';
import { performanceInput } from './fixtures/liquidity/performance';
const pivot = { left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const }, base = { pivots: [pivot] };
const wire = <T>(x: T): T => JSON.parse(JSON.stringify(x));
function aliases(r: LiquidityResult) { const ps = new Map<string, Pivot>(), es = new Map(r.events.map(e => [e.id, e])); for (const z of r.zones) {
    for (const g of z.geometries)
        for (const p of g.addedPivots) {
            if (ps.has(p.id))
                expect(p).toBe(ps.get(p.id));
            else
                ps.set(p.id, p);
        }
    for (const e of z.history)
        expect(e).toBe(es.get(e.id));
} }
function prefixes(input: SmcInput, options: LiquidityOptions = base) {
    const stats = {} as LiquidityStats, e = new IncrementalLiquidityEngine({ ...input, bars: [] }, options, stats), s = e.openDeltaSession(), c = new LiquidityDeltaConsumer(wire(s.synchronize())), saved: {
        r: LiquidityResult;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        c.apply(wire(s.read()));
        const part = { ...input, bars: input.bars.slice(0, n) }, r = c.snapshot(), batchStats = {} as LiquidityStats;
        expect(isDeepStrictEqual(r, e.snapshot())).toBe(true);
        expect(r).toEqual(liquidity(part, options, batchStats));
        expect(stats).toEqual(batchStats);
        expect(r).toEqual(referenceLiquidity(part, options));
        aliases(r);
        for (const x of saved)
            expect(JSON.stringify(x.r)).toBe(x.json);
        saved.push({ r, json: JSON.stringify(r) });
    }
    return c.snapshot();
}
test('Liquidity delta: every prefix/reference, streams, ticks/percent/ATR1/3/14 and mirrors', () => {
    for (const input of [lifecycle, expansion, performanceInput(35, 'ordinary').input])
        for (const data of [input, reflected(input)])
            for (const tolerance of [{ mode: 'ticks' as const, value: 1 }, { mode: 'percent' as const, value: 2 }, ...[1, 3, 14].map(atrPeriod => ({ mode: 'atr' as const, value: .1, atrPeriod }))])
                for (const pivots of [[pivot], [pivot, { ...pivot, scale: 'internal' as const, left: 2, right: 1 }]])
                    prefixes(data, { pivots, tolerance });
    const z = prefixes(lifecycle).zones.find(z => z.originIndex === 1 && z.side === 'BSL')!;
    expect(z.history.map(e => [e.kind, e.index, e.state, e.overlap, e.gap])).toEqual(expectedLifecycle);
    const group = prefixes(expansion, { ...base, penetrationTicks: 100, runTicks: 100 }).zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(group.geometries.map(g => ({ index: g.index, low: g.low, high: g.high, mean: g.referencePrice, count: g.memberCount, added: g.addedPivots.map(p => p.index) }))).toEqual(expectedGroup);
});
test('Expansion, exact/relative equality, sealing, reset, expiry, epsilon and tick contexts', () => {
    const reset = bars([...highSeed, [9, 10.1, 8, 9], [9, 10.1, 8, 9], [8, 9, 7, 8], [9, 10.1, 8, 9]]), exact = structuredClone(expansion);
    exact.bars[3].high = 10;
    exact.bars[5].high = 10;
    for (const input of [reset, exact, expansion])
        for (const data of [input, reflected(input)])
            for (const options of [{ ...base, reactivateAfterSweepBars: 1 }, { ...base, reactivateAfterSweepBars: 1, maxAgeBars: 2 }, { ...base, maxGroupAgeBars: 2, maxDistanceBars: 2, tolerance: { mode: 'ticks' as const, value: 2 } }, { ...base, runComparison: 'beyond' as const, penetrationTicks: 100, runTicks: 100 }])
                prefixes(data, options);
    for (const tickSize of [.1, .2, 1e-8])
        prefixes({ ...tickIdentity, tickSize });
    const edge = structuredClone(expansion);
    edge.bars[5].high = 10.1 + 5e-11;
    prefixes(edge);
    prefixes(bars(Array(18).fill([10, 10, 10, 10])), { ...base, tolerance: { mode: 'atr', value: 1, atrPeriod: 3 } });
});
test('Initial sync/JSON: unique registry/events, alias identity, undefined and empty', () => {
    for (const input of [bars([]), lifecycle, expansion]) {
        const e = new IncrementalLiquidityEngine(input, base), s = e.openDeltaSession(), v = s.synchronize(), c = new LiquidityDeltaConsumer(wire(v));
        expect(isDeepStrictEqual(c.snapshot(), e.snapshot())).toBe(true);
        aliases(c.snapshot());
        expect(new Set(v.pivots.map(p => p.id)).size).toBe(v.pivots.length);
        expect(new Set(v.events.map(p => p.id)).size).toBe(v.events.length);
        expect(v.zones.every(z => !('history' in z) && z.geometries.every(g => !('addedPivots' in g)))).toBe(true);
        c.apply(s.read());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
});
test('Delayed/open/packet, advance, snapshot-update, revisions/reset and detached payload', () => {
    for (const packet of [false, true]) {
        const input = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) }, e = new IncrementalLiquidityEngine({ ...input, bars: [], asOf: 0 }, base), s = e.openDeltaSession(), c = new LiquidityDeltaConsumer(s.synchronize());
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            c.apply(s.read());
            expect(c.snapshot()).toEqual(referenceLiquidity({ ...input, asOf }, base));
            aliases(c.snapshot());
        }
    }
    const input = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) }, e = new IncrementalLiquidityEngine(input, base), s = e.openDeltaSession(), c = new LiquidityDeltaConsumer(s.synchronize()), old = c.snapshot(), json = JSON.stringify(old);
    e.updateOpen(3, { ...input.bars[3], high: 100 }, input.asOf);
    const empty = s.read();
    expect(empty.changes).toEqual([]);
    c.apply(empty);
    e.updateOpen(3, lifecycle.bars[3], input.asOf);
    const d = s.read();
    c.apply(d);
    expect(c.snapshot()).toEqual(e.snapshot());
    (d.changes.find(x => x.kind === 'event') as any).value.state = 'corrupt';
    expect(c.snapshot()).toEqual(e.snapshot());
    expect(JSON.stringify(old)).toBe(json);
    expect(() => e.updateSnapshot({ ...lifecycle, version: 'v2' })).toThrow();
    expect(() => e.updateSnapshot({ ...lifecycle, tickSize: .2 })).toThrow();
    expect(() => e.updateSnapshot({ ...lifecycle, bars: lifecycle.bars.map((b, i) => i ? b : { ...b, high: 99 }) })).toThrow();
    e.reset({ ...lifecycle, version: 'v2', tickSize: .2 }, { ...base, tolerance: { mode: 'atr', value: .1, atrPeriod: 3 } });
    expect(() => s.read()).toThrow();
    const next = e.openDeltaSession();
    c.synchronize(next.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
    const x = new IncrementalLiquidityEngine({ ...lifecycle, bars: [], asOf: 0 }, base), t = x.openDeltaSession(), consumer = new LiquidityDeltaConsumer(t.synchronize());
    for (const asOf of [180, 300, lifecycle.asOf])
        x.updateSnapshot({ ...lifecycle, asOf });
    consumer.apply(t.read());
    expect(consumer.snapshot()).toEqual(x.snapshot());
});
function fixture() { const e = new IncrementalLiquidityEngine({ ...expansion, bars: [] }, { ...base, penetrationTicks: 100, runTicks: 100 }), s = e.openDeltaSession(), sync = s.synchronize(), c = new LiquidityDeltaConsumer(sync); e.append(expansion.bars, expansion.asOf); return { e, s, sync, c, d: s.read() }; }
test('Atomic preflight: malformed references, canonical IDs, offsets, revisions/counts and times', () => {
    const mutations: ((d: LiquidityDeltaUpdate) => void)[] = [
        d => (d.changes.find(x => x.kind === 'pivot') as any).value.id += 'bad',
        d => (d.changes.find(x => x.kind === 'pivot') as any).value.confirmationIndex = 0,
        d => (d.changes.find(x => x.kind === 'zone') as any).value.originPivotId = 'missing',
        d => (d.changes.find(x => x.kind === 'zone') as any).from++,
        d => (d.changes.find(x => x.kind === 'geometry') as any).value.memberCount++,
        d => (d.changes.find(x => x.kind === 'geometry') as any).value.revision++,
        d => (d.changes.find(x => x.kind === 'geometry') as any).value.addedPivotIds = ['missing'],
        d => (d.changes.find(x => x.kind === 'geometry') as any).value.referencePrice += 1,
        d => (d.changes.find(x => x.kind === 'activation') as any).value.previousId = 'missing',
        d => (d.changes.find(x => x.kind === 'activation') as any).value.reason = 'reset',
        d => (d.changes.find(x => x.kind === 'activation') as any).value.geometryId = 'missing',
        d => (d.changes.find(x => x.kind === 'event') as any).historyFrom++,
        d => (d.changes.find(x => x.kind === 'event') as any).value.levelId = 'missing',
        d => (d.changes.find(x => x.kind === 'event') as any).value.geometryId = 'missing',
        d => (d.changes.find(x => x.kind === 'event') as any).value.availableAt = d.asOf + 1,
        d => (d.changes.find(x => x.kind === 'event') as any).value.state = 'invalidated',
        d => (d.changes.find(x => x.kind === 'event') as any).value.overlap = 'yes',
        d => { const ev = d.changes.find(x => x.kind === 'event') as any; ev.value.zoneId = (d.changes.filter(x => x.kind === 'zone').at(-1) as any).value.id; },
        d => d.changes.push({ ...structuredClone(d.changes[0]) }),
    ];
    for (const mutate of mutations) {
        const { c, d, s, e } = fixture(), before = c.snapshot(), meta = c.metadata;
        mutate(d);
        expect(() => c.apply(d)).toThrow();
        expect(c.snapshot()).toEqual(before);
        expect(c.metadata).toEqual(meta);
        expect(() => c.apply(s.read())).toThrow();
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
    // Отказ с уже существующими коллекциями не должен менять их хвосты.
    const { c, d, e, s } = fixture();
    c.apply(d);
    const before = c.snapshot(), meta = c.metadata;
    e.append([{ ...expansion.bars.at(-1)!, time: 420, closeTime: 480, availableAt: 480 }], 480);
    const bad = s.read();
    bad.changes.push({ kind: 'event', from: 0, historyFrom: 0, value: { ...before.events[0] } });
    expect(() => c.apply(bad)).toThrow();
    expect(c.snapshot()).toEqual(before);
    expect(c.metadata).toEqual(meta);
});
test('Continuity, context invariance, equivalent property order, resync and weighted overflow', () => {
    for (const mode of ['duplicate', 'missing', 'reordered', 'context']) {
        const { c, d, s, e } = fixture(), before = c.snapshot(), meta = c.metadata;
        if (mode === 'duplicate') {
            c.apply(d);
            const done = c.snapshot(), m = c.metadata;
            expect(() => c.apply(d)).toThrow();
            expect(c.snapshot()).toEqual(done);
            expect(c.metadata).toEqual(m);
        }
        else {
            if (mode === 'missing')
                d.sequence++;
            if (mode === 'reordered')
                d.sequence = 0;
            if (mode === 'context')
                d.context.tickSize = .2;
            expect(() => c.apply(d)).toThrow();
            expect(c.snapshot()).toEqual(before);
            expect(c.metadata).toEqual(meta);
        }
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
    const { c, s, e } = fixture(), before = c.snapshot(), meta = c.metadata, bad = structuredClone(s.synchronize());
    bad.context.tickSize = .2;
    expect(() => c.synchronize(bad)).toThrow();
    expect(c.snapshot()).toEqual(before);
    expect(c.metadata).toEqual(meta);
    const valid = s.synchronize();
    valid.context.parameters = Object.fromEntries(Object.entries(valid.context.parameters).reverse()) as any;
    c.synchronize(valid);
    expect(c.snapshot()).toEqual(e.snapshot());
    const changed = new IncrementalLiquidityEngine({ ...expansion, tickSize: .2 }, base).openDeltaSession();
    c.synchronize(changed.synchronize());
    expect(c.metadata.context.tickSize).toBe(.2);
    const f = fixture(), tiny = f.e.openDeltaSession(1);
    tiny.synchronize();
    f.e.append([{ ...expansion.bars.at(-1)!, time: 420, closeTime: 480, availableAt: 480 }, { ...expansion.bars[5], time: 480, closeTime: 540, availableAt: 540 }, { ...expansion.bars[6], time: 540, closeTime: 600, availableAt: 600 }], 600);
    expect(() => tiny.read()).toThrow();
    new LiquidityDeltaConsumer(tiny.synchronize());
    // Начальная групповая геометрия содержит три вложенные ссылки: её вес = 4, не 1.
    const input = bars([[8, 9, 7, 8], [9, 10, 8, 9], [8, 9, 7, 8], [9, 10, 8, 9], [8, 9, 7, 8], [9, 10, 8, 9], [8, 9, 7, 8]]), opts = { ...base, minMembers: 3, penetrationTicks: 100, runTicks: 100 }, x = new IncrementalLiquidityEngine({ ...input, bars: input.bars.slice(0, 6) }, opts), j = x.openDeltaSession(15);
    j.synchronize();
    x.append(input.bars.slice(6), input.asOf);
    expect(() => j.read()).toThrow();
    const restored = new LiquidityDeltaConsumer(j.synchronize());
    expect(restored.snapshot()).toEqual(x.snapshot());
});
test('Invalid initial/resync payload leaves old result and metadata unchanged', () => {
    const { e, s, c, d } = fixture();
    c.apply(d);
    for (const corrupt of [
        (x: ReturnType<typeof s.synchronize>) => x.zones[0].geometries[0].addedPivotIds.push('unknown'),
        (x: ReturnType<typeof s.synchronize>) => x.zones[0].activations[0].previousId = 'unknown',
        (x: ReturnType<typeof s.synchronize>) => x.events[0].sourceIndex++,
    ]) {
        const before = c.snapshot(), meta = c.metadata, v = s.synchronize();
        corrupt(v);
        expect(() => c.synchronize(v)).toThrow();
        expect(c.snapshot()).toEqual(before);
        expect(c.metadata).toEqual(meta);
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
    const before = c.snapshot();
    before.events[0].kind = 'gap';
    before.zones[0].geometries[0].addedPivots[0].price = 999;
    expect(c.snapshot()).toEqual(e.snapshot());
    const w = s.synchronize();
    w.pivots[0].price = 999;
    expect(e.snapshot()).toEqual(liquidity(expansion, { ...base, penetrationTicks: 100, runTicks: 100 }));
    // Несовместимый контекст и старая сессия после законной смены также отклоняются.
    const other = new IncrementalLiquidityEngine({ ...expansion, version: 'revision-2' }, base).openDeltaSession();
    c.synchronize(other.synchronize());
    expect(() => c.synchronize(s.synchronize())).toThrow();
});
test('Weighted geometry overflow occurs before encoding/copying added pivots', async () => {
    const {createLiquidityDeltaJournal} = await import('../src/trading-intelligence/smc/liquidity-delta');
    const e = new IncrementalLiquidityEngine({...expansion,bars:[]},base), result=e.snapshot();
    const journal=createLiquidityDeltaJournal({symbol:result.symbol,timeframe:result.timeframe,version:result.version,tickSize:result.tickSize,parameters:result.parameters},()=>({processedBars:0,asOf:expansion.asOf}),()=>({pivots:[],result}),2);
    journal.session.synchronize();
    const g=liquidity(expansion,{...base,penetrationTicks:100,runTicks:100}).zones.find(z=>z.source==='group')!.geometries[0];
    expect(g.addedPivots.length).toBe(2); // Вес 1+2 превышает бюджет 2.
    Object.defineProperty(g,'low',{enumerable:true,get(){throw new Error('Must not copy overflowing geometry');}});
    expect(()=>journal.record({kind:'geometry',zoneId:'unused',from:0,value:g})).not.toThrow();
    expect(()=>journal.session.read()).toThrow('resync');
});
