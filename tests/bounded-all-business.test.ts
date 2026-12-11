import { test, expect } from 'bun:test';
import { BoundedStagingConsumer } from '../src/trading-intelligence/smc/bounded-staging';
import { BoundedSyncProducer } from '../src/trading-intelligence/smc/bounded-sync';
import { adapters } from '../src/trading-intelligence/workers/adapters';
import { allAdapters, workload } from '../scripts/helpers/memory-workloads';
import { assertGraphEqual } from '../scripts/helpers/memory-audit';
import * as ifvg from './fixtures/ifvg/golden';
import * as bpr from './fixtures/bpr/golden';
import * as ob from './fixtures/order-block/golden';
import * as dr from './fixtures/dealing-range/golden';
const tiny = { chunkNodes: 3, chunkEdges: 10, chunkBytes: 32768, chunkUtf8: 16384 };
function pump(p: any, c: any) { try {
    c.begin(p.checkpoint);
    while (p.status === 'open') {
        const chunk = p.pull();
        c.apply(structuredClone(chunk));
        p.acknowledge(chunk.sequence);
    }
    return c.commit();
}
finally {
    p.close();
} }
for (const adapter of allAdapters)
    test(`Business ${adapter}: formation/ordinary/sticky prefix equality and resealed fault matrix`, () => {
        const scenarios = ['ordinary', ...(['ifvg', 'bpr', 'order-block'].includes(adapter) ? ['formation', 'sticky'] : [])];
        for (const scenario of scenarios) {
            const { input, command } = workload(adapter, 70, scenario), e: any = adapters[adapter].create({ ...input, bars: [] }, command), c = new BoundedStagingConsumer(adapter);
            for (let n = 0; n <= input.bars.length; n++) {
                if (n)
                    e.append([input.bars[n - 1]], input.asOf);
                const previous = c.lastKnown(), before = previous && structuredClone(previous.payload);
                const pub = pump(e.openBoundedSync(tiny), c);
                expect(pub.validation).not.toBe('structural-only');
                const raw = e.openDeltaSession().synchronize();
                raw.sessionId = pub.payload.sessionId;
                raw.generation = pub.payload.generation;
                if (adapter === 'order-block')
                    assertGraphEqual(adapters[adapter].consumer(raw).snapshot(), pub.payload.result);
                else
                    assertGraphEqual(raw, pub.payload);
                if (previous)
                    assertGraphEqual(before, previous.payload);
            }
            c.dispose();
        }
    }, 30000);
function refusal(adapter: any, input: any, command: any, mutations: ((r: any) => void)[]) {
    const e: any = adapters[adapter as keyof typeof adapters].create(input, command), c = new BoundedStagingConsumer(adapter), old = pump(e.openBoundedSync(), c), saved = structuredClone(old.payload);
    for (const mutate of mutations) {
        const source = e.openBoundedSync(), cp = source.checkpoint;
        source.close();
        const r = structuredClone(old.payload);
        r.sessionId = cp.sessionId;
        r.generation = cp.generation;
        mutate(r);
        const forged = new BoundedSyncProducer(cp, () => r);
        expect(() => pump(forged, c)).toThrow();
        expect(c.state).toBe('faulted');
        expect(c.lastKnown()).toBe(old);
        assertGraphEqual(saved, old.payload);
        expect(c.diagnostics.stagingNodes).toBe(0);
        expect(c.diagnostics.stagingSlots).toBe(0);
        expect(c.diagnostics.timerActive).toBe(false);
    }
    c.dispose();
}
for (const adapter of ['ifvg', 'bpr', 'displacement', 'pivots', 'structure', 'dealing-range', 'order-block'] as const)
    test(`Resealed ${adapter}: geometry/identity/lifecycle/chronology/alias/dense faults`, () => {
        const fixture = workload(adapter, 80, adapter === 'bpr' ? 'formation' : adapter === 'ifvg' ? 'sticky' : 'ordinary');
        const mutations: ((r: any) => void)[] = adapter === 'ifvg' ? [
            r => r.result.zones[0].ce++, r => r.result.candidates[0].sourceInvalidationId = 'missing', r => r.result.observations[0].id = 'missing', r => r.result.zones[0].activationId = 'missing', r => r.result.sourceFvgs[0].transitions[0].depth = .5,
            r => r.result.zones[0].history[0].depth = .5, r => r.result.zones[0].history[1].depth = .5, r => r.result.observations.length++,
        ] : adapter === 'bpr' ? [
            r => r.result.zones[0].width++, r => r.result.zones[0].ce++, r => r.result.zones[0].parentConfirmationIndices.push(0), r => r.result.zones[0].bullishFvgId = 'missing', r => r.result.zones[0].history[0] = structuredClone(r.result.zones[0].history[0]), r => r.result.zones[0].history[1].position = 'invalid', r => r.result.events.length++,
        ] : adapter === 'displacement' ? [
            r => r.result.atr[0].value = -1, r => r.result.atr[0].value = undefined, r => r.result.atr.pop(), r => r.result.impulses[0].baselineAtr++, r => r.result.impulses[0].id = 'bad', r => r.result.atr[1].time = r.result.atr[0].time, r => r.result.impulses.length++,
        ] : adapter === 'pivots' ? [
            r => r.result[0].price = NaN, r => r.result[0].options.left++, r => r.result[0].confirmationIndex--, r => r.result.reverse(), r => r.result[0].options.extra = true, r => r.result.length++,
        ] : adapter === 'structure' ? [
            r => r.levels[0].pivotId = 'missing', r => r.states.at(-1).trend = r.states.at(-1).trend === 'bullish' ? 'bearish' : 'bullish', r => r.events.splice(r.events.findIndex((e: any) => !['BOS', 'CHoCH'].includes(e.kind)), 1), r => r.states.length++, r => r.events[0].price++,
        ] : adapter === 'dealing-range' ? [
            r => r.ranges[0].fibonacci[0].price++, r => r.ranges[0].ote.level++, r => r.ranges[0].eq++, r => r.observations[0].inOte = !r.observations[0].inOte, r => r.observations.splice(0, 1), r => r.exclusions.length++,
        ] : [
            r => r.result.zones[0].width++, r => r.result.candidates[0].structureEvent.id = 'bad', r => r.result.zones[0].source = { ...r.result.zones[0].source }, r => r.result.events[0].depth = .3, r => r.result.zones[0].history[0] = structuredClone(r.result.zones[0].history[0]), r => r.result.candidates.length++,
        ];
        refusal(adapter, fixture.input, fixture.command, mutations);
    }, 30000);
test('OB/Breaker golden, optional filters, mirrors and prefixes reuse independent reference', () => {
    const options = { structures: [{ pivot: ob.obPivot }], displacement: ob.obImpulse, allowChoch: true };
    for (const input of [ob.obLifecycle, ob.obMirror(ob.obLifecycle), ob.obBreakerCancelled, ob.obBreakerExpired, ob.obDelayedFilters]) {
        for (let n = 0; n <= input.bars.length; n++) {
            const part = { ...input, bars: input.bars.slice(0, n) }, e: any = adapters['order-block'].create(part, { options }), c = new BoundedStagingConsumer('order-block');
            const pub = pump(e.openBoundedSync(tiny), c);
            assertGraphEqual(e.snapshot(), pub.payload.result);
            expect(pub.payload.result).toEqual(referenceOrderBlocks(smc.prepareOrderBlocks(part, options)));
            c.dispose();
        }
    }
}, 30000);
import * as smc from '../src/trading-intelligence/smc';
import { atr } from '../src/trading-intelligence/math';
import { closedPrefix } from '../src/trading-intelligence/smc/contracts';
import { referenceIfvg } from './helpers/ifvg-reference';
import { referenceBpr } from './helpers/bpr-reference';
import { referenceFvg } from './helpers/fvg-reference';
import { referenceLiquidity } from './helpers/liquidity-reference';
import { referenceStructure } from './helpers/structure-reference';
import { referenceDealingRanges } from './helpers/dealing-range-reference';
import { referenceOrderBlocks } from './helpers/order-block-reference';
function reference(adapter: string, input: any, o: any, command: any): any {
    switch (adapter) {
        case 'fvg': return referenceFvg(input, command.minTicks ?? 1, command.displacement);
        case 'ifvg': return referenceIfvg(input, o);
        case 'bpr': return referenceBpr(input, o);
        case 'liquidity': return referenceLiquidity(input, o);
        case 'structure': return referenceStructure(input, o.pivot, o.structure);
        case 'dealing-range': return referenceDealingRanges(input, o);
        case 'order-block': return referenceOrderBlocks(smc.prepareOrderBlocks(input, o));
        case 'pivots': return smc.pivots(input, o);
        case 'displacement': return { atr: atr(input.bars.slice(0, closedPrefix(input).length), o.period), impulses: smc.displacement(input, o) };
    }
}
for (const adapter of allAdapters)
    test(`All business reference ${adapter}: every small prefix, mirrors and delayed data`, () => {
        const fixture = workload(adapter, 16, 'ordinary');
        for (const mirror of [false, true])
            for (const delayed of [false, true])
                for (let n = 0; n <= 16; n++) {
                    const input = { ...fixture.input, asOf: delayed ? fixture.input.asOf - 1 : fixture.input.asOf, bars: fixture.input.bars.slice(0, n).map((b, i) => ({ ...b, ...(mirror ? { open: -b.open, high: -b.low, low: -b.high, close: -b.close } : {}), ...(delayed ? { availableAt: fixture.input.asOf, closed: i !== n - 1 } : {}) })) };
                    const e: any = adapters[adapter].create(input, fixture.command), c = new BoundedStagingConsumer(adapter), pub = pump(e.openBoundedSync(tiny), c);
                    const result = adapter === 'order-block' ? pub.payload.result : adapters[adapter].consumer(pub.payload as any).snapshot();
                    expect(result).toEqual(reference(adapter, input, fixture.command.options, fixture.command));
                    c.dispose();
                }
    }, 30000);
test('IFVG/BPR golden lifecycle, expiry, filled inversion and gap models', () => {
    for (const adapter of ['ifvg', 'bpr'] as const) {
        const fixture = adapter === 'ifvg' ? ifvg : bpr;
        for (const source of [fixture.lifecycle, fixture.mirror(fixture.lifecycle)])
            for (const options of adapter === 'ifvg' ? [{}, { sourceMaxAgeBars: 2, candidateWaitBars: 1, maxAgeBars: 2 }, { breakTicks: 1000, maxAgeBars: 1 }] : [{}, { maxAgeBars: 2, maxFormationDistanceBars: 5 }]) {
                for (let n = 0; n <= source.bars.length; n++) {
                    const input = { ...source, bars: source.bars.slice(0, n) }, e: any = adapters[adapter].create(input, { options }), c = new BoundedStagingConsumer(adapter), pub = pump(e.openBoundedSync(tiny), c);
                    expect(pub.payload.result).toEqual(adapter === 'ifvg' ? referenceIfvg(input, options) : referenceBpr(input, options));
                    c.dispose();
                }
            }
    }
}, 30000);
