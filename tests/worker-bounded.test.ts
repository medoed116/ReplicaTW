import { test, expect } from 'bun:test';
import { createBoundedWorkerDispatcher } from '../src/trading-intelligence/workers/bounded-dispatcher';
import { BoundedSmcWorkerClient } from '../src/trading-intelligence/workers/bounded-client';
import { adapters } from '../src/trading-intelligence/workers/adapters';
import { workload, allAdapters } from '../scripts/helpers/memory-workloads';
import { assertGraphEqual } from '../scripts/helpers/memory-audit';
class Port extends EventTarget {
    listeners=new Set<EventListenerOrEventListenerObject>();
    override addEventListener(type:string,listener:EventListenerOrEventListenerObject|null,options?:any){if(listener)this.listeners.add(listener);super.addEventListener(type,listener,options);}
    override removeEventListener(type:string,listener:EventListenerOrEventListenerObject|null,options?:any){if(listener)this.listeners.delete(listener);super.removeEventListener(type,listener,options);}

    dispatcher = createBoundedWorkerDispatcher();
    last: any;
    hold = false;
    closed = false;
    sent = 0;
    filter = (r: any) => r;
    postMessage(r: any) { this.sent++; this.last = structuredClone(this.filter(this.dispatcher.dispatch(structuredClone(r)))); if (!this.hold)
        queueMicrotask(() => this.deliver(this.last)); }
    deliver(r: any) { this.dispatchEvent(new MessageEvent('message', { data: structuredClone(r) })); }
    terminate() { this.closed = true; this.dispatcher.close(); }
}
for (const adapter of allAdapters)
    test(`Bounded worker ${adapter}: bootstrap/live prefixes, aliases and resync`, async () => {
        const w = workload(adapter, 45, adapter === 'order-block' ? 'formation' : 'ordinary'), p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, adapter);
        try {
            const input = { ...w.input, bars: w.input.bars.slice(0, 20) };
            await c.request({ kind: 'init', input, ...w.command } as any);
            for (let n = 20; n <= 45; n++) {
                if (n > 20)
                    await c.request({ kind: 'append', bars: [w.input.bars[n - 1]], asOf: w.input.asOf });
                const part = { ...w.input, bars: w.input.bars.slice(0, n) }, engine = adapters[adapter].create(part, w.command as any);
                assertGraphEqual(c.snapshot(), engine.snapshot());
                if (n === 30)
                    await c.request({ kind: 'resync' });
            }
            expect(c.diagnostics.sessionMetadata).toBe(1);
            expect(c.diagnostics.staging).toBe(false);
            await c.request({ kind: 'dispose' });
            expect(c.state).toBe('disposed');
            expect(p.closed).toBe(true);expect(p.listeners.size).toBe(0);
        }
        finally {
            c.terminate();
        }
    }, 30000);
test('Bounded transport fault matrix and recovery', async () => {
    const w = workload('fvg', 50, 'ordinary');
    for (const bad of ['chunk-hash', 'chunk-offset', 'chunk-total', 'checkpoint-context', 'commit-session', 'cross-adapter', 'wrong-payload', 'missing-payload', 'error-shape']) {
        const p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, 'fvg');
        try {
            await c.request({ kind: 'init', input: { ...w.input, bars: w.input.bars.slice(0, 10) } });
            let injected = false;
            p.filter = r => {
                if (injected || !r.ok)
                    return r;
                if (bad.startsWith('chunk') && r.payload?.kind === 'chunk') {
                    injected = true;
                    if (bad === 'chunk-hash')
                        r.payload.chunk.integrity = 'bad';
                    if (bad === 'chunk-offset')
                        r.payload.chunk.offset++;
                    if (bad === 'chunk-total')
                        r.payload.chunk.totals.nodes++;
                }
                else if (bad === 'checkpoint-context' && r.payload?.kind === 'checkpoint') {
                    injected = true;
                    r.payload.checkpoint.context.tickSize = 2;
                }
                else if (bad === 'commit-session' && r.payload?.kind === 'committed') {
                    injected = true;
                    r.payload.header.sessionId = 'wrong';
                }
                else if (['cross-adapter', 'wrong-payload', 'missing-payload', 'error-shape'].includes(bad)) {
                    injected = true;
                    if (bad === 'cross-adapter')
                        r.adapter = 'bpr';
                    if (bad === 'wrong-payload')
                        r.payload = { kind: 'delta', changes: [] };
                    if (bad === 'missing-payload')
                        delete r.payload;
                    if (bad === 'error-shape') {
                        r.ok = false;
                        delete r.payload;
                        r.error = { code: 'OTHER' };
                    }
                }
                return r;
            };
            await expect(c.request({ kind: 'resync' })).rejects.toThrow();
            expect(injected).toBe(true);
            expect(c.state).toBe('faulted');
            expect(() => c.snapshot()).toThrow();
            expect(c.diagnostics.staging).toBe(false);
            p.filter = r => r;
            await c.request({ kind: 'resync' });
            await c.request({ kind: 'append', bars: w.input.bars.slice(10), asOf: w.input.asOf });
            assertGraphEqual(c.snapshot(), adapters.fvg.create(w.input, w.command).snapshot());
        }
        finally {
            c.terminate();
            expect(c.diagnostics).toEqual({ pending: false, staging: false, timer: false, consumer: false, sessionMetadata: 0 });
        }
    }
});
test('Atomic local preflight, overflow/resync, repeated sessions and snapshots', async () => {
    for (const adapter of allAdapters) {
        const w = workload(adapter, 50, adapter === 'order-block' ? 'formation' : 'ordinary'), p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, adapter);
        try {
            await c.request({ kind: 'init', input: { ...w.input, bars: [] }, ...w.command, journalCapacity: 1 } as any);
            const old = c.snapshot(), before = p.sent;
            await expect(c.request({ kind: 'reset', input: { ...w.input, tickSize: 0 }, ...w.command } as any)).rejects.toThrow();
            expect(p.sent).toBe(before);
            expect(c.state).toBe('ready');
            assertGraphEqual(c.snapshot(), old);
            await expect(c.request({ kind: 'append', bars: w.input.bars, asOf: w.input.asOf })).rejects.toThrow();
            await c.request({ kind: 'resync' });
            assertGraphEqual(c.snapshot(), adapters[adapter].create(w.input, w.command as any).snapshot());
            for (let i = 0; i < 5; i++)
                await c.request({ kind: 'resync' });
            expect(c.diagnostics.sessionMetadata).toBe(1);
            assertGraphEqual(old, adapters[adapter].create({ ...w.input, bars: [] }, w.command as any).snapshot());
        }
        finally {
            c.terminate();
        }
    }
}, 30000);
test('Cancellation, backpressure, stale/duplicate responses, timeout and cleanup', async () => {
    const w = workload('fvg', 20, 'ordinary'), p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, 'fvg');
    await c.request({ kind: 'init', input: w.input });
    p.hold = true;
    const request = c.request({ kind: 'resync' }).catch(e => e);
    await expect(c.request({ kind: 'advance', asOf: w.input.asOf })).rejects.toThrow('backpressure');
    const stale = p.last;
    p.hold = false;
    await c.cancel();
    expect(await request).toBeInstanceOf(Error);
    p.deliver(stale);
    expect(c.state).toBe('faulted');
    await c.request({ kind: 'resync' });
    p.deliver(p.last);
    expect(c.state).toBe('faulted');
    await c.request({ kind: 'resync' });
    await c.request({ kind: 'reset', input: w.input });
    p.deliver(stale);
    expect(c.state).toBe('ready');
    c.terminate();
    const q = new Port(), d = new BoundedSmcWorkerClient(q, 10, 'fvg');
    q.hold = true;
    await expect(d.request({ kind: 'init', input: w.input })).rejects.toThrow('timeout');
    expect(q.closed).toBe(true);expect(q.listeners.size).toBe(0);
    expect(d.diagnostics.timer).toBe(false);
});
test('Dispatcher ACK/backpressure, malformed requests and failure cleanup', () => {
    const w = workload('fvg', 10, 'ordinary'), d = createBoundedWorkerDispatcher();
    let requestId = 0;
    const send = (command: any) => d.dispatch({ protocol: 1, transport: 'bounded-v1', adapter: 'fvg', engineId: 'test', epoch: 1, requestId: ++requestId, command });
    expect(d.dispatch(null as any).ok).toBe(false);
    expect(send({ kind: 'init', input: w.input }).ok).toBe(true);
    const chunk: any = send({ kind: 'pull' });
    expect(chunk.ok).toBe(true);
    expect(send({ kind: 'append', bars: [], asOf: w.input.asOf }).ok).toBe(false);
    expect(d.diagnostics.producer).toBe(false);
    expect(send({ kind: 'resync' }).ok).toBe(true);
    send({ kind: 'pull' });
    expect(send({ kind: 'ack', sequence: 99, integrity: 'x' }).ok).toBe(false);
    expect(d.diagnostics).toEqual({ engine: true, session: false, producer: false, outstanding: false, timer: false });
    d.close();
    expect(d.diagnostics.engine).toBe(false);
});
import { reference } from './helpers/bounded-reference';
import * as ob from './fixtures/order-block/golden';
test('All nine reference prefixes: mirrors, delayed/open/packet and snapshot update', async () => {
    for (const adapter of allAdapters)
        for (const mirror of [false, true]) {
            const w = workload(adapter, 18, 'ordinary'), input = { ...w.input, bars: w.input.bars.map((b, i) => ({ ...b, ...(mirror ? { open: -b.open, high: -b.low, low: -b.high, close: -b.close } : {}), availableAt: w.input.asOf, closed: i !== 17 })) };
            const p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, adapter);
            try {
                await c.request({ kind: 'init', input: { ...input, bars: [], asOf: 0 }, ...w.command } as any);
                for (let n = 1; n <= 18; n++) {
                    await c.request({ kind: 'append', bars: [input.bars[n - 1]], asOf: 0 });
                    expect(c.snapshot()).toEqual(reference(adapter, { ...input, bars: input.bars.slice(0, n), asOf: 0 }, w.command.options, w.command));
                }
                await c.request({ kind: 'advance', asOf: input.asOf });
                expect(c.snapshot()).toEqual(reference(adapter, input, w.command.options, w.command));
                const bar = { ...input.bars[17], closed: true };
                await c.request({ kind: 'updateOpen', index: 17, bar, asOf: input.asOf });
                const closed = { ...input, bars: [...input.bars.slice(0, 17), bar] };
                expect(c.snapshot()).toEqual(reference(adapter, closed, w.command.options, w.command));
                await c.request({ kind: 'updateSnapshot', input: { ...closed, asOf: closed.asOf + 1 } });
                expect(c.snapshot()).toEqual(reference(adapter, closed, w.command.options, w.command));
            }
            finally {
                c.terminate();
            }
        }
}, 30000);
test('OB object-identity registry bridge: evidence aliases, breakers and live mutations', async () => {
    const options = { structures: [{ pivot: ob.obPivot }], displacement: ob.obImpulse, allowChoch: true };
    for (const input of [ob.obLifecycle, ob.obMirror(ob.obLifecycle), ob.obBreakerCancelled, ob.obBreakerExpired, ob.obDelayedFilters])
        for (let split = 0; split <= input.bars.length; split++) {
            const p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, 'order-block');
            try {
                await c.request({ kind: 'init', input: { ...input, bars: input.bars.slice(0, split) }, options });
                for (let n = split; n < input.bars.length; n++) {
                    await c.request({ kind: 'append', bars: [input.bars[n]], asOf: input.asOf });
                    const part = { ...input, bars: input.bars.slice(0, n + 1) };
                    assertGraphEqual(c.snapshot(), adapters['order-block'].create(part, { options }).snapshot());
                    expect(c.snapshot()).toEqual(reference('order-block', part, options, { options }));
                }
            }
            finally {
                c.terminate();
            }
        }
}, 30000);
test('ATR overflow values preserve existing batch/Delta semantics', async () => {
    const w = workload('displacement', 6, 'ordinary');
    const input = { ...w.input, bars: w.input.bars.map(b => ({ ...b, open: 0, close: 0, high: 1e308, low: 0 })) };
    const options = { period: 3, bodyRatio: 0.1, atrMultiple: 0.1 }, p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, 'displacement');
    try {
        await c.request({ kind: 'init', input: { ...input, bars: input.bars.slice(0, 3) }, options });
        await c.request({ kind: 'append', bars: input.bars.slice(3), asOf: input.asOf });
        assertGraphEqual(c.snapshot(), adapters.displacement.create(input, { options }).snapshot());
        expect(c.snapshot().atr.some(x => !Number.isFinite(x.value))).toBe(true);
    }
    finally {
        c.terminate();
    }
});
import { orderBlockBootstrapBridge } from '../src/trading-intelligence/smc/order-block-bootstrap-bridge';
test('OB bootstrap numbering preserves distinct same-ID objects and matches structured clone order', () => {
    const a = { id: 'same', value: 1 }, b = { id: 'same', value: 1 }, root = { evidence: [a, b, a], source: a, own: undefined };
    const x = orderBlockBootstrapBridge(root), copy = structuredClone(root), y = orderBlockBootstrapBridge(copy);
    expect(x.ids.get(a)).not.toBe(x.ids.get(b));
    expect(x.ids.get(a)).toBe(y.ids.get(copy.evidence[0]));
    expect(x.registry.size).toBe(y.registry.size);
    for (const [id, v] of x.registry)
        expect(v).toEqual(y.registry.get(id));
});
test('Budgets refuse initial graph before publication and recover without raising limits', async () => {
    for (const adapter of ['liquidity', 'order-block', 'dealing-range'] as const) {
        const p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, adapter), w = workload(adapter, 500, 'sticky');
        try {
            // History capacity rejection is local and does not post.
            const count = p.sent;
            await expect(c.request({ kind: 'init', input: { ...w.input, bars: Array(6001).fill(w.input.bars[0]) }, ...w.command } as any)).rejects.toThrow('LIMIT');
            expect(p.sent).toBe(count);
            expect(c.state).toBe('uninitialized');
            const fixture = workload(adapter, 65, 'ordinary');
            await c.request({ kind: 'init', input: fixture.input, ...fixture.command } as any);
            // Resealed producer graph remains valid; unchanged adapter payload budget must still refuse a huge input when applicable.
            if (adapter === 'liquidity') {
                await expect(c.request({ kind: 'reset', input: w.input, ...w.command } as any)).rejects.toThrow('LIMIT');
                expect(c.state).toBe('faulted');
                expect(c.diagnostics.staging).toBe(false);
                await c.request({ kind: 'reset', input: fixture.input, ...fixture.command } as any);
            }
            assertGraphEqual(c.snapshot(), adapters[adapter].create(fixture.input, fixture.command as any).snapshot());
        }
        finally {
            c.terminate();
        }
    }
});
test('Transport error/messageerror and malformed chunk cleanup, no late publication', async () => {
    for (const kind of ['error', 'messageerror']) {
        const p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, 'fvg'), w = workload('fvg', 20, 'ordinary');
        p.hold = true;
        const result = c.request({ kind: 'init', input: w.input }).catch(e => e), late = p.last;
        p.dispatchEvent(new Event(kind));
        expect(await result).toBeInstanceOf(Error);
        expect(c.state).toBe('disposed');
        p.deliver(late);
        expect(() => c.snapshot()).toThrow();
        expect(c.diagnostics.timer).toBe(false);
    }
});
test('All adapters reject broken live continuity atomically, then rebuild and reset', async () => {
    for (const adapter of allAdapters) {
        const w = workload(adapter, 32, 'ordinary'), p = new Port(), c = new BoundedSmcWorkerClient(p, 10000, adapter);
        try {
            await c.request({ kind: 'init', input: { ...w.input, bars: w.input.bars.slice(0, 20) }, ...w.command } as any);
            const old = c.snapshot();
            p.filter = r => { if (r.ok && r.payload?.kind === 'delta')
                r.payload.sequence += 2; return r; };
            await expect(c.request({ kind: 'append', bars: w.input.bars.slice(20), asOf: w.input.asOf })).rejects.toThrow();
            expect(c.diagnostics.consumer).toBe(false);
            expect(c.diagnostics.timer).toBe(false);
            assertGraphEqual(old, adapters[adapter].create({ ...w.input, bars: w.input.bars.slice(0, 20) }, w.command as any).snapshot());
            p.filter = r => r;
            await c.request({ kind: 'resync' });
            assertGraphEqual(c.snapshot(), adapters[adapter].create(w.input, w.command as any).snapshot());
            for (let n = 0; n < 3; n++)
                await c.request({ kind: 'reset', input: w.input, ...w.command } as any);
            expect(c.diagnostics.sessionMetadata).toBe(1);
        }
        finally {
            c.terminate();
        }
    }
}, 30000);
test('Bootstrap never invokes full engine snapshot or Delta synchronize',async()=>{
    for(const adapter of allAdapters){
        const w=workload(adapter,25,'ordinary'),sample:any=adapters[adapter].create(w.input,w.command as any),proto=Object.getPrototypeOf(sample),oldSnapshot=proto.snapshot,oldOpen=proto.openDeltaSession;
        proto.snapshot=()=>{throw new Error('Unexpected full engine snapshot');};
        proto.openDeltaSession=function(...args:any[]){const s=oldOpen.apply(this,args);s.synchronize=()=>{throw new Error('Unexpected full Delta synchronize');};return s;};
        const p=new Port(),c=new BoundedSmcWorkerClient(p,10000,adapter);
        try{await c.request({kind:'init',input:w.input,...w.command} as any);await c.request({kind:'resync'});expect(c.state).toBe('ready');}
        finally{c.terminate();proto.snapshot=oldSnapshot;proto.openDeltaSession=oldOpen;}
    }
},30000);
import {BoundedStagingConsumer} from '../src/trading-intelligence/smc/bounded-staging';
test('Exclusive handoff failure clears staging without mutating previous immutable publication',()=>{
    const w=workload('fvg',20,'ordinary'),e=adapters.fvg.create(w.input,w.command),c=new BoundedStagingConsumer('fvg');
    const transfer=()=>{const p=e.openBoundedSync();try{c.begin(p.checkpoint);while(p.status==='open'){const chunk=p.pull();c.apply(structuredClone(chunk));p.acknowledge(chunk.sequence);}}finally{p.close();}};
    transfer();const old=c.commit(),saved=structuredClone(old.payload);
    transfer();expect(()=>c.handoff(payload=>{payload.zones.length=0;throw new Error('adoption failed');})).toThrow('adoption failed');
    expect(c.state).toBe('faulted');expect(c.lastKnown()).toBe(old);assertGraphEqual(c.lastKnown()!.payload,saved);expect(c.diagnostics.stagingNodes).toBe(0);expect(c.diagnostics.timerActive).toBe(false);c.dispose();
});
