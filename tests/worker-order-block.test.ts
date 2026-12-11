import {workerCleanup} from './helpers/worker-cleanup';
const trackWorker=workerCleanup();
import { isDeepStrictEqual } from 'node:util';
import { SmcWorkerClient } from '../src/trading-intelligence/workers/client';
import { createWorkerDispatcher } from '../src/trading-intelligence/workers/dispatcher';
class Port extends EventTarget {
    dispatch = createWorkerDispatcher();
    postMessage(r: any) { const value = structuredClone(this.dispatch(structuredClone(r))); queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: value }))); }
    terminate() { }
}
function aliasGraph(a: any, b: any) { const ab = new Map(), ba = new Map(); const visit = (x: any, y: any) => { if (!x || typeof x !== 'object') {
    expect(Object.is(x, y)).toBe(true);
    return;
} if (ab.has(x)) {
    expect(ab.get(x)).toBe(y);
    return;
} expect(ba.has(y)).toBe(false); ab.set(x, y); ba.set(y, x); expect(Object.keys(x).sort()).toEqual(Object.keys(y).sort()); for (const k of Object.keys(x))
    visit(x[k], y[k]); }; visit(a, b); }
import { expect, test } from 'bun:test';
import { IncrementalOrderBlockEngine, orderBlocks, prepareOrderBlocks } from '../src/trading-intelligence/smc';
import type { SmcInput, OrderBlockOptions, OrderBlockStats } from '../src/trading-intelligence/smc';
import { referenceOrderBlocks } from './helpers/order-block-reference';
import * as g from './fixtures/order-block/golden';
import { orderBlockPerformanceInput } from './fixtures/order-block/performance';
const base: OrderBlockOptions = { structures: [{ pivot: g.obPivot }], displacement: g.obImpulse };
async function prefixes(input: SmcInput, options: any) {
    const p = new Port(), c = trackWorker(new SmcWorkerClient(p, 1000, 'order-block'));
    await c.request({ kind: 'init', input: { ...input, bars: [] }, options });
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            await c.request({ kind: 'append', bars: [input.bars[n - 1]], asOf: input.asOf });
        const part = { ...input, bars: input.bars.slice(0, n) }, value = c.snapshot(), expected = orderBlocks(part, options);
        expect(isDeepStrictEqual(value, expected)).toBe(true);
        expect(value).toEqual(referenceOrderBlocks(prepareOrderBlocks(part, options)));
        aliasGraph(value, expected);
    }
    const result = c.snapshot();
    c.terminate();
    return result;
}
test('Каждый prefix/reference: все зависимости, multi-stream/BOS/CHoCH, геометрия и mirrors', async () => {
    const configs: OrderBlockOptions[] = [base, { ...base, allowChoch: true, geometry: 'body' },
        { ...base, fvg: { required: true, requireActive: true } }, { ...base, fvg: { required: true, requireActive: false } },
        { ...base, sweep: { required: true, options: { pivots: [g.obPivot] }, scales: ['swing'], sources: ['single'] } },
        { ...base, fvg: { required: true }, sweep: { required: true, options: { pivots: [g.obPivot, { ...g.obPivot, scale: 'internal' }], tolerance: { mode: 'atr', value: .1, atrPeriod: 3 } }, scales: ['internal', 'swing'], sources: ['single', 'group'] } },
        { ...base, allowChoch: true, breaker: { requireStructure: true }, structures: [{ pivot: g.obPivot }, { pivot: { ...g.obPivot, scale: 'internal' }, structure: { changeLevel: 'protected' } }] },
        { ...base, invalidation: { mode: 'wick', ticks: 1, comparison: 'beyond' }, confirmationWaitBars: 0, maxAgeBars: 2 }];
    for (const input of [g.obLifecycle, g.obDelayedFilters, g.obInactiveFvg])
        for (const data of [input, g.obMirror(input)])
            for (const options of configs)
                await prefixes(data, options);
    const r = await prefixes(g.obLifecycle, base), z = r.zones.find(z => z.kind === 'order-block' && z.structureEvent?.index === 6)!;
    expect(z.history.map(e => [e.index, e.state, e.depth])).toEqual(g.expectedObLifecycle.map(x => [x[0], x[1], expect.closeTo(x[2], 10)]));
    expect(r.breakerCandidates[0].history.map(e => [e.index, e.state])).toEqual([[13, 'candidate'], [14, 'confirmed']]);
});
test('Source selection/pending/expiry/epsilon, gaps, cancelled breakers', async () => {
    for (const input of [g.obNoBreak(), g.obNoOpposite(), g.obGap(), g.obSeveralOpposite, g.obSeveralImpulses, g.obSeveralBreaks, g.obViolatedBeforeConfirmation, g.obBreakerCancelled, g.obBreakerExpired, g.obWickViolation, g.obExactInvalidationTick])
        for (const data of [input, g.obMirror(input)])
            for (const options of [base, { ...base, allowChoch: true, breaker: { waitBars: 1, requireStructure: true }, fvg: { required: true }, maxSourceAgeBars: 2 }])
                await prefixes(data, options);
    const narrow = structuredClone(g.obLifecycle);
    narrow.bars[8].low = 12.8 + 1.5e-10;
    narrow.bars[9].low = 12.8 + .75e-10;
    await prefixes(narrow, base);
    await prefixes(g.obMirror(narrow), base);
    for (const tickSize of [.1, .2, 1e-8])
        await prefixes({ ...g.obLifecycle, tickSize }, base);
    for (const scenario of ['many-candidates', 'sticky-contact'] as const) {
        const x = orderBlockPerformanceInput(45, scenario);
        await prefixes(x.input, x.options);
    }
});
test('Open/delayed/packet/asOf, reset/revisions/options и immutable snapshots', async () => {
    const options = { ...base, fvg: { required: true }, sweep: { required: true, options: { pivots: [g.obPivot] } } };
    for (const packet of [false, true]) {
        const input = { ...g.obDelayedFilters, asOf: 10000, bars: g.obDelayedFilters.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 5 ? 5000 : b.availableAt })) };
        const e = new IncrementalOrderBlockEngine({ ...input, bars: [], asOf: 0 }, options);
        e.append(input.bars.slice(0, 5), 300);
        e.append(input.bars.slice(5), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            expect(e.snapshot()).toEqual(referenceOrderBlocks(prepareOrderBlocks({ ...input, asOf }, options)));
        }
    }
    const original = g.obLifecycle, open = { ...original, bars: original.bars.map((b, i) => i === 7 ? { ...b, closed: false } : b) }, e = new IncrementalOrderBlockEngine(open, base), old = e.snapshot(), json = JSON.stringify(old);
    e.updateOpen(7, { ...open.bars[7], high: 100 }, open.asOf);
    expect(e.snapshot()).toEqual(orderBlocks(open, base));
    e.updateOpen(7, original.bars[7], open.asOf);
    expect(e.snapshot()).toEqual(orderBlocks(original, base));
    expect(JSON.stringify(old)).toBe(json);
    const revision = { ...original, version: 'v2', bars: original.bars.map((b, i) => i === 0 ? { ...b, high: 99 } : b) };
    expect(() => e.updateSnapshot(revision)).toThrow();
    expect(() => e.updateSnapshot({ ...revision, version: original.version })).toThrow();
    expect(() => e.updateSnapshot({ ...original, tickSize: .2 })).toThrow();
    expect(() => e.advance(0)).toThrow();
    for (const p of [options, {}, { ...base, geometry: 'body' as const }]) {
        e.reset(revision, p);
        expect(e.snapshot()).toEqual(orderBlocks(revision, p));
    }
    const s = new IncrementalOrderBlockEngine({ ...original, bars: [], asOf: 0 }, base);
    for (const asOf of [180, 420, original.asOf]) {
        s.updateSnapshot({ ...original, asOf });
        expect(s.snapshot()).toEqual(orderBlocks({ ...original, asOf }, base));
    }
});
