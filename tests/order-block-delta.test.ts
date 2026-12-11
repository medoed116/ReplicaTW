import { expect, test } from 'bun:test';
import { IncrementalOrderBlockEngine, OrderBlockDeltaConsumer, orderBlocks, prepareOrderBlocks } from '../src/trading-intelligence/smc';
import type { SmcInput, OrderBlockOptions, OrderBlockStats } from '../src/trading-intelligence/smc';
import { referenceOrderBlocks } from './helpers/order-block-reference';
import * as g from './fixtures/order-block/golden';
import { orderBlockPerformanceInput } from './fixtures/order-block/performance';
const base: OrderBlockOptions = { structures: [{ pivot: g.obPivot }], displacement: g.obImpulse };
function prefixes(input: SmcInput, options: OrderBlockOptions) {
    const stats = {} as OrderBlockStats, e = new IncrementalOrderBlockEngine({ ...input, bars: [] }, options, stats), session = e.openDeltaSession(), consumer = new OrderBlockDeltaConsumer(JSON.parse(JSON.stringify(session.synchronize())));
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        consumer.apply(JSON.parse(JSON.stringify(session.read())));
        const value = consumer.snapshot(), expected = e.snapshot(), part = { ...input, bars: input.bars.slice(0, n) }, bs = {} as OrderBlockStats;
        expect(value).toEqual(expected);
        aliasEquality(value, expected);
        expect(value).toEqual(orderBlocks(part, options, bs));
        expect(stats).toEqual(bs);
        expect(value).toEqual(referenceOrderBlocks(prepareOrderBlocks(part, options)));
        consumer.synchronize(JSON.parse(JSON.stringify(session.synchronize())));
        aliasEquality(consumer.snapshot(), expected);
    }
    return consumer.snapshot();
}
export function aliasEquality(a: any, b: any) { const ab = new Map(), ba = new Map(); const visit = (x: any, y: any) => { if (!x || typeof x !== 'object') {
    expect(Object.is(x, y)).toBe(true);
    return;
} expect(typeof y).toBe('object'); if (ab.has(x)) {
    expect(y).toBe(ab.get(x));
    return;
} expect(ba.has(y)).toBe(false); ab.set(x, y); ba.set(y, x); expect(Object.keys(x)).toEqual(Object.keys(y)); for (const k of Object.keys(x))
    visit(x[k], y[k]); }; visit(a, b); }
test('Каждый prefix/reference: все зависимости, multi-stream/BOS/CHoCH, геометрия и mirrors', () => {
    const configs: OrderBlockOptions[] = [base, { ...base, allowChoch: true, geometry: 'body' },
        { ...base, fvg: { required: true, requireActive: true } }, { ...base, fvg: { required: true, requireActive: false } },
        { ...base, sweep: { required: true, options: { pivots: [g.obPivot] }, scales: ['swing'], sources: ['single'] } },
        { ...base, fvg: { required: true }, sweep: { required: true, options: { pivots: [g.obPivot, { ...g.obPivot, scale: 'internal' }], tolerance: { mode: 'atr', value: .1, atrPeriod: 3 } }, scales: ['internal', 'swing'], sources: ['single', 'group'] } },
        { ...base, allowChoch: true, breaker: { requireStructure: true }, structures: [{ pivot: g.obPivot }, { pivot: { ...g.obPivot, scale: 'internal' }, structure: { changeLevel: 'protected' } }] },
        { ...base, invalidation: { mode: 'wick', ticks: 1, comparison: 'beyond' }, confirmationWaitBars: 0, maxAgeBars: 2 }];
    for (const input of [g.obLifecycle, g.obDelayedFilters, g.obInactiveFvg])
        for (const data of [input, g.obMirror(input)])
            for (const options of configs)
                prefixes(data, options);
    const r = prefixes(g.obLifecycle, base), z = r.zones.find(z => z.kind === 'order-block' && z.structureEvent?.index === 6)!;
    expect(z.history.map(e => [e.index, e.state, e.depth])).toEqual(g.expectedObLifecycle.map(x => [x[0], x[1], expect.closeTo(x[2], 10)]));
    expect(r.breakerCandidates[0].history.map(e => [e.index, e.state])).toEqual([[13, 'candidate'], [14, 'confirmed']]);
});
test('Source selection/pending/expiry/epsilon, gaps, cancelled breakers', () => {
    for (const input of [g.obNoBreak(), g.obNoOpposite(), g.obGap(), g.obSeveralOpposite, g.obSeveralImpulses, g.obSeveralBreaks, g.obViolatedBeforeConfirmation, g.obBreakerCancelled, g.obBreakerExpired, g.obWickViolation, g.obExactInvalidationTick])
        for (const data of [input, g.obMirror(input)])
            for (const options of [base, { ...base, allowChoch: true, breaker: { waitBars: 1, requireStructure: true }, fvg: { required: true }, maxSourceAgeBars: 2 }])
                prefixes(data, options);
    const narrow = structuredClone(g.obLifecycle);
    narrow.bars[8].low = 12.8 + 1.5e-10;
    narrow.bars[9].low = 12.8 + .75e-10;
    prefixes(narrow, base);
    prefixes(g.obMirror(narrow), base);
    for (const tickSize of [.1, .2, 1e-8])
        prefixes({ ...g.obLifecycle, tickSize }, base);
    for (const scenario of ['many-candidates', 'sticky-contact'] as const) {
        const x = orderBlockPerformanceInput(45, scenario);
        prefixes(x.input, x.options);
    }
});
test('Open/delayed/packet/asOf, reset/revisions/options и immutable snapshots', () => {
    const options = { ...base, fvg: { required: true }, sweep: { required: true, options: { pivots: [g.obPivot] } } };
    for (const packet of [false, true]) {
        const input = { ...g.obDelayedFilters, asOf: 10000, bars: g.obDelayedFilters.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 5 ? 5000 : b.availableAt })) };
        const e = new IncrementalOrderBlockEngine({ ...input, bars: [], asOf: 0 }, options);
        e.append(input.bars.slice(0, 5), 300);
        e.append(input.bars.slice(5), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            expect(e.snapshot()).toEqual(referenceOrderBlocks(prepareOrderBlocks({ ...input, asOf }, options)));
        }
    }
    const original = g.obLifecycle, open = { ...original, bars: original.bars.map((b, i) => i === 7 ? { ...b, closed: false } : b) }, e = new IncrementalOrderBlockEngine(open, base), old = e.snapshot(), json = JSON.stringify(old);
    e.updateOpen(7, { ...open.bars[7], high: 100 }, open.asOf);
    expect(e.snapshot()).toEqual(orderBlocks(open, base));
    e.updateOpen(7, original.bars[7], open.asOf);
    expect(e.snapshot()).toEqual(orderBlocks(original, base));
    expect(JSON.stringify(old)).toBe(json);
    const revision = { ...original, version: 'v2', bars: original.bars.map((b, i) => i === 0 ? { ...b, high: 99 } : b) };
    expect(() => e.updateSnapshot(revision)).toThrow();
    expect(() => e.updateSnapshot({ ...revision, version: original.version })).toThrow();
    expect(() => e.updateSnapshot({ ...original, tickSize: .2 })).toThrow();
    expect(() => e.advance(0)).toThrow();
    for (const p of [options, {}, { ...base, geometry: 'body' as const }]) {
        e.reset(revision, p);
        expect(e.snapshot()).toEqual(orderBlocks(revision, p));
    }
    const s = new IncrementalOrderBlockEngine({ ...original, bars: [], asOf: 0 }, base);
    for (const asOf of [180, 420, original.asOf]) {
        s.updateSnapshot({ ...original, asOf });
        expect(s.snapshot()).toEqual(orderBlocks({ ...original, asOf }, base));
    }
});
function deltaFixture() { const e = new IncrementalOrderBlockEngine({ ...g.obLifecycle, bars: [] }, base), s = e.openDeltaSession(), c = new OrderBlockDeltaConsumer(s.synchronize()); e.append(g.obLifecycle.bars, g.obLifecycle.asOf); return { e, s, c, d: s.read() }; }
test('Delta continuity, atomic malformed registry/links/offsets/depth and reset/resync', () => {
    const edits = [(d: any) => d.sequence++, (d: any) => d.context.tickSize = .2, (d: any) => d.changes[0].registryFrom++, (d: any) => d.changes[0].value = -1,
        (d: any) => { const op = d.changes.find((x: any) => x.kind === 'zone'); const node = op.registry[op.value - op.registryFrom]; node.fields.find((x: any) => x[0] === 'candidateId')[1] = 'missing'; },
        (d: any) => { const op = d.changes.find((x: any) => x.kind === 'event'); const node = op.registry[op.value - op.registryFrom]; node.fields.find((x: any) => x[0] === 'depth')[1] = 2; },
        (d: any) => d.changes.find((x: any) => x.kind === 'candidate-event').from++,
        (d: any) => { const op = d.changes.find((x: any) => x.kind === 'breaker'); const node = op.registry[op.value - op.registryFrom]; node.fields.find((x: any) => x[0] === 'parentBlockId')[1] = 'missing'; }];
    for (const edit of edits) {
        const { e, s, c, d } = deltaFixture(), before = c.snapshot(), meta = c.metadata;
        edit(d);
        expect(() => c.apply(d)).toThrow();
        expect(c.snapshot()).toEqual(before);
        expect(c.metadata).toEqual(meta);
        expect(() => c.apply(s.read())).toThrow();
        c.synchronize(s.synchronize());
        aliasEquality(c.snapshot(), e.snapshot());
    }
    const { e, s, c, d } = deltaFixture();
    c.apply(d);
    const before = c.snapshot(), meta = c.metadata;
    expect(() => c.apply(d)).toThrow();
    expect(c.snapshot()).toEqual(before);
    expect(c.metadata).toEqual(meta);
    c.synchronize(s.synchronize());
    const bad = s.synchronize();
    bad.context.tickSize = .2;
    expect(() => c.synchronize(bad)).toThrow();
    expect(c.snapshot()).toEqual(before);
    e.reset({ ...g.obLifecycle, version: 'next' }, { ...base, fvg: { required: true }, sweep: { required: true, options: { pivots: [g.obPivot], tolerance: { mode: 'atr', value: .1, atrPeriod: 1 } } } });
    expect(() => s.read()).toThrow();
    const fresh = e.openDeltaSession();
    c.synchronize(JSON.parse(JSON.stringify(fresh.synchronize())));
    aliasEquality(c.snapshot(), e.snapshot());
    const tiny = e.openDeltaSession(1);
    tiny.synchronize();
    e.append(g.obLifecycle.bars.map((b, i) => ({ ...b, time: (i + 17) * 60, closeTime: (i + 18) * 60, availableAt: (i + 18) * 60 })), 2040);
    expect(() => tiny.read()).toThrow();
    c.synchronize(tiny.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
});
test('Delta payload mutation isolation and immutable published snapshots', () => {
    const { e, s, c, d } = deltaFixture();
    c.apply(d);
    const old = c.snapshot(), json = JSON.stringify(old);
    d.changes[0].registry.length = 0;
    expect(c.snapshot()).toEqual(e.snapshot());
    const sync = s.synchronize();
    c.synchronize(sync);
    sync.registry.length = 0;
    expect(c.snapshot()).toEqual(e.snapshot());
    e.advance(10000);
    c.apply(s.read());
    expect(JSON.stringify(old)).toBe(json);
    aliasEquality(c.snapshot(), e.snapshot());
});
test('Delta delayed/open/packet and canonical nested contexts',()=>{
 for(const packet of [false,true]){const input={...g.obLifecycle,asOf:10000,bars:g.obLifecycle.bars.map((b,i)=>({...b,availableAt:packet?9000:i===3?5000:b.availableAt}))},e=new IncrementalOrderBlockEngine({...input,bars:[],asOf:0},base),s=e.openDeltaSession(),c=new OrderBlockDeltaConsumer(s.synchronize());e.append(input.bars,1000);for(const asOf of [1000,4999,5000,8999,9000,10000]){e.advance(asOf);c.apply(JSON.parse(JSON.stringify(s.read())));aliasEquality(c.snapshot(),e.snapshot());}}
 const input={...g.obLifecycle,bars:g.obLifecycle.bars.map((b,i)=>i===6?{...b,closed:false}:b)},e=new IncrementalOrderBlockEngine(input,base),s=e.openDeltaSession(),c=new OrderBlockDeltaConsumer(s.synchronize());e.updateOpen(6,{...input.bars[6],high:100},input.asOf);c.apply(s.read());aliasEquality(c.snapshot(),e.snapshot());e.updateOpen(6,g.obLifecycle.bars[6],input.asOf);c.apply(s.read());aliasEquality(c.snapshot(),e.snapshot());const v=s.synchronize();v.context.parameters=Object.fromEntries(Object.entries(v.context.parameters).reverse()) as any;c.synchronize(v);aliasEquality(c.snapshot(),e.snapshot());
});
