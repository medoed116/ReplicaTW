import {workerCleanup} from './helpers/worker-cleanup';
const trackWorker=workerCleanup();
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
    postMessage(r: any) {
        this.last = structuredClone(this.dispatch(structuredClone(r)));
        if (!this.hold)
            queueMicrotask(() => this.deliver(this.last));
    }
    deliver(r: any) { this.dispatchEvent(new MessageEvent('message', { data: structuredClone(r) })); }
    terminate() { this.closed = true; }
}
test('Structured clone prefixes/batch, reset, open/delayed, backpressure, resync/overflow', async () => {
    const p = new Port(), c = trackWorker(new FvgWorkerClient(p));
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
        const p = new Port(), c = trackWorker(new FvgWorkerClient(p, 20));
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
    const p = new Port(), c = trackWorker(new FvgWorkerClient(p));
    await c.request({ kind: 'init', input: bars([]) });
    p.deliver(p.last);
    await expect(c.request({ kind: 'advance', asOf: 1 })).rejects.toThrow('resync');
    await c.request({ kind: 'resync' });
    await expect(c.request({ kind: 'append', bars: Array(513).fill(lifecycle.bars[0]), asOf: 10000 })).rejects.toThrow('LIMIT');
    await c.request({ kind: 'resync' });
    c.terminate();
});
test('Missing delta sequence, consumer refusal, mutation isolation and stale terminate', async () => { const p = new Port(), c = trackWorker(new FvgWorkerClient(p)); await c.request({ kind: 'init', input: lifecycle }); const old = c.snapshot(), copy = structuredClone(old); p.hold = true; const job = c.request({ kind: 'advance', asOf: 9000 }); p.last.payload.sequence += 1; p.deliver(p.last); await expect(job).rejects.toThrow(); p.hold = false; await c.request({ kind: 'resync' }); expect(old).toEqual(copy); const external = c.snapshot(); external.length = 0; expect(c.snapshot()).toEqual(copy); p.hold = true; const pending = c.request({ kind: 'advance', asOf: 10000 }); const stale = p.last; c.terminate(); p.deliver(stale); await expect(pending).rejects.toThrow(); });
test('Strict expected payload/envelope/error matrix is atomic and recoverable', async () => {
    const edits = [(r: any) => delete r.payload, (r: any) => r.payload = null, (r: any) => r.payload = false, (r: any) => r.payload = {}, (r: any) => r.payload.kind = 'other', (r: any) => r.payload.kind = 'snapshot', (r: any) => delete r.ok, (r: any) => r.ok = 'yes', (r: any) => delete r.engineId, (r: any) => { r.ok = false; delete r.payload; }, (r: any) => { r.ok = false; delete r.payload; r.error = { code: 'BOGUS', message: 'bad', resyncRequired: true }; }, (r: any) => r.error = { code: 'ENGINE', message: 'unexpected', resyncRequired: true }];
    for (const edit of edits) {
        const p = new Port(), c = trackWorker(new FvgWorkerClient(p));
        expect(c.state).toBe('uninitialized');
        await c.request({ kind: 'init', input: lifecycle });
        const before = c.snapshot(), metadata = (c as any).consumer.metadata;
        p.hold = true;
        const job = c.request({ kind: 'advance', asOf: 9000 });
        expect(c.state).toBe('in-flight');
        expect(() => c.snapshot()).toThrow();
        const r = structuredClone(p.last);
        edit(r);
        p.deliver(r);
        await expect(job).rejects.toThrow();
        expect(c.state).toBe('faulted');
        expect(() => c.snapshot()).toThrow();
        expect((c as any).consumer.snapshot()).toEqual(before);
        expect((c as any).consumer.metadata).toEqual(metadata);
        p.hold = false;
        await c.request({ kind: 'resync' });
        expect(c.state).toBe('ready');
        expect(c.snapshot()).toEqual(before);
        c.terminate();
        expect(c.state).toBe('disposed');
        expect((c as any).consumer).toBeUndefined();
        expect((c as any).pending).toBeUndefined();
        p.deliver(r);
        expect(() => c.snapshot()).toThrow();
    }
});
test('Fresh session, same-session resync, context compatibility, snapshot and dispose expectations', async () => {
    for (const mode of ['reset-old', 'reset-context', 'resync-new', 'init-delta', 'dispose-payload']) {
        const p = new Port(), c = trackWorker(new FvgWorkerClient(p));
        await c.request({ kind: 'init', input: lifecycle });
        const old = structuredClone(p.last.payload);
        p.hold = true;
        const job = c.request(mode.startsWith('reset') ? { kind: 'reset', input: mode === 'reset-old' ? lifecycle : { ...lifecycle, version: 'v2' } } : mode === 'resync-new' ? { kind: 'resync' } : mode === 'init-delta' ? { kind: 'init', input: lifecycle } : { kind: 'dispose' });
        const r = structuredClone(p.last);
        if (mode === 'reset-old')
            r.payload = old;
        if (mode === 'reset-context')
            r.payload.context.version = 'wrong';
        if (mode === 'resync-new')
            r.payload.sessionId = 'new-illegal';
        if (mode === 'init-delta')
            r.payload = { ...r.payload, kind: 'delta', changes: [] };
        if (mode === 'dispose-payload')
            r.payload = old;
        p.deliver(r);
        await expect(job).rejects.toThrow();
        expect(c.state).toBe('faulted');
        expect(() => c.snapshot()).toThrow();
        c.terminate();
    }
    const p = new Port(), c = trackWorker(new FvgWorkerClient(p));
    await c.request({ kind: 'init', input: lifecycle });
    await c.request({ kind: 'dispose' });
    expect(c.state).toBe('disposed');
    expect((c as any).consumer).toBeUndefined();
    expect((c as any).pending).toBeUndefined();
    p.deliver(p.last);
    expect(c.state).toBe('disposed');
});
test('Dispatcher malformed envelopes never escape as exceptions', () => {
    const d = createWorkerDispatcher();
    for (const x of [null, undefined, [], {}, false, { protocol: 1, command: null }]) {
        let r: any;
        expect(() => { r = d(x as any); }).not.toThrow();
        expect(r.ok).toBe(false);
        expect(r.error.resyncRequired).toBe(true);
    }
});
test('Atomic local reset preflight preserves epoch/sequence/state/consumer and permits append', async () => {
    const p = new Port(), c = trackWorker(new FvgWorkerClient(p));
    await c.request({ kind: 'init', input: { ...lifecycle, bars: lifecycle.bars.slice(0, 3) } });
    const before = c.snapshot(), consumer = (c as any).consumer, epoch = (c as any).epoch, seq = (c as any).seq, last = p.last;
    let rejected: Promise<void> | undefined;
    expect(() => { rejected = c.request({ kind: 'reset', input: lifecycle, displacement: { period: 0, bodyRatio: .5, atrMultiple: 1 } }); }).not.toThrow();
    expect(rejected).toBeInstanceOf(Promise);
    await expect(rejected!).rejects.toThrow();
    expect(c.state).toBe('ready');
    expect((c as any).epoch).toBe(epoch);
    expect((c as any).seq).toBe(seq);
    expect((c as any).consumer).toBe(consumer);
    expect((c as any).pending).toBeUndefined();
    expect(p.last).toBe(last);
    expect(c.snapshot()).toEqual(before);
    await c.request({ kind: 'append', bars: lifecycle.bars.slice(3), asOf: lifecycle.asOf });
    expect(c.snapshot()).toEqual(fairValueGaps(lifecycle));
    c.terminate();
});
test('Invalid init and uncloneable local input reject without changing uninitialized state', async () => {
    const p = new Port(), c = trackWorker(new FvgWorkerClient(p));
    for (const command of [{ kind: 'init', input: lifecycle, displacement: { period: 0, bodyRatio: .5, atrMultiple: 1 } }, { kind: 'init', input: { ...lifecycle, extra: () => 1 } }]) {
        let rejected: Promise<void> | undefined;
        expect(() => { rejected = c.request(command as any); }).not.toThrow();
        await expect(rejected!).rejects.toThrow();
        expect(c.state).toBe('uninitialized');
        expect((c as any).epoch).toBe(0);
        expect((c as any).seq).toBe(0);
        expect((c as any).consumer).toBeUndefined();
        expect((c as any).pending).toBeUndefined();
        expect(p.last).toBeUndefined();
    }
    await c.request({ kind: 'init', input: lifecycle });
    expect(c.state).toBe('ready');
    expect(c.snapshot()).toEqual(fairValueGaps(lifecycle));
    c.terminate();
});
