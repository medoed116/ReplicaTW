import {workerCleanup} from './helpers/worker-cleanup';
const trackWorker=workerCleanup();
import { test, expect } from 'bun:test';
import { isDeepStrictEqual } from 'node:util';
import { SmcWorkerClient } from '../src/trading-intelligence/workers/client';
import { createWorkerDispatcher } from '../src/trading-intelligence/workers/dispatcher';
import { adapterLimits, checkPayload } from '../src/trading-intelligence/workers/adapters';
import { pivots } from '../src/trading-intelligence/smc/pivots';
import { displacement, defaultDisplacement } from '../src/trading-intelligence/smc/displacement';
import { atr } from '../src/trading-intelligence/math';
import { closedPrefix } from '../src/trading-intelligence/smc/contracts';
import { bars, reflected } from './fixtures/liquidity/golden';
class Port extends EventTarget {
    dispatch = createWorkerDispatcher();
    last: any;
    hold = false;
    closed = false;
    postMessage(r: any) { this.last = structuredClone(this.dispatch(structuredClone(r))); if (!this.hold)
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: structuredClone(this.last) }))); }
    terminate() { this.closed = true; }
}
const wave = bars(Array.from({ length: 24 }, (_, i) => { const o = 100 + (i % 2 ? 5 : -5), c = o + (i % 2 ? 2 : -2); return [o, Math.max(o, c) + .1, Math.min(o, c) - .1, c]; }));
function batch(adapter: 'pivots' | 'displacement', input: any, options: any) { if (adapter === 'pivots')
    return pivots(input, options); return { atr: atr(input.bars.slice(0, closedPrefix(input).length), options?.period ?? defaultDisplacement.period), impulses: displacement(input, options) }; }
for (const adapter of ['displacement', 'pivots'] as const)
    test(`${adapter}: every prefix, batch, edge data, options and transport hardening`, async () => {
        const configs = adapter === 'displacement' ? [undefined, ...[1, 3, 14].map(period => ({ period, bodyRatio: .1, atrMultiple: .1 }))] : [...[[1, 1], [1, 3], [3, 1], [2, 3]].flatMap(([left, right]) => ['swing', 'internal'].map(scale => ({ left, right, scale, equalPolicy: 'reject' })))];
        const dual = bars([[10, 11, 9, 10], [10, 15, 5, 10], [10, 11, 9, 10], [10, 11, 9, 10]]), flat = bars(Array(16).fill([0, 0, 0, 0]));
        for (const input of [wave, reflected(wave), dual, flat, ...[1e-8, 1e8].map(scale => ({ ...wave, tickSize: scale * .1, bars: wave.bars.map(b => ({ ...b, open: b.open * scale, close: b.close * scale, high: b.high * scale, low: b.low * scale })) })), { ...wave, asOf: 100000, bars: wave.bars.map((b, i) => ({ ...b, time: i * 120, closeTime: i * 120 + 60, availableAt: i * 120 + 70 })) }])
            for (const options of configs) {
                const p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, adapter));
                await c.request({ kind: 'init', input: { ...input, bars: [] }, options: options as any });
                let saved = c.snapshot(), copy = structuredClone(saved);
                for (let n = 1; n <= input.bars.length; n++) {
                    await c.request({ kind: 'append', bars: [input.bars[n - 1]], asOf: input.asOf });
                    expect(isDeepStrictEqual(c.snapshot(), batch(adapter, { ...input, bars: input.bars.slice(0, n) }, options))).toBe(true);
                    expect(saved).toEqual(copy);
                    saved = c.snapshot();
                    copy = structuredClone(saved);
                }
                c.terminate();
            }
    });
for (const adapter of ['displacement', 'pivots'] as const)
    test(`${adapter}: delayed/open/snapshot, reset failure, overflow/resync and cleanup`, async () => {
        const options: any = adapter === 'pivots' ? { left: 1, right: 1, scale: 'swing', equalPolicy: 'reject' } : { period: 3, bodyRatio: .1, atrMultiple: .1 };
        const p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, adapter));
        const delayed = { ...wave, asOf: 0, bars: wave.bars.map(b => ({ ...b, availableAt: 9000 })) };
        await c.request({ kind: 'init', input: delayed, options });
        await c.request({ kind: 'advance', asOf: 9000 });
        expect(c.snapshot()).toEqual(batch(adapter, { ...delayed, asOf: 9000 }, options));
        const open = { ...wave, bars: wave.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) };
        await c.request({ kind: 'reset', input: open, options });
        expect(c.snapshot()).toEqual(batch(adapter, open, options));
        await c.request({ kind: 'updateOpen', index: 3, bar: wave.bars[3], asOf: wave.asOf });
        expect(c.snapshot()).toEqual(batch(adapter, wave, options));
        await c.request({ kind: 'updateSnapshot', input: wave });
        const seq = (c as any).seq, epoch = (c as any).epoch, consumer = (c as any).consumer, last = p.last;
        await expect(c.request({ kind: 'reset', input: wave, options: { ...options, ...(adapter === 'pivots' ? { left: 0 } : { period: 0 }) } })).rejects.toThrow();
        expect((c as any).seq).toBe(seq);
        expect((c as any).epoch).toBe(epoch);
        expect((c as any).consumer).toBe(consumer);
        expect(p.last).toBe(last);
        await c.request({ kind: 'reset', input: { ...wave, bars: [] }, options, journalCapacity: 1 });
        await expect(c.request({ kind: 'append', bars: wave.bars, asOf: wave.asOf })).rejects.toThrow();
        await c.request({ kind: 'resync' });
        expect(c.snapshot()).toEqual(batch(adapter, wave, options));
        p.hold = true;
        const pending = c.request({ kind: 'advance', asOf: 10000 }), r = structuredClone(p.last);
        r.adapter = 'fvg';
        p.dispatchEvent(new MessageEvent('message', { data: r }));
        await expect(pending).rejects.toThrow();
        expect(c.state).toBe('faulted');
        p.hold = false;
        await c.request({ kind: 'resync' });
        await c.request({ kind: 'dispose' });
        expect(p.closed).toBe(true);
        expect((c as any).consumer).toBeUndefined();
    });
test('New budgets: exact nested objects/characters, input bounds and reset recovery', async () => { for (const adapter of ['displacement', 'pivots'] as const) {
    const limit = adapterLimits[adapter];
    expect(() => checkPayload(adapter, 'x'.repeat(limit.characters))).not.toThrow();
    expect(() => checkPayload(adapter, { ['x'.repeat(limit.characters + 1)]: 0 })).toThrow('LIMIT');
    expect(() => checkPayload(adapter, { history: Array.from({ length: limit.payloadItems }, () => ({})) })).toThrow('LIMIT');
    const options: any = adapter === 'pivots' ? { left: 1, right: 1, scale: 'internal', equalPolicy: 'reject' } : undefined, p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, adapter));
    await expect(c.request({ kind: 'init', input: { ...wave, bars: Array(limit.history + 1).fill(wave.bars[0]) }, options })).rejects.toThrow('LIMIT');
    expect(p.last).toBeUndefined();
    await c.request({ kind: 'init', input: wave, options });
    await expect(c.request({ kind: 'append', bars: Array(limit.packet + 1).fill(wave.bars[0]), asOf: 9000 })).rejects.toThrow('LIMIT');
    expect(c.state).toBe('ready');
    c.terminate();
} });
