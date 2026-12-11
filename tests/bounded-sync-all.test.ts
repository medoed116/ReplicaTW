import { test, expect } from 'bun:test';
import { adapters } from '../src/trading-intelligence/workers/adapters';
import { allAdapters, workload } from '../scripts/helpers/memory-workloads';
import { assembleSync } from './helpers/bounded-sync-assembler';
import { assertGraphEqual } from '../scripts/helpers/memory-audit';
import { referenceIfvg } from './helpers/ifvg-reference';
import { referenceBpr } from './helpers/bpr-reference';
import { referenceStructure } from './helpers/structure-reference';
import { referenceDealingRanges } from './helpers/dealing-range-reference';
import { referenceOrderBlocks } from './helpers/order-block-reference';
import { atr } from '../src/trading-intelligence/math';
import { closedPrefix } from '../src/trading-intelligence/smc/contracts';
import * as smc from '../src/trading-intelligence/smc';
const tiny = { chunkNodes: 2, chunkEdges: 8, chunkBytes: 32768, chunkUtf8: 16384 };
for (const adapter of allAdapters) test(`All bounded ${adapter}: prefixes, availability, aliases, invalidation and cleanup`, async () => {
    const fixture = workload(adapter, 22, adapter === 'bpr' ? 'formation' : 'ordinary');
    for (const delayed of [false, true]) for (let n = 0; n <= fixture.input.bars.length; n++) {
        const input = { ...fixture.input, bars: fixture.input.bars.slice(0, n).map((b, i) => delayed ? { ...b, availableAt: fixture.input.asOf, closed: i !== n - 1 } : b) };
        const e: any = adapters[adapter].create(input, fixture.command), old = e.openDeltaSession().synchronize(), p = e.openBoundedSync(tiny), r = assembleSync(p);
        old.sessionId = p.checkpoint.sessionId; old.generation = p.checkpoint.generation;
        const result = adapter === 'order-block' ? r.result : adapters[adapter].consumer(r as any).snapshot();
        if (adapter === 'order-block') {
            expect(r.projection).toBe('order-block-graph-v1'); assertGraphEqual(adapters[adapter].consumer(old).snapshot(), result);
        } else assertGraphEqual(old, r);
        assertGraphEqual(e.snapshot(), result);
        const o: any = fixture.command.options;
        const ref = adapter === 'ifvg' ? referenceIfvg(input, o) : adapter === 'bpr' ? referenceBpr(input, o) : adapter === 'structure' ? referenceStructure(input, o.pivot, o.structure) : adapter === 'dealing-range' ? referenceDealingRanges(input, o) : adapter === 'order-block' ? referenceOrderBlocks(smc.prepareOrderBlocks(input, o)) : undefined;
        if (ref) expect(result).toEqual(ref);
        if (adapter === 'pivots') expect(result).toEqual(smc.pivots(input, o));
        if (adapter === 'displacement') expect(result).toEqual({ atr: atr(input.bars.slice(0, closedPrefix(input).length), o.period), impulses: smc.displacement(input, o) });
        expect(p.diagnostics.sourceAttached).toBe(false);
    }
    const e: any = adapters[adapter].create(fixture.input, fixture.command);
    for (const mutate of [() => e.append([], fixture.input.asOf), () => e.advance(fixture.input.asOf + 1), () => e.reset(fixture.input), () => e.updateSnapshot({ ...fixture.input, asOf: fixture.input.asOf + 1 })]) {
        e.reset(fixture.input); const p = e.openBoundedSync(tiny); p.pull(); mutate(); expect(p.status).toBe('invalidated'); expect(p.diagnostics.sourceAttached).toBe(false);
    }
    e.reset({ ...fixture.input, bars: fixture.input.bars.map((b, i) => i === 0 ? { ...b, closed: false } : b) });
    const opened = e.openBoundedSync(tiny); opened.pull(); e.updateOpen(0, fixture.input.bars[0], fixture.input.asOf); expect(opened.status).toBe('invalidated'); expect(opened.diagnostics.sourceAttached).toBe(false);
    const p = e.openBoundedSync(tiny); expect(() => e.openBoundedSync({ chunks: 0 })).toThrow(); expect(p.status).toBe('open'); p.cancel(); expect(p.diagnostics.iteratorAttached).toBe(false);
    const q = e.openBoundedSync({ elapsedMs: 1 }); await new Promise(r => setTimeout(r, 5)); expect(q.status).toBe('refused'); expect(q.diagnostics.sourceAttached).toBe(false);
    e.snapshot = () => { throw new Error('Full snapshot forbidden'); }; e.openDeltaSession = e.snapshot; assembleSync(e.openBoundedSync());
});

test('OB graph bootstrap preserves distinct market-ID objects and child-first references', async () => {
    const { BoundedSyncProducer } = await import('../src/trading-intelligence/smc/bounded-sync');
    const a = { id: 'same' }, b = { id: 'same' }, graph = { a, b, again: a };
    const p = new BoundedSyncProducer({ schema: 'pricesketch-bounded-sync', version: 1, adapter: 'order-block', context: {}, engineId: 'e', sessionId: 's', generation: 1, sequence: 0, processedBars: 0, asOf: 0 }, () => graph, tiny);
    const result = assembleSync(p); assertGraphEqual(graph, result); expect(result.a).not.toBe(result.b); expect(result.a).toBe(result.again);
});
