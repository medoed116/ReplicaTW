import { test, expect } from 'bun:test';
import { BoundedSmcWorkerClient } from '../src/trading-intelligence/workers/bounded-client';
import { SmcWorkerClient } from '../src/trading-intelligence/workers/client';
import { createBoundedWorkerDispatcher } from '../src/trading-intelligence/workers/bounded-dispatcher';
import { createWorkerDispatcher } from '../src/trading-intelligence/workers/dispatcher';
import { adapters, adapterLimits } from '../src/trading-intelligence/workers/adapters';
import { allAdapters, workload } from '../scripts/helpers/memory-workloads';
import { assertGraphEqual } from '../scripts/helpers/memory-audit';
class Port extends EventTarget {
    bounded = createBoundedWorkerDispatcher();
    raw = createWorkerDispatcher();
    sent: any[] = [];
    filter = (v: any) => v;
    postMessage(r: any) { this.sent.push(r.command.kind); const response = this.filter(structuredClone(r.transport ? this.bounded.dispatch(structuredClone(r)) : this.raw(structuredClone(r)))); queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: response }))); }
    terminate() { this.bounded.close(); }
}
test('All nine raw/bounded: oversized input rejected before structuredClone, state unchanged', async () => {
    for (const adapter of allAdapters)
        for (const bounded of [false, true]) {
            const w = workload(adapter, 22, 'ordinary'), p = new Port(), c = bounded ? new BoundedSmcWorkerClient(p, 10000, adapter) : new SmcWorkerClient(p, 10000, adapter);
            try {
                await c.request({ kind: 'init', input: { ...w.input, bars: w.input.bars.slice(0, 20) }, ...w.command } as any);
                const before = c.snapshot(), sent = p.sent.length;
                let reads = 0;
                const huge = (n: number) => { const a = Array(n); Object.defineProperty(a, 0, { enumerable: true, get() { reads++; throw new Error('cloned oversized input'); } }); return a; };
                for (const kind of ['init', 'reset', 'updateSnapshot'] as const)
                    await expect(c.request({ kind, input: { ...w.input, bars: huge(adapterLimits[adapter].history + 1) }, ...w.command } as any)).rejects.toThrow('LIMIT');
                await expect(c.request({ kind: 'append', bars: huge(adapterLimits[adapter].packet + 1), asOf: w.input.asOf })).rejects.toThrow('LIMIT');
                expect(reads).toBe(0);
                expect(p.sent.length).toBe(sent);
                expect(c.state).toBe('ready');
                assertGraphEqual(c.snapshot(), before);
                await c.request({ kind: 'append', bars: w.input.bars.slice(20), asOf: w.input.asOf });
                assertGraphEqual(c.snapshot(), adapters[adapter].create(w.input, w.command as any).snapshot());
            }
            finally {
                c.terminate();
            }
        }
}, 30000);
test('All nine: resync cannot rewind beyond last accepted Delta, including faulted recovery', async () => {
    for (const adapter of allAdapters)
        for (const field of ['processedBars', 'asOf'] as const) {
            const w = workload(adapter, 30, 'ordinary'), p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, adapter);
            try {
                await c.request({ kind: 'init', input: { ...w.input, bars: w.input.bars.slice(0, 10) }, ...w.command } as any);
                await c.request({ kind: 'append', bars: w.input.bars.slice(10, 20), asOf: w.input.asOf });
                await c.request({ kind: 'advance', asOf: w.input.asOf + 1000 });
                p.filter = r => {
                    if (r.ok && r.payload?.kind === 'checkpoint')
                        r.payload.checkpoint[field] = field === 'processedBars' ? 15 : w.input.asOf + 500;
                    return r;
                };
                const before = p.sent.length;
                await expect(c.request({ kind: 'resync' })).rejects.toThrow('Stale bounded checkpoint');
                expect(p.sent.slice(before)).toEqual(['resync']);
                expect(c.state).toBe('faulted');
                expect(c.diagnostics.staging).toBe(false);
                await expect(c.request({ kind: 'resync' })).rejects.toThrow('Stale bounded checkpoint');
                p.filter = r => r;
                await c.request({ kind: 'resync' });
                assertGraphEqual(c.snapshot(), adapters[adapter].create({ ...w.input, bars: w.input.bars.slice(0, 20), asOf: w.input.asOf + 1000 }, w.command as any).snapshot());
                // Только explicit reset разрешает намеренно меньшую историю.
                await c.request({ kind: 'reset', input: { ...w.input, bars: [] }, ...w.command } as any);
                expect(c.state).toBe('ready');
            }
            finally {
                c.terminate();
            }
        }
}, 30000);
import { IfvgDeltaConsumer } from '../src/trading-intelligence/smc/ifvg-delta';
import { BprDeltaConsumer } from '../src/trading-intelligence/smc/bpr-delta';
import { DisplacementDeltaConsumer } from '../src/trading-intelligence/smc/displacement-delta';
import { PivotDeltaConsumer } from '../src/trading-intelligence/smc/pivot-delta';
import { StructureDeltaConsumer } from '../src/trading-intelligence/smc/structure-delta';
import { DealingRangeDeltaConsumer } from '../src/trading-intelligence/smc/dealing-range-delta';
test('Validated consumer is reused: one replay per bootstrap, no second adoption', async () => {
    const classes = { ifvg: IfvgDeltaConsumer, bpr: BprDeltaConsumer, displacement: DisplacementDeltaConsumer, pivots: PivotDeltaConsumer, structure: StructureDeltaConsumer, 'dealing-range': DealingRangeDeltaConsumer };
    for (const [adapter, cl] of Object.entries(classes)) {
        let replays = 0;
        const prototype: any = cl.prototype, original = prototype.loadSnapshot, oldAdopt = cl.adoptBounded;
        prototype.loadSnapshot = function (...a: any[]) { replays++; return original.apply(this, a); };
        (cl as any).adoptBounded = () => { throw new Error('Duplicate adoption'); };
        const w = workload(adapter as any, 25, 'ordinary'), p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, adapter as any);
        try {
            await c.request({ kind: 'init', input: w.input, ...w.command } as any);
            expect(replays).toBe(1);
            await c.request({ kind: 'resync' });
            expect(replays).toBe(2);
            assertGraphEqual(c.snapshot(), adapters[adapter as keyof typeof adapters].create(w.input, w.command as any).snapshot());
        }
        finally {
            c.terminate();
            prototype.loadSnapshot = original;
            (cl as any).adoptBounded = oldAdopt;
        }
    }
});
import {runMobileDiagnostics} from '../src/trading-intelligence/diagnostics/runner';
test('Mobile diagnostics refuse large histories before constructing Worker',async()=>{
    const original=globalThis.Worker;let constructions=0;
    globalThis.Worker=function(){constructions++;throw new Error('Unexpected mobile Worker');} as any;
    try{for(const adapter of ['all',...allAdapters])await expect(runMobileDiagnostics(adapter,5000,new AbortController().signal,()=>{})).rejects.toThrow('Invalid diagnostic selection');expect(constructions).toBe(0);}
    finally{globalThis.Worker=original;}
});
