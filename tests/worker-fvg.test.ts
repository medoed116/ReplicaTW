import { test, expect } from 'bun:test';
import { createWorkerDispatcher } from '../src/trading-intelligence/workers/dispatcher';
import { FvgWorkerClient } from '../src/trading-intelligence/workers/client';
import { fairValueGaps } from '../src/trading-intelligence/smc/fvg';
import { bars, lifecycle } from './fixtures/liquidity/golden';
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
test('Structured clone prefixes/batch, reset, open/delayed, backpressure, resync/overflow', async () => {
    const p = new Port(), c = new FvgWorkerClient(p);
    await c.request({ kind: 'init', input: { ...lifecycle, bars: [] } });
    for (let n = 1; n <= lifecycle.bars.length; n++) {
        await c.request({ kind: 'append', bars: [lifecycle.bars[n - 1]], asOf: lifecycle.asOf });
        expect(c.snapshot()).toEqual(fairValueGaps({ ...lifecycle, bars: lifecycle.bars.slice(0, n) }));
    }
    await c.request({ kind: 'reset', input: { ...lifecycle, version: 'v2', bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) } });
    await c.request({ kind: 'updateOpen', index: 3, bar: lifecycle.bars[3], asOf: lifecycle.asOf });
    expect(c.snapshot()).toEqual(fairValueGaps({ ...lifecycle, version: 'v2' }));
    const packet = { ...lifecycle, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 9000 })), asOf: 0 };
    await c.request({ kind: 'reset', input: packet });
    await c.request({ kind: 'advance', asOf: 9000 });
    expect(c.snapshot()).toEqual(fairValueGaps({ ...packet, asOf: 9000 }));
    await c.request({ kind: 'updateSnapshot', input: { ...packet, asOf: 10000 } });
    await c.request({ kind: 'reset', input: { ...lifecycle, bars: [] }, journalCapacity: 1 });
    await expect(c.request({ kind: 'append', bars: lifecycle.bars, asOf: lifecycle.asOf })).rejects.toThrow();
    await c.request({ kind: 'resync' });
    expect(c.snapshot()).toEqual(fairValueGaps(lifecycle));
    p.hold = true;
    const pending = c.request({ kind: 'advance', asOf: 11000 });
    await expect(c.request({ kind: 'resync' })).rejects.toThrow('backpressure');
    p.deliver(p.last);
    await pending;
    const old = p.last;
    p.hold = false;
    await c.request({ kind: 'reset', input: lifecycle });
    p.deliver(old);
    expect(c.snapshot()).toEqual(fairValueGaps(lifecycle));
    await c.request({ kind: 'dispose' });
    expect(p.closed).toBe(true);
});
test('Timeout/error/messageerror, malformed/duplicate response, limits and cleanup', async () => {
    for (const mode of ['timeout', 'error', 'messageerror', 'bad', 'terminate']) {
        const p = new Port(), c = new FvgWorkerClient(p, 20);
        p.hold = true;
        const job = c.request({ kind: 'init', input: bars([]) });
        if (mode === 'error' || mode === 'messageerror')
            p.dispatchEvent(new Event(mode));
        if (mode === 'bad')
            p.deliver({ ...p.last, requestId: 999 });
        if (mode === 'terminate')
            c.terminate();
        await expect(job).rejects.toThrow();
        c.terminate();
        expect(p.closed).toBe(true);
    }
    const p = new Port(), c = new FvgWorkerClient(p);
    await c.request({ kind: 'init', input: bars([]) });
    p.deliver(p.last);
    await expect(c.request({ kind: 'advance', asOf: 1 })).rejects.toThrow('resync');
    await c.request({ kind: 'resync' });
    await expect(c.request({ kind: 'append', bars: Array(513).fill(lifecycle.bars[0]), asOf: 10000 })).rejects.toThrow('LIMIT');
    await c.request({ kind: 'resync' });
    c.terminate();
});
test('Missing delta sequence, consumer refusal, mutation isolation and stale terminate', async () => { const p = new Port(), c = new FvgWorkerClient(p); await c.request({ kind: 'init', input: lifecycle }); const old = c.snapshot(), copy = structuredClone(old); p.hold = true; const job = c.request({ kind: 'advance', asOf: 9000 }); p.last.payload.sequence += 1; p.deliver(p.last); await expect(job).rejects.toThrow(); p.hold = false; await c.request({ kind: 'resync' }); expect(old).toEqual(copy); const external = c.snapshot(); external.length = 0; expect(c.snapshot()).toEqual(copy); p.hold = true; const pending = c.request({ kind: 'advance', asOf: 10000 }); const stale = p.last; c.terminate(); p.deliver(stale); await expect(pending).rejects.toThrow(); });
