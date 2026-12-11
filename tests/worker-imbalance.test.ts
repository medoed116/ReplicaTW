import {workerCleanup} from './helpers/worker-cleanup';
const trackWorker=workerCleanup();
import { adapterLimits, checkPayload } from '../src/trading-intelligence/workers/adapters';
import { test, expect } from 'bun:test';
import { SmcWorkerClient } from '../src/trading-intelligence/workers/client';
import { createWorkerDispatcher } from '../src/trading-intelligence/workers/dispatcher';
import { inverseFairValueGaps } from '../src/trading-intelligence/smc/ifvg';
import { balancedPriceRanges } from '../src/trading-intelligence/smc/bpr';
import { referenceIfvg } from './helpers/ifvg-reference';
import { referenceBpr } from './helpers/bpr-reference';
import { imbalanceInput } from './fixtures/imbalance/performance';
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
function aliases(a: any, b: any) {
    const ab = new Map(), ba = new Map();
    const visit = (x: any, y: any) => {
        if (!x || typeof x !== 'object') {
            expect(Object.is(x, y)).toBe(true);
            return;
        }
        if (ab.has(x)) {
            expect(ab.get(x)).toBe(y);
            return;
        }
        expect(ba.has(y)).toBe(false);
        ab.set(x, y);
        ba.set(y, x);
        expect(Object.keys(x)).toEqual(Object.keys(y));
        for (const k of Object.keys(x))
            visit(x[k], y[k]);
    };
    visit(a, b);
}
for (const adapter of ['ifvg', 'bpr'] as const)
    test(`${adapter} prefix/reference/clone/aliases and hardening`, async () => {
        const f = imbalanceInput(65, adapter === 'bpr' ? 'many-bpr' : 'active-ifvg'), batch = adapter === 'bpr' ? balancedPriceRanges : inverseFairValueGaps, reference = adapter === 'bpr' ? referenceBpr : referenceIfvg;
        const p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, adapter)), options = f[adapter];
        await c.request({ kind: 'init', input: { ...f.input, bars: [] }, options });
        for (let n = 1; n <= f.input.bars.length; n++) {
            await c.request({ kind: 'append', bars: [f.input.bars[n - 1]], asOf: f.input.asOf });
            const expected = batch({ ...f.input, bars: f.input.bars.slice(0, n) }, options);
            expect(c.snapshot()).toEqual(expected);
            expect(c.snapshot()).toEqual(reference({ ...f.input, bars: f.input.bars.slice(0, n) }, options));
            aliases(c.snapshot(), expected);
        }
        const before = c.snapshot(), epoch = (c as any).epoch;
        await expect(c.request({ kind: 'reset', input: f.input, options: { fvgDisplacement: { period: 0, bodyRatio: .5, atrMultiple: 1 } } })).rejects.toThrow();
        expect((c as any).epoch).toBe(epoch);
        expect(c.snapshot()).toEqual(before);
        p.hold = true;
        const pending = c.request({ kind: 'advance', asOf: 10000 });
        await expect(c.request({ kind: 'resync' })).rejects.toThrow('backpressure');
        p.deliver({ ...p.last, adapter: adapter === 'bpr' ? 'ifvg' : 'bpr' });
        await expect(pending).rejects.toThrow();
        expect(c.state).toBe('faulted');
        expect(() => c.snapshot()).toThrow();
        p.hold = false;
        await c.request({ kind: 'resync' });
        expect(c.snapshot()).toEqual(before);
        const delayed = { ...f.input, asOf: 0, bars: f.input.bars.map(b => ({ ...b, availableAt: 9000 })) };
        await c.request({ kind: 'reset', input: delayed, options });
        await c.request({ kind: 'advance', asOf: 9000 });
        expect(c.snapshot()).toEqual(batch({ ...delayed, asOf: 9000 }, options));
        const open = { ...f.input, bars: f.input.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) };
        await c.request({ kind: 'reset', input: open, options });
        await c.request({ kind: 'updateOpen', index: 3, bar: f.input.bars[3], asOf: f.input.asOf });
        expect(c.snapshot()).toEqual(batch(f.input, options));
        await c.request({ kind: 'updateSnapshot', input: f.input });
        await c.request({ kind: 'reset', input: { ...f.input, bars: [] }, options, journalCapacity: 1 });
        await expect(c.request({ kind: 'append', bars: f.input.bars, asOf: f.input.asOf })).rejects.toThrow();
        await c.request({ kind: 'resync' });
        expect(c.snapshot()).toEqual(before);
        await c.request({ kind: 'dispose' });
        expect(p.closed).toBe(true);
        expect((c as any).consumer).toBeUndefined();
    });
test('IFVG/BPR timeout, malformed payload and cleanup use shared hardened client', async () => {
    for (const adapter of ['ifvg', 'bpr'] as const) {
        for (const mode of ['timeout', 'payload', 'error']) {
            const p = new Port(), c = trackWorker(new SmcWorkerClient(p, 15, adapter));
            p.hold = true;
            const job = c.request({ kind: 'init', input: imbalanceInput(8, 'ordinary').input });
            if (mode === 'payload')
                p.deliver({ ...p.last, payload: null });
            if (mode === 'error')
                p.dispatchEvent(new Event('messageerror'));
            await expect(job).rejects.toThrow();
            expect(() => c.snapshot()).toThrow();
            c.terminate();
            expect(c.state).toBe('disposed');
            expect((c as any).consumer).toBeUndefined();
            expect((c as any).pending).toBeUndefined();
        }
    }
});
test('Overflow tick products reject init/reset atomically for every engine threshold', async () => {
    for (const adapter of ['ifvg', 'bpr'] as const)
        for (const field of adapter === 'ifvg' ? ['minFvgTicks', 'breakTicks', 'retestDepthTicks'] : ['minFvgTicks', 'minWidthTicks']) {
            const f = imbalanceInput(12, 'ordinary'), input = { ...f.input, tickSize: 1e308 }, p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, adapter)), options = { [field]: 2 };
            await expect(c.request({ kind: 'init', input, options })).rejects.toThrow();
            expect(c.state).toBe('uninitialized');
            expect((c as any).epoch).toBe(0);
            expect((c as any).seq).toBe(0);
            expect(p.last).toBeUndefined();
            await c.request({ kind: 'init', input: { ...input, bars: input.bars.slice(0, 3) } });
            const before = c.snapshot(), consumer = (c as any).consumer, epoch = (c as any).epoch, seq = (c as any).seq, last = p.last;
            await expect(c.request({ kind: 'reset', input, options })).rejects.toThrow();
            expect(c.state).toBe('ready');
            expect((c as any).epoch).toBe(epoch);
            expect((c as any).seq).toBe(seq);
            expect((c as any).consumer).toBe(consumer);
            expect(c.snapshot()).toEqual(before);
            expect(p.last).toBe(last);
            await c.request({ kind: 'append', bars: input.bars.slice(3), asOf: input.asOf });
            expect(c.snapshot()).toEqual(adapter === 'ifvg' ? inverseFairValueGaps(input) : balancedPriceRanges(input));
            c.terminate();
        }
});
test('Explicit runtime adapters match result; invalid/missing adapter installs no listeners', async () => {
    const p = new Port();
    expect(() => new (SmcWorkerClient as any)(p)).toThrow('adapter');
    expect(() => trackWorker(new SmcWorkerClient(p, 1000, 'bogus' as any))).toThrow('adapter');
    for (const adapter of ['ifvg', 'bpr'] as const) {
        const f = imbalanceInput(20, 'ordinary'), c = trackWorker(new SmcWorkerClient(new Port(), 1000, adapter));
        await c.request({ kind: 'init', input: f.input });
        expect(c.snapshot()).toEqual(adapter === 'ifvg' ? inverseFairValueGaps(f.input) : balancedPriceRanges(f.input));
        c.terminate();
    }
});
test('Payload budgets: exact strings, oversized keys, nested histories and aliased references', () => {
    for (const adapter of ['fvg', 'ifvg', 'bpr'] as const) {
        const budget = adapterLimits[adapter];
        expect(() => checkPayload(adapter, 'x'.repeat(budget.characters))).not.toThrow();
        expect(() => checkPayload(adapter, 'x'.repeat(budget.characters + 1))).toThrow('LIMIT');
        expect(() => checkPayload(adapter, { ['x'.repeat(budget.characters + 1)]: 0 })).toThrow('LIMIT');
        const exact = { zones: [{ history: Array.from({ length: budget.payloadItems - 4 }, () => ({ index: 0 })) }] };
        expect(() => checkPayload(adapter, exact)).not.toThrow();
        exact.zones[0].history.push({ index: 1 });
        expect(() => checkPayload(adapter, exact)).toThrow('nested payload');
        const shared = { index: 0 };
        expect(() => checkPayload(adapter, { zones: [{ history: Array(budget.payloadItems).fill(shared) }] })).not.toThrow();
    }
});
test('Dispatcher rejects oversized output before worker postMessage and reset restores client', async () => {
    for (const adapter of ['ifvg', 'bpr'] as const) {
        const p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, adapter)), input = imbalanceInput(10, 'ordinary').input;
        await c.request({ kind: 'init', input });
        const saved = c.snapshot();
        // Dispatcher — та же функция, которую browser entrypoint вызывает ДО self.postMessage.
        await expect(c.request({ kind: 'reset', input: { ...input, bars: [], version: 'x'.repeat(adapterLimits[adapter].characters + 1) } })).rejects.toThrow('LIMIT');
        expect(p.last.ok).toBe(false);
        expect(p.last.error.code).toBe('LIMIT');
        expect('payload' in p.last).toBe(false);
        expect(p.last.error.message.length).toBeLessThan(100);
        expect(c.state).toBe('faulted');
        expect(() => c.snapshot()).toThrow();
        await c.request({ kind: 'reset', input: { ...input, bars: input.bars.slice(0, 3) } });
        await c.request({ kind: 'append', bars: input.bars.slice(3), asOf: input.asOf });
        expect(c.snapshot()).toEqual(saved);
        c.terminate();
    }
});
