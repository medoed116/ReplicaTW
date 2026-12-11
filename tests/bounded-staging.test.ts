import { test, expect } from 'bun:test';
import { BoundedStagingConsumer } from '../src/trading-intelligence/smc/bounded-staging';
import { allAdapters, workload } from '../scripts/helpers/memory-workloads';
import { adapters } from '../src/trading-intelligence/workers/adapters';
import { assembleSync } from './helpers/bounded-sync-assembler';
import { assertGraphEqual } from '../scripts/helpers/memory-audit';
const tiny = { chunkNodes: 2, chunkEdges: 8, chunkBytes: 32768, chunkUtf8: 16384 };
function pump(p: any, c: any) { try {
    c.begin(p.checkpoint);
    while (p.status === 'open') {
        const d = p.pull();
        c.apply(structuredClone(d));
        p.acknowledge(d.sequence);
    }
    return c.commit();
}
finally {
    p.close();
} }
for (const adapter of allAdapters)
    test(`Staging ${adapter}: prefixes, exact graph aliases, immutable publication`, () => {
        const { input, command } = workload(adapter, 18, adapter === 'bpr' ? 'formation' : 'ordinary');
        const e: any = adapters[adapter].create({ ...input, bars: [] }, command), c = new BoundedStagingConsumer(adapter);
        for (let n = 0; n <= input.bars.length; n++) {
            if (n)
                e.append([input.bars[n - 1]], input.asOf);
            const old = c.lastKnown(), copy = old && structuredClone(old.payload), p = e.openBoundedSync(tiny);
            const pub = pump(p, c), oracle = assembleSync(e.openBoundedSync());
            oracle.sessionId = pub.payload.sessionId;
            oracle.generation = pub.payload.generation;
            assertGraphEqual(oracle, pub.payload);
            expect(c.state).toBe('ready');
            expect(c.current()).toBe(pub);
            expect(Object.isFrozen(pub.payload)).toBe(true);
            expect(c.diagnostics.stagingNodes).toBe(0);
            if (old)
                assertGraphEqual(copy, old.payload);
        }
        c.dispose();
        expect(c.lastKnown()).toBeUndefined();
        expect(() => c.current()).toThrow();
    });
test('Fault matrix: atomic last-known, missing/reordered/duplicate/stale chunks, hash/totals/shapes/refs/budgets', () => {
    const { input } = workload('fvg', 12, 'ordinary'), e: any = adapters.fvg.create(input, { minTicks: 1 }), c = new BoundedStagingConsumer('fvg');
    const old = pump(e.openBoundedSync(), c), saved = structuredClone(old.payload);
    const faults = [(d: any) => d.sequence++, (d: any) => d.offset++, (d: any) => d.sessionId = 'stale', (d: any) => d.generation++, (d: any) => d.integrity = 'x'.repeat(29), (d: any) => d.totals.nodes++, (d: any) => d.cost.edges++, (d: any) => d.records[0].id = 3, (d: any) => d.records[0].type = 'bad', (d: any) => { d.records[0] = { kind: 'edge', id: 0, key: 'a', value: ['ref', 999] }; }, (d: any) => { d.records[0] = { kind: 'node', id: 0, type: 'array', length: 500001 }; }, (d: any) => { d.records[0].extra = true; }, (d: any) => d.final = true];
    for (const bad of faults) {
        const p = e.openBoundedSync(tiny);
        c.begin(p.checkpoint);
        expect(() => c.current()).toThrow();
        const d = structuredClone(p.pull());
        bad(d);
        expect(() => c.apply(d)).toThrow();
        expect(c.state).toBe('faulted');
        expect(c.lastKnown()).toBe(old);
        assertGraphEqual(saved, old.payload);
        expect(c.diagnostics.stagingNodes).toBe(0);
        expect(c.diagnostics.timerActive).toBe(false);
        p.close();
    }
    const p = e.openBoundedSync(tiny);
    c.begin(p.checkpoint);
    const d = p.pull();
    c.apply(d);
    p.acknowledge(d.sequence);
    expect(() => c.apply(d)).toThrow();
    p.close();
    const q = e.openBoundedSync();
    const checkpoint = q.checkpoint;
    pump(q, c);
    expect(() => c.begin(checkpoint)).toThrow('stale');
    expect(c.lastKnown()).toBeDefined();
});
test('Cancellation/deadline/dispose keep staging private and release resources', async () => {
    const { input } = workload('fvg', 8, 'ordinary'), e: any = adapters.fvg.create(input, {}), c = new BoundedStagingConsumer('fvg', { elapsedMs: 5 }), p = e.openBoundedSync();
    c.begin(p.checkpoint);
    expect(() => c.commit()).toThrow();
    expect(c.state).toBe('faulted');
    p.close();
    const q = e.openBoundedSync();
    c.begin(q.checkpoint);
    await new Promise(r => setTimeout(r, 10));
    expect(c.state).toBe('faulted');
    expect(c.diagnostics.stagingNodes).toBe(0);
    q.close();
    const t = e.openBoundedSync();
    c.begin(t.checkpoint);
    c.cancel();
    expect(c.state).toBe('cancelled');
    expect(c.diagnostics.timerActive).toBe(false);
    t.close();
    c.dispose();
    expect(() => c.commit()).toThrow();
    expect(c.state).toBe('disposed');
});
import { BoundedSyncProducer, SyncIntegrity } from '../src/trading-intelligence/smc/bounded-sync';
import type { SyncRecord } from '../src/trading-intelligence/smc/bounded-sync';
function reseal(cp: any, records: SyncRecord[]): any {
    const hash = new SyncIntegrity(cp), cost = { nodes: 0, edges: 0, utf8: 0, estimatedBytes: 1024 };
    for (const r of records) {
        hash.add(r);
        cost.nodes += Number(r.kind === 'node');
        cost.edges += Number(r.kind === 'edge');
        if (r.kind === 'edge')
            cost.utf8 += Buffer.byteLength(r.key);
        if (r.kind !== 'node' && typeof r.value === 'string')
            cost.utf8 += Buffer.byteLength(r.value);
        cost.estimatedBytes += Buffer.byteLength(JSON.stringify(r)) * 2 + 64;
    }
    return { schema: 'pricesketch-bounded-sync-chunk', version: 1, sessionId: cp.sessionId, generation: cp.generation, sequence: 0, offset: 0, records, final: true, cost, totals: { ...cost, records: records.length, chunks: 1 }, integrity: hash.value };
}
test('Resealed faults exercise structural checks independently of hash/totals', () => {
    const { input } = workload('fvg', 5, 'ordinary'), e: any = adapters.fvg.create(input, {});
    const cases: any[][] = [
        [{ kind: 'node', id: 0, type: 'object' }, { kind: 'node', id: 1, type: 'object' }, { kind: 'root', value: ['ref', 0] }],
        [{ kind: 'node', id: 0, type: 'object' }, { kind: 'edge', id: 0, key: 'x', value: 1 }, { kind: 'edge', id: 0, key: 'x', value: 2 }, { kind: 'root', value: ['ref', 0] }],
        [{ kind: 'node', id: 0, type: 'array', length: 1 }, { kind: 'edge', id: 0, key: '1', value: 1 }, { kind: 'root', value: ['ref', 0] }],
        [{ kind: 'node', id: 0, type: 'array', length: 300000 }, { kind: 'node', id: 1, type: 'array', length: 300000 }, { kind: 'root', value: ['ref', 0] }],
        [{ kind: 'node', id: 0, type: 'object' }, { kind: 'edge', id: 0, key: 'x', value: ['ref', 1] }, { kind: 'root', value: ['ref', 0] }],
        [{ kind: 'node', id: 0, type: 'object' }, { kind: 'edge', id: 0, key: 'x', value: NaN }, { kind: 'root', value: ['ref', 0] }],
        [{ kind: 'node', id: 0, type: 'object' }],
        [{ kind: 'root', value: null }, { kind: 'root', value: null }],
    ];
    for (const records of cases) {
        const p = e.openBoundedSync(), c = new BoundedStagingConsumer('fvg');
        c.begin(p.checkpoint);
        expect(() => c.apply(reseal(p.checkpoint, records))).toThrow();
        expect(c.diagnostics.stagingNodes).toBe(0);
        expect(c.diagnostics.stagingSlots).toBe(0);
        c.dispose();
        p.close();
    }
});
test('Resealed depth, scalar, array and total budget refusals', () => {
    const { input } = workload('fvg', 5, 'ordinary'), e: any = adapters.fvg.create(input, {});
    for (const [options, records] of [
        [{ depth: 1 }, [{ kind: 'node', id: 0, type: 'object' }, { kind: 'node', id: 1, type: 'object' }, { kind: 'edge', id: 1, key: 'scalar', value: 1 }, { kind: 'edge', id: 0, key: 'child', value: ['ref', 1] }, { kind: 'root', value: ['ref', 0] }]],
        [{ totalNodes: 1 }, [{ kind: 'node', id: 0, type: 'object' }, { kind: 'node', id: 1, type: 'object' }, { kind: 'root', value: ['ref', 0] }]],
        [{ totalBytes: 1024 }, [{ kind: 'root', value: null }]],
        [{ maxValueUtf8: 40 }, [{ kind: 'root', value: 'é'.repeat(21) }]],
    ] as any) {
        const p = e.openBoundedSync(), c = new BoundedStagingConsumer('fvg', options);
        c.begin(p.checkpoint);
        expect(() => c.apply(reseal(p.checkpoint, records))).toThrow();
        expect(c.state).toBe('faulted');
        p.close();
    }
});
test('Pilot business checks reject a validly hashed corrupted FVG/Liquidity graph', () => {
    for (const adapter of ['fvg', 'liquidity'] as const) {
        const { input, command } = workload(adapter, 35, 'ordinary'), e: any = adapters[adapter].create(input, command), cp = e.openBoundedSync();
        const old = e.openDeltaSession().synchronize();
        cp.close();
        old.sessionId = cp.checkpoint.sessionId;
        old.generation = cp.checkpoint.generation;
        if (adapter === 'fvg') {
            expect(old.zones.length).toBeGreaterThan(0);
            old.zones[0].high = old.zones[0].low;
        }
        else {
            expect(old.pivots.length).toBeGreaterThan(0);
            old.pivots[0].id = 'not-canonical';
        }
        const p = new BoundedSyncProducer(cp.checkpoint, () => old), c = new BoundedStagingConsumer(adapter);
        expect(() => pump(p, c)).toThrow();
        expect(c.state).toBe('faulted');
        expect(c.lastKnown()).toBeUndefined();
        expect(c.diagnostics.stagingNodes).toBe(0);
    }
});
test('Codec preserves sparse/special/alias semantics; business validation rejects invalid pivot collections', () => {
    const { input, command } = workload('pivots', 4, 'ordinary'), e: any = adapters.pivots.create(input, command), original = e.openBoundedSync();
    const a = { id: 'same' }, b = { id: 'same' }, array: any = [a, b, a, undefined, NaN, Infinity, -Infinity, -0]; array.length = 10;
    const cp = original.checkpoint; original.close();
    const root = { apiVersion: 1, sessionId: cp.sessionId, generation: cp.generation, sequence: 0, context: cp.context, processedBars: cp.processedBars, asOf: cp.asOf, kind: 'snapshot', result: array };
    const restored = assembleSync(new BoundedSyncProducer(cp, () => root, tiny)); assertGraphEqual(root, restored);
    expect(restored.result[0]).toBe(restored.result[2]);expect(restored.result[0]).not.toBe(restored.result[1]);expect(Object.hasOwn(restored.result,9)).toBe(false);
    const c = new BoundedStagingConsumer('pivots'); expect(()=>pump(new BoundedSyncProducer(cp,()=>root,tiny),c)).toThrow();expect(c.lastKnown()).toBeUndefined();expect(c.diagnostics.stagingNodes).toBe(0);
});

import { referenceFvg } from './helpers/fvg-reference';
import { referenceLiquidity } from './helpers/liquidity-reference';
import { fairValueGaps } from '../src/trading-intelligence/smc/fvg';
import { liquidity } from '../src/trading-intelligence/smc/liquidity';
import { lifecycle, reflected } from './fixtures/liquidity/golden';
test('FVG/Liquidity business pilot: every prefix, mirrors, open/delayed/packet and independent reference', () => {
    for (const adapter of ['fvg', 'liquidity'] as const)
        for (const source of [lifecycle, reflected(lifecycle)])
            for (const delayed of [false, true])
                for (let n = 0; n <= source.bars.length; n++) {
                    const input = { ...source, asOf: delayed ? source.asOf - 1 : source.asOf, bars: source.bars.slice(0, n).map((b, i) => delayed ? { ...b, availableAt: source.asOf, closed: i !== n - 1 } : b) };
                    const options = { pivots: [{ left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const }], minDistanceBars: 1 };
                    const e: any = adapters[adapter].create(input, adapter === 'fvg' ? { minTicks: 1 } : { options }), c = new BoundedStagingConsumer(adapter), pub = pump(e.openBoundedSync(tiny), c);
                    const result = adapters[adapter].consumer(pub.payload as any).snapshot();
                    expect(result).toEqual(adapter === 'fvg' ? fairValueGaps(input) : liquidity(input, options));
                    expect(result).toEqual(adapter === 'fvg' ? referenceFvg(input) : referenceLiquidity(input, options));
                    c.dispose();
                }
});
test('Checkpoint faults abandon staging; foreign engine, adapter, context, options and accessor refusal', () => {
    const { input } = workload('fvg', 5, 'ordinary'), e: any = adapters.fvg.create(input, {});
    for (const alter of [(x: any) => x.schema = 'bad', (x: any) => x.adapter = 'bpr', (x: any) => x.version = 2, (x: any) => x.context.tickSize = 0, (x: any) => x.engineId = '!', (x: any) => x.sequence = 1, (x: any) => x.context.minTicks = Infinity]) {
        const p = e.openBoundedSync(), c = new BoundedStagingConsumer('fvg'), cp = structuredClone(p.checkpoint);
        alter(cp);
        expect(() => c.begin(cp)).toThrow();
        expect(c.diagnostics.timerActive).toBe(false);
        p.close();
    }
    const c = new BoundedStagingConsumer('fvg'), p = e.openBoundedSync();
    c.begin(p.checkpoint);
    const cp = { ...p.checkpoint, generation: p.checkpoint.generation + 1, sessionId: 'another', engineId: 'foreign' };
    expect(() => c.begin(cp)).toThrow();
    expect(c.diagnostics.stagingNodes).toBe(0);
    p.close();
    for (const bad of [null, [], { chunks: 0 }, { totalEdges: Infinity }, { depth: 65 }])
        expect(() => new BoundedStagingConsumer('fvg', bad as any)).toThrow();
    let invoked = false;
    const q = e.openBoundedSync(), z = new BoundedStagingConsumer('fvg');
    z.begin(q.checkpoint);
    const d = q.pull();
    Object.defineProperty(d.records[0], 'kind', { get() { invoked = true; return 'node'; } });
    expect(() => z.apply(d)).toThrow();
    expect(invoked).toBe(false);
    q.close();
});

test('Context comparison preserves sparse array lengths; frozen last-known cannot be mutated', async () => {
    const { canonicalEqual } = await import('../src/trading-intelligence/smc/bounded-staging-validation');
    expect(canonicalEqual(new Array(1), new Array(2))).toBe(false);
    const {input}=workload('fvg',8,'ordinary'),e:any=adapters.fvg.create(input,{}),c=new BoundedStagingConsumer('fvg'),pub=pump(e.openBoundedSync(),c);
    expect(()=>Object.defineProperty(pub.payload,'kind',{value:'delta'})).toThrow();
    expect(()=>{(pub.payload.context as any).tickSize=1;}).toThrow();
    const p=e.openBoundedSync(tiny);c.begin(p.checkpoint);const d=p.pull();c.apply(d);p.acknowledge(d.sequence);
    d.records.length=0;d.totals.nodes=0;
    while(p.status==='open'){const n=p.pull();c.apply(n);p.acknowledge(n.sequence);}c.commit();
    expect(pub.payload.kind).toBe('snapshot');c.dispose();
});

test('Business hardening: resealed sparse Liquidity and FVG lifecycle faults preserve lastKnown', () => {
    for (const adapter of ['fvg','liquidity'] as const) {
        const {input,command}=workload(adapter,60,'ordinary'), e:any=adapters[adapter].create(input,command), c=new BoundedStagingConsumer(adapter);
        const old=pump(e.openBoundedSync(),c), saved=structuredClone(old.payload);
        const faults:((r:any)=>void)[]=adapter==='liquidity' ? [
            r=>delete r.pivots[0], r=>delete r.zones[0], r=>delete r.events[0],
            r=>delete r.zones[0].geometries[0],r=>delete r.zones[0].activations[0],
            r=>delete r.zones[0].geometries[0].addedPivotIds[0],
            r=>r.events.length++, r=>r.zones[0].geometries.length++, r=>r.zones[0].activations.length++,
        ] : [
            r=>{const z=r.zones[0],t=z.transitions[0];z.transitions=[t,{...t,index:t.index+1,confirmedAt:t.confirmedAt+60,availableAt:t.availableAt+60,state:'touched',depth:.5,overlap:true}];},
            r=>{const z=r.zones[0],t=z.transitions[0];z.transitions=[t,{...t,index:t.index+1,confirmedAt:t.confirmedAt+60,availableAt:t.availableAt+60,state:'partial',depth:.5,overlap:false}];},
            r=>{const z=r.zones[0],t=z.transitions[0];const next={...t,index:t.index+1,confirmedAt:t.confirmedAt+60,availableAt:t.availableAt+60,state:'partial',depth:.5,overlap:true};z.transitions=[t,next,{...next,index:next.index+1,confirmedAt:next.confirmedAt+60,availableAt:next.availableAt+60}];},
            r=>{const z=r.zones[0],t=z.transitions[0];z.transitions=[t,{...t,index:t.index+1,confirmedAt:t.confirmedAt+60,availableAt:t.availableAt+60,state:'filled',depth:.5,overlap:true}];},
        ];
        if(adapter==='fvg') for(const [state,depth,overlap,gap] of [['partial',0,true,false],['partial',1,true,false],['filled',1,false,true],['invalidated',1,false,false]] as const) faults.push(r=>{const z=r.zones[0],t=z.transitions[0];z.transitions=[t,{...t,index:t.index+1,confirmedAt:t.confirmedAt+60,availableAt:t.availableAt+60,state,depth,overlap,gap}];});
        for(const corrupt of faults){const base=e.openBoundedSync(),cp=base.checkpoint;base.close();const root=structuredClone(old.payload);root.sessionId=cp.sessionId;root.generation=cp.generation;corrupt(root);
            const producer=new BoundedSyncProducer(cp,()=>root);
            expect(()=>pump(producer,c)).toThrow(adapter==='liquidity'?'Sparse liquidity collection':undefined);expect(c.state).toBe('faulted');expect(c.lastKnown()).toBe(old);assertGraphEqual(saved,old.payload);expect(c.diagnostics.stagingNodes).toBe(0);expect(c.diagnostics.timerActive).toBe(false);
        }
        c.dispose();
    }
});
