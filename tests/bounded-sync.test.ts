import { test, expect } from 'bun:test';
import { BoundedSyncProducer, pilotSyncBudgets } from '../src/trading-intelligence/smc/bounded-sync';
import { IncrementalFvgEngine, IncrementalLiquidityEngine, FvgDeltaConsumer, LiquidityDeltaConsumer, fairValueGaps, liquidity } from '../src/trading-intelligence/smc';
import { assertGraphEqual } from '../scripts/helpers/memory-audit';
import { TestSyncAssembler, assembleSync } from './helpers/bounded-sync-assembler';
import { workload } from '../scripts/helpers/memory-workloads';
import { referenceFvg } from './helpers/fvg-reference';
import { referenceLiquidity } from './helpers/liquidity-reference';
import { lifecycle, expansion, reflected } from './fixtures/liquidity/golden';
const checkpoint = { schema: 'pricesketch-bounded-sync' as const, version: 1 as const, adapter: 'fvg' as const, context: { symbol: 'X', tickSize: .1, parameters: undefined }, engineId: 'engine', sessionId: 'session', generation: 1, sequence: 0 as const, processedBars: 1, asOf: 60 };
const tiny = { chunkNodes: 1, chunkEdges: 2, chunkUtf8: 8192, chunkBytes: 16384 };
const clean = (p: BoundedSyncProducer) => expect(p.diagnostics).toEqual({ sourceAttached: false, iteratorAttached: false, traversalNodes: 0, outstanding: false });

test('Bounded graph: tiny chunks, aliases, cycles, undefined, sparse arrays and special numbers', () => {
    const a = { id: 'один🙂', value: undefined }, graph: any = { a, b: a, special: [NaN, Infinity, -Infinity, -0, undefined, , 1] }; graph.self = graph;
    const p = new BoundedSyncProducer(checkpoint, () => graph, tiny);
    const result = assembleSync(p); assertGraphEqual(graph, result); expect(p.status).toBe('done'); clean(p);
    expect(() => p.pull()).toThrow();
});
test('Deterministic offsets/hash are independent of chunk boundaries; detached chunks and backpressure', () => {
    const value = { a: Array.from({ length: 12 }, (_, i) => ({ id: `id${i}`, v: i })) };
    const run = (options: any) => {
        const p = new BoundedSyncProducer(checkpoint, () => value, options), records: any[] = [], assembler = new TestSyncAssembler(p.checkpoint); let hash = '';
        while (p.status === 'open') {
            const c = p.pull(); expect(() => p.pull()).toThrow('backpressure'); expect(() => p.acknowledge(c.sequence + 1)).toThrow();
            expect(c.cost.nodes).toBeLessThanOrEqual(p.budgets.chunkNodes); expect(c.cost.edges).toBeLessThanOrEqual(p.budgets.chunkEdges);
            expect(c.cost.estimatedBytes).toBeLessThanOrEqual(p.budgets.chunkBytes); expect(c.cost.utf8).toBeLessThanOrEqual(p.budgets.chunkUtf8);
            assembler.apply(c); records.push(...c.records); hash = c.integrity; p.acknowledge(c.sequence);
            c.totals.nodes = -1; // Producer не удерживает mutable envelope, его счётчики отделены.
        }
        assertGraphEqual(value, assembler.result()); clean(p); return { records, hash };
    };
    expect(run(tiny)).toEqual(run({}));
    const p = new BoundedSyncProducer(checkpoint, () => value); const c = p.pull(), a = new TestSyncAssembler(p.checkpoint);
    c.records[0].kind = 'root'; expect(() => a.apply(c)).toThrow(); p.cancel(); clean(p);
});
test('Budgets refuse before publication; total nodes/edges/UTF8/bytes/chunks/depth/time and max value', async () => {
    for (const [options, value] of [
        [{ maxValueUtf8: 16 }, { v: '🙂'.repeat(5) }], [{ totalNodes: 1 }, { child: {} }], [{ totalEdges: 1 }, { a: 1, b: 2 }],
        [{ totalUtf8: 2 }, { a: 'abc' }], [{ totalBytes: 1100 }, { a: 1 }], [{ chunks: 1, ...tiny }, [1, 2, 3, 4, 5]],
        [{ depth: 1 }, { a: { b: {} } }], [{ chunkBytes: 1030 }, { a: 1 }],
    ] as const) {
        const p = new BoundedSyncProducer(checkpoint, () => value, options);
        expect(() => assembleSync(p)).toThrow('SYNC_BUDGET'); expect(p.status).toBe('refused'); clean(p);
    }
    const p = new BoundedSyncProducer(checkpoint, () => ({}), { elapsedMs: 1 });
    await new Promise(r => setTimeout(r, 5)); expect(p.status).toBe('refused'); clean(p);
    for (const bad of [null, [], { chunks: 0 }, { depth: NaN }, { chunkBytes: Infinity }, { totalNodes: pilotSyncBudgets.totalNodes + 1 }, { unknown: 1 }]) expect(() => new BoundedSyncProducer(checkpoint, () => ({}), bad as any)).toThrow();
});
for (const adapter of ['fvg', 'liquidity'] as const) test(`${adapter}: prefix/batch/reference, mirrors, availability, exact previous Delta payload`, () => {
    const fixtures = adapter === 'liquidity' ? [lifecycle, expansion, reflected(lifecycle)] : [workload('fvg', 20, 'ordinary').input, reflected(workload('fvg', 20, 'ordinary').input)];
    for (const source of fixtures) for (const delayed of [false, true]) for (let n = 0; n <= source.bars.length; n++) {
        const input = { ...source, asOf: delayed ? source.asOf - 60 : source.asOf, bars: source.bars.slice(0, n).map((b, i) => delayed ? { ...b, availableAt: source.asOf, closed: i !== n - 1 } : b) };
        const options = { pivots: [{ left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const }], minDistanceBars: 1 };
        const e: any = adapter === 'fvg' ? new IncrementalFvgEngine(input) : new IncrementalLiquidityEngine(input, options);
        const old = e.openDeltaSession().synchronize(), producer = e.openBoundedSync(tiny), assembled = assembleSync(producer);
        old.sessionId = producer.checkpoint.sessionId; old.generation = producer.checkpoint.generation;
        assertGraphEqual(old, assembled);
        const consumer: any = adapter === 'fvg' ? new FvgDeltaConsumer(assembled) : new LiquidityDeltaConsumer(assembled);
        assertGraphEqual(e.snapshot(), consumer.snapshot());
        expect(consumer.snapshot()).toEqual(adapter === 'fvg' ? fairValueGaps(input) : liquidity(input, options));
        expect(consumer.snapshot()).toEqual(adapter === 'fvg' ? referenceFvg(input) : referenceLiquidity(input, options));
        clean(producer);
    }
});
for (const adapter of ['fvg', 'liquidity'] as const) test(`${adapter}: lazy source, no snapshot/sync/pack, mutations invalidate and cancelled handles detach`, () => {
    const { input, command } = workload(adapter, 30, 'ordinary');
    const e: any = adapter === 'fvg' ? new IncrementalFvgEngine(input) : new IncrementalLiquidityEngine(input, command.options);
    e.snapshot = () => { throw new Error('Full snapshot forbidden'); }; e.openDeltaSession = () => { throw new Error('Delta synchronize forbidden'); };
    for (const mutate of [() => e.append([], input.asOf), () => e.advance(input.asOf + 1), () => e.updateSnapshot({ ...input, asOf: input.asOf + 1 }), () => e.reset(input)]) {
        e.reset(input); const p = e.openBoundedSync(tiny); expect(p.diagnostics.iteratorAttached).toBe(false); p.pull(); mutate(); expect(p.status).toBe('invalidated'); clean(p); expect(() => p.pull()).toThrow();
    }
    e.reset(input); const p = e.openBoundedSync(tiny); p.pull();
    expect(() => e.openBoundedSync({ chunks: 0 })).toThrow(); expect(p.status).toBe('open');
    const next = e.openBoundedSync(tiny); expect(p.status).toBe('invalidated'); clean(p); next.cancel(); next.close(); clean(next); expect(e.boundedSync.active).toBeUndefined();
    const open = { ...input, bars: input.bars.map((b, i) => i === 0 ? { ...b, closed: false } : b) };
    e.reset(open); const q = e.openBoundedSync(tiny); q.pull(); e.updateOpen(0, input.bars[0], input.asOf); expect(q.status).toBe('invalidated'); clean(q);
    const done = e.openBoundedSync(); assembleSync(done); clean(done);
});

test('Exact cumulative boundaries and max individual UTF8 value', () => {
    const collect = (options: any, value: any) => {
        const p = new BoundedSyncProducer(checkpoint, () => value, options); let last: any;
        while (p.status === 'open') { last = p.pull(); p.acknowledge(last.sequence); } clean(p); return last;
    };
    const value = { x: 'é' }, last = collect({}, value);
    const exact = { totalNodes: last.totals.nodes, totalEdges: last.totals.edges, totalUtf8: last.totals.utf8, totalBytes: last.totals.estimatedBytes, chunks: last.totals.chunks };
    expect(collect(exact, value).totals).toEqual(last.totals);
    for (const key of ['totalNodes', 'totalEdges', 'totalUtf8', 'totalBytes', 'chunks']) {
        expect(() => collect({ ...exact, [key]: exact[key as keyof typeof exact] - 1 }, value)).toThrow();
    }
    collect({ maxValueUtf8: 32 }, { text: 'é'.repeat(16) });
    expect(() => collect({ maxValueUtf8: 32 }, { text: 'é'.repeat(17) })).toThrow('individual value');
});
test('Lazy array/view traversal does not enumerate the full collection; cancellation returns iterators', async () => {
    const { SyncArrayView } = await import('../src/trading-intelligence/smc/bounded-sync');
    let opened = 0, returned = 0, yielded = 0;
    const view = new SyncArrayView(100000, function* () { opened++; try { for (let i = 0; i < 100000; i++) { yielded++; yield { x: i }; } } finally { returned++; } });
    const p = new BoundedSyncProducer(checkpoint, () => view, tiny);
    expect(opened).toBe(0); p.pull(); expect(opened).toBe(1); expect(yielded).toBeLessThan(3);
    p.cancel(); expect(returned).toBe(1); clean(p);
    const array = new Proxy([{ x: 1 }, { x: 2 }], { ownKeys() { throw new Error('Full array keys forbidden'); } });
    assertGraphEqual([{ x: 1 }, { x: 2 }], assembleSync(new BoundedSyncProducer(checkpoint, () => array, tiny)));
});
test('Displacement filtering, batch availability and canonical tick/version contexts remain exact', () => {
    const source = workload('fvg', 40, 'ordinary').input;
    for (const period of [1, 3, 14]) for (const tickSize of [.01, .1]) {
        const impulse = { period, bodyRatio: .2, atrMultiple: .2 };
        for (let n = 0; n <= source.bars.length; n++) {
            const input = { ...source, version: `revision-${tickSize}`, tickSize, bars: source.bars.slice(0, n).map(b => ({ ...b, availableAt: source.asOf })) };
            const e = new IncrementalFvgEngine(input, 1, impulse), producer = e.openBoundedSync(tiny), result = new FvgDeltaConsumer(assembleSync(producer)).snapshot();
            expect(result).toEqual(fairValueGaps(input, 1, impulse)); expect(result).toEqual(referenceFvg(input, 1, impulse));
            expect(producer.checkpoint.context.tickSize).toBe(tickSize); expect(producer.checkpoint.context.version).toBe(input.version);
        }
    }
});
test('Header identity is bounded before allocation; context isolation and declined mutation preserve checkpoint', () => {
    expect(() => new BoundedSyncProducer({ ...checkpoint, sessionId: 'a'.repeat(65) }, () => null)).toThrow('identity');
    const context = { nested: { value: 1 } }, p = new BoundedSyncProducer({ ...checkpoint, context }, () => null);
    context.nested.value = 2; expect(p.checkpoint.context.nested.value).toBe(1); expect(Object.isFrozen(p.checkpoint.context.nested)).toBe(true); p.cancel();
    const { input } = workload('fvg', 10, 'ordinary'), e = new IncrementalFvgEngine(input), q = e.openBoundedSync(tiny);
    const c = q.pull(); expect(() => e.append([{ ...input.bars[0], high: -Infinity }], input.asOf)).toThrow(); expect(q.status).toBe('open'); q.acknowledge(c.sequence); while (q.status === 'open') { const next = q.pull(); q.acknowledge(next.sequence); } clean(q);
});
test('Array allocation limits and canonical container boundaries', async () => {
    const { SyncArrayView, SyncIntegrity } = await import('../src/trading-intelligence/smc/bounded-sync');
    for (const value of [new Array(500001), [new Array(300000), new Array(300000)], ...[-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1].map(n => new SyncArrayView(n, function* () {}))]) {
        const p = new BoundedSyncProducer(checkpoint, () => value);
        expect(() => assembleSync(p)).toThrow('array allocation'); clean(p);
    }
    const a = new SyncIntegrity({ ...checkpoint, context: { a: { b: 1 }, c: 2 } });
    const b = new SyncIntegrity({ ...checkpoint, context: { a: { b: 1, c: 2 } } });
    expect(a.value).not.toBe(b.value);
});
