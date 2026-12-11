import {workerCleanup} from './helpers/worker-cleanup';
const trackWorker=workerCleanup();
import { test, expect } from 'bun:test';
import { isDeepStrictEqual } from 'node:util';
import { SmcWorkerClient } from '../src/trading-intelligence/workers/client';
import { createWorkerDispatcher } from '../src/trading-intelligence/workers/dispatcher';
import { adapterLimits, checkPayload, contextFor } from '../src/trading-intelligence/workers/adapters';
import { structure } from '../src/trading-intelligence/smc/structure';
import { liquidity } from '../src/trading-intelligence/smc/liquidity';
import { referenceStructure } from './helpers/structure-reference';
import { referenceLiquidity } from './helpers/liquidity-reference';
import { bars, lifecycle, expansion, reflected, highSeed } from './fixtures/liquidity/golden';
import { candles, prices, pivotOptions } from './fixtures/smc-validation/structure';
class Port extends EventTarget {
    dispatch = createWorkerDispatcher();
    last: any;
    hold = false;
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
} expect(ba.has(y)).toBe(false); ab.set(x, y); ba.set(y, x); expect(Object.keys(x).sort()).toEqual(Object.keys(y).sort()); for (const k of Object.keys(x))
    visit(x[k], y[k]); }; visit(a, b); }
const batch = (a: 'structure' | 'liquidity', i: any, o: any) => a === 'structure' ? structure(i, o.pivot, o.structure) : liquidity(i, o);
const ref = (a: 'structure' | 'liquidity', i: any, o: any) => a === 'structure' ? referenceStructure(i, o.pivot, o.structure) : referenceLiquidity(i, o);
async function prefixes(adapter: 'structure' | 'liquidity', input: any, options: any) { const c = trackWorker(new SmcWorkerClient(new Port(), 1000, adapter)); await c.request({ kind: 'init', input: { ...input, bars: [] }, options }); for (let n = 1; n <= input.bars.length; n++) {
    const old = c.snapshot(), copy = structuredClone(old);
    await c.request({ kind: 'append', bars: [input.bars[n - 1]], asOf: input.asOf });
    const part = { ...input, bars: input.bars.slice(0, n) }, expected = batch(adapter, part, options);
    expect(isDeepStrictEqual(c.snapshot(), expected)).toBe(true);
    expect(c.snapshot()).toEqual(ref(adapter, part, options));
    aliases(c.snapshot(), expected);
    expect(old).toEqual(copy);
} c.terminate(); }
test('Structure prefixes/frozen: legacy, protected reactivation, priority, mirrors, asymmetric/equal', async () => {
    const reactivation = bars([...prices.slice(0, 7).map(p => [p, p, p, p]), [14.1, 15, 9.9, 9.9], [14.2, 15, 14.2, 14.2]]);
    for (const input of [candles(prices), reactivation, bars([[10, 11, 9, 10], [10, 15, 5, 10], [10, 11, 9, 10], [10, 11, 9, 10]])])
        for (const data of [input, reflected(input)])
            for (const [left, right] of [[1, 1], [1, 3], [3, 1], [2, 3]])
                for (const o of [0, 1, { changeLevel: 'last' }, { changeLevel: 'protected', breakComparison: 'beyond' }])
                    await prefixes('structure', data, { pivot: { ...pivotOptions, left, right }, structure: o });
});
test('Liquidity prefixes/reference: lifecycle, multi-stream, groups and tick/percent/previous ATR', async () => {
    const reset = bars([...highSeed, [9, 10.1, 8, 9], [8, 9, 7, 8], [9, 10.1, 8, 9]]);
    for (const input of [lifecycle, expansion, reset])
        for (const data of [input, reflected(input)])
            for (const tolerance of [{ mode: 'ticks', value: 1 }, { mode: 'percent', value: 2 }, ...[1, 3, 14].map(atrPeriod => ({ mode: 'atr', value: .1, atrPeriod }))])
                for (const streams of [[pivotOptions], [pivotOptions, { ...pivotOptions, scale: 'internal', left: 2, right: 1 }]])
                    await prefixes('liquidity', data, { pivots: streams, tolerance, reactivateAfterSweepBars: 1, maxAgeBars: 8, maxGroupAgeBars: 4, maxDistanceBars: 4 });
});
for (const adapter of ['structure', 'liquidity'] as const)
    test(`${adapter}: preflight overflow, invalid reset/append, delayed/open, faults and budgets`, async () => {
        const options: any = adapter === 'structure' ? { pivot: pivotOptions, structure: { changeLevel: 'protected' } } : { pivots: [pivotOptions] }, p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, adapter));
        const invalids: any[] = adapter === 'structure' ? [{ pivot: { ...pivotOptions, left: 0 } }, { pivot: pivotOptions, structure: -1 }, { pivot: pivotOptions, structure: { equalToleranceTicks: 2 } }, { pivot: pivotOptions, structure: { breakTicks: 2 } }] : ['penetrationTicks', 'sweepReturnTicks', 'runTicks', 'invalidationTicks'].map(k => ({ ...options, [k]: 2 })).concat([{ ...options, tolerance: { mode: 'ticks', value: 2 } }, { pivots: [{ ...pivotOptions, right: 0 }] }]);
        const huge = { ...lifecycle, tickSize: 1e308 };
        for (const opts of invalids) {
            await expect(c.request({ kind: 'init', input: huge, options: opts })).rejects.toThrow();
            expect(c.state).toBe('uninitialized');
            expect((c as any).seq).toBe(0);
            expect(p.last).toBeUndefined();
        }
        await c.request({ kind: 'init', input: { ...lifecycle, bars: lifecycle.bars.slice(0, 3) }, options });
        const old = c.snapshot(), epoch = (c as any).epoch, seq = (c as any).seq, consumer = (c as any).consumer, last = p.last;
        await expect(c.request({ kind: 'reset', input: huge, options: invalids[0] })).rejects.toThrow();
        expect(c.snapshot()).toEqual(old);
        expect((c as any).epoch).toBe(epoch);
        expect((c as any).seq).toBe(seq);
        expect((c as any).consumer).toBe(consumer);
        expect(p.last).toBe(last);
        await c.request({ kind: 'append', bars: lifecycle.bars.slice(3), asOf: lifecycle.asOf });
        expect(c.snapshot()).toEqual(batch(adapter, lifecycle, options));
        const packet = { ...lifecycle, asOf: 0, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 9000 })) };
        await c.request({ kind: 'reset', input: packet, options });
        await c.request({ kind: 'advance', asOf: 9000 });
        expect(c.snapshot()).toEqual(ref(adapter, { ...packet, asOf: 9000 }, options));
        const open = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) };
        await c.request({ kind: 'reset', input: open, options });
        await c.request({ kind: 'updateOpen', index: 3, bar: lifecycle.bars[3], asOf: lifecycle.asOf });
        await c.request({ kind: 'updateSnapshot', input: lifecycle });
        expect(c.snapshot()).toEqual(batch(adapter, lifecycle, options));
        await c.request({ kind: 'reset', input: { ...lifecycle, bars: [] }, options, journalCapacity: 1 });
        await expect(c.request({ kind: 'append', bars: lifecycle.bars, asOf: lifecycle.asOf })).rejects.toThrow();
        await c.request({ kind: 'resync' });
        aliases(c.snapshot(), batch(adapter, lifecycle, options));
        p.hold = true;
        const job = c.request({ kind: 'advance', asOf: 10000 });
        p.deliver({ ...p.last, adapter: 'fvg' });
        await expect(job).rejects.toThrow();
        expect(() => c.snapshot()).toThrow();
        p.hold = false;
        await c.request({ kind: 'resync' });
        const stale = p.last;
        await c.request({ kind: 'reset', input: { ...lifecycle, version: 'next' }, options });
        p.deliver(stale);
        expect(c.snapshot()).toEqual(batch(adapter, { ...lifecycle, version: 'next' }, options));
        const limit = adapterLimits[adapter];
        expect(() => checkPayload(adapter, 'x'.repeat(limit.characters))).not.toThrow();
        expect(() => checkPayload(adapter, { history: Array.from({ length: limit.payloadItems }, () => ({})) })).toThrow('LIMIT');
        await expect(c.request({ kind: 'reset', input: { ...lifecycle, bars: [], version: 'x'.repeat(limit.characters + 1) }, options })).rejects.toThrow('LIMIT');
        expect(p.last.ok).toBe(false);
        expect('payload' in p.last).toBe(false);
        await c.request({ kind: 'reset', input: lifecycle, options });
        await c.request({ kind: 'dispose' });
        expect(p.closed).toBe(true);
        expect((c as any).consumer).toBeUndefined();
    });
test('Liquidity expiry/sealing events survive prefix replay and initial sync',async()=>{
 const input=bars([...expansion.bars.map(b=>[b.open,b.high,b.low,b.close]),...Array(5).fill([8,9,7,8])]),options={pivots:[pivotOptions],maxAgeBars:2,maxGroupAgeBars:2,maxDistanceBars:2,penetrationTicks:100,runTicks:100};
 await prefixes('liquidity',input,options);const c=trackWorker(new SmcWorkerClient(new Port(),1000,'liquidity'));await c.request({kind:'init',input,options});expect(c.snapshot().events.some(e=>e.kind==='expired')).toBe(true);expect(c.snapshot().events.some(e=>e.kind==='sealed')).toBe(true);aliases(c.snapshot(),liquidity(input,options));c.terminate();
});
