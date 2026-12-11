import {workerCleanup} from './helpers/worker-cleanup';
const trackWorker=workerCleanup();
import { test, expect } from 'bun:test';
import { isDeepStrictEqual } from 'node:util';
import { SmcWorkerClient } from '../src/trading-intelligence/workers/client';
import { createWorkerDispatcher } from '../src/trading-intelligence/workers/dispatcher';
import { adapterLimits, checkPayload } from '../src/trading-intelligence/workers/adapters';
import { dealingRanges } from '../src/trading-intelligence/smc/dealing-range';
import { referenceDealingRanges } from './helpers/dealing-range-reference';
import { orderBlocks } from '../src/trading-intelligence/smc/order-block';
import * as dr from './fixtures/dealing-range/golden';
import * as ob from './fixtures/order-block/golden';
class Port extends EventTarget {
    dispatch = createWorkerDispatcher();
    hold = false;
    last: any;
    closed = false;
    postMessage(r: any) { this.last = structuredClone(this.dispatch(structuredClone(r))); if (!this.hold)
        queueMicrotask(() => this.deliver(this.last)); }
    deliver(r: any) { this.dispatchEvent(new MessageEvent('message', { data: structuredClone(r) })); }
    terminate() { this.closed = true; }
}
test('DR prefixes/frozen: mirrors, asymmetric, custom Fib/OTE, epsilon, exclusions and lifecycle', async () => { for (const input of [dr.ascending, dr.descending, dr.lifecycle, dr.replacement, dr.prices([150, 100, 160, 200, 90]), dr.candles([[150, 160, 140, 150], [150, 200, 100, 150], [150, 160, 140, 150]])])
    for (const data of [input, dr.mirror(input)])
        for (const [left, right] of [[1, 1], [1, 3], [3, 1]])
            for (const fibonacci of [undefined, [1, .5, 0, .5]]) {
                const options = { left, right, fibonacci }, c = trackWorker(new SmcWorkerClient(new Port(), 1000, 'dealing-range'));
                await c.request({ kind: 'init', input: { ...data, bars: [] }, options });
                for (let n = 1; n <= data.bars.length; n++) {
                    const old = c.snapshot(), copy = structuredClone(old);
                    await c.request({ kind: 'append', bars: [data.bars[n - 1]], asOf: data.asOf });
                    const part = { ...data, bars: data.bars.slice(0, n) };
                    expect(isDeepStrictEqual(c.snapshot(), dealingRanges(part, options))).toBe(true);
                    expect(c.snapshot()).toEqual(referenceDealingRanges(part, options));
                    const r = c.snapshot(), events = new Map(r.events.map(e => [e.id, e]));
                    for (const z of r.ranges)
                        for (const e of z.history)
                            expect(e).toBe(events.get(e.id));
                    expect(old).toEqual(copy);
                }
                c.terminate();
            } });
for (const adapter of ['dealing-range', 'order-block'] as const)
    test(`${adapter} atomic failures, open/delayed, budgets and recovery`, async () => {
        const input = adapter === 'order-block' ? ob.obLifecycle : dr.lifecycle, options: any = adapter === 'order-block' ? { structures: [{ pivot: ob.obPivot }], displacement: ob.obImpulse } : { left: 1, right: 1 }, batch = (i: any) => adapter === 'order-block' ? orderBlocks(i, options) : dealingRanges(i, options), p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, adapter));
        await c.request({ kind: 'init', input: { ...input, bars: [] }, options });
        const epoch = (c as any).epoch, seq = (c as any).seq, consumer = (c as any).consumer, last = p.last;
        await expect(c.request({ kind: 'reset', input: { ...input, tickSize: 1e308 }, options: adapter === 'order-block' ? { ...options, minSizeTicks: 2 } : { left: 0 } })).rejects.toThrow();
        expect((c as any).epoch).toBe(epoch);
        expect((c as any).seq).toBe(seq);
        expect((c as any).consumer).toBe(consumer);
        expect(p.last).toBe(last);
        await c.request({ kind: 'append', bars: input.bars, asOf: input.asOf });
        expect(c.snapshot()).toEqual(batch(input));
        const delayed = { ...input, asOf: 0, bars: input.bars.map(b => ({ ...b, availableAt: 9000 })) };
        await c.request({ kind: 'reset', input: delayed, options });
        await c.request({ kind: 'advance', asOf: 9000 });
        expect(c.snapshot()).toEqual(batch({ ...delayed, asOf: 9000 }));
        const open = { ...input, bars: input.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) };
        await c.request({ kind: 'reset', input: open, options });
        await c.request({ kind: 'updateOpen', index: 3, bar: input.bars[3], asOf: input.asOf });
        await c.request({ kind: 'updateSnapshot', input });
        expect(c.snapshot()).toEqual(batch(input));
        await c.request({ kind: 'reset', input: { ...input, bars: [] }, options, journalCapacity: 1 });
        await expect(c.request({ kind: 'append', bars: input.bars, asOf: input.asOf })).rejects.toThrow();
        await c.request({ kind: 'resync' });
        expect(c.snapshot()).toEqual(batch(input));
        p.hold = true;
        const job = c.request({ kind: 'advance', asOf: 10000 });
        p.deliver({ ...p.last, adapter: 'fvg' });
        await expect(job).rejects.toThrow();
        p.hold = false;
        await c.request({ kind: 'resync' });
        const stale = p.last;
        await c.request({ kind: 'reset', input, options });
        p.deliver(stale);
        expect(c.state).toBe('ready');
        const limit = adapterLimits[adapter];
        expect(() => checkPayload(adapter, { history: Array.from({ length: limit.payloadItems }, () => ({})) })).toThrow('LIMIT');
        await expect(c.request({ kind: 'reset', input: { ...input, bars: [], version: 'x'.repeat(limit.characters + 1) }, options })).rejects.toThrow('LIMIT');
        expect('payload' in p.last).toBe(false);
        await c.request({ kind: 'reset', input, options });
        await c.request({ kind: 'dispose' });
        expect(p.closed).toBe(true);
        expect((c as any).consumer).toBeUndefined();
    });
test('Malformed OB registry is refused atomically before publication', async () => { const p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, 'order-block')), options = { structures: [{ pivot: ob.obPivot }], displacement: ob.obImpulse }; await c.request({ kind: 'init', input: { ...ob.obLifecycle, bars: [] }, options }); const before = c.snapshot(); p.hold = true; const job = c.request({ kind: 'append', bars: ob.obLifecycle.bars, asOf: ob.obLifecycle.asOf }); p.last.payload.changes[0].value = -1; p.deliver(p.last); await expect(job).rejects.toThrow(); expect((c as any).consumer.snapshot()).toEqual(before); expect(c.state).toBe('faulted'); p.hold = false; await c.request({ kind: 'resync' }); expect(c.snapshot()).toEqual(orderBlocks(ob.obLifecycle, options)); c.terminate(); });
