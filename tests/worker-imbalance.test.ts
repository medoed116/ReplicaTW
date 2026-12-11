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
    postMessage(r: any) { this.last = structuredClone(this.dispatch(structuredClone(r))); if (!this.hold)
        queueMicrotask(() => this.deliver(this.last)); }
    deliver(r: any) { this.dispatchEvent(new MessageEvent('message', { data: structuredClone(r) })); }
    terminate() { this.closed = true; }
}
function aliases(a: any, b: any) { const ab = new Map(), ba = new Map(); const visit = (x: any, y: any) => { if (!x || typeof x !== 'object') {
    expect(Object.is(x, y)).toBe(true);
    return;
} if (ab.has(x)) {
    expect(ab.get(x)).toBe(y);
    return;
} expect(ba.has(y)).toBe(false); ab.set(x, y); ba.set(y, x); expect(Object.keys(x)).toEqual(Object.keys(y)); for (const k of Object.keys(x))
    visit(x[k], y[k]); }; visit(a, b); }
for (const adapter of ['ifvg', 'bpr'] as const)
    test(`${adapter} prefix/reference/clone/aliases and hardening`, async () => {
        const f = imbalanceInput(65, adapter === 'bpr' ? 'many-bpr' : 'active-ifvg'), batch = adapter === 'bpr' ? balancedPriceRanges : inverseFairValueGaps, reference = adapter === 'bpr' ? referenceBpr : referenceIfvg;
        const p = new Port(), c = new SmcWorkerClient(p, 1000, adapter), options = f[adapter];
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
test('IFVG/BPR timeout, malformed payload and cleanup use shared hardened client', async () => { for (const adapter of ['ifvg', 'bpr'] as const) {
    for (const mode of ['timeout', 'payload', 'error']) {
        const p = new Port(), c = new SmcWorkerClient(p, 15, adapter);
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
} });
