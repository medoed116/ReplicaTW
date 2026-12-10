import { expect, test } from 'bun:test';
import { structure, displacement, fairValueGaps, liquidity, orderBlocks, prepareOrderBlocks, type OrderBlockOptions, type OrderBlockResult, type SmcInput } from '../src/trading-intelligence/smc';
import { referenceOrderBlocks } from './helpers/order-block-reference';
import { obLifecycle, obDelayedFilters, obPivot, obImpulse, obMirror, expectedObStructure, expectedObImpulses, expectedObFvgs, expectedFilterSetup, obNoOpposite, obNoBreak, obSeveralOpposite, obSeveralImpulses, obSeveralBreaks, obViolatedBeforeConfirmation, expectedObGeometry, expectedObLifecycle, expectedBreakerLifecycle, obGap, obBreakerCancelled, obBreakerExpired, obInactiveFvg, obWickViolation, obExactInvalidationTick, } from './fixtures/order-block/golden';
const mirroredKind = { HH: 'LL', HL: 'LH', EH: 'EL', LL: 'HH', BOS: 'BOS', CHoCH: 'CHoCH' } as const;
const options: OrderBlockOptions = { structures: [{ pivot: obPivot, structure: { changeLevel: 'last' } }], displacement: obImpulse };
const expectedParameters = {
    structures: [{ pivot: obPivot, structure: { equalToleranceTicks: 1, breakTicks: 1, breakComparison: 'at-least', changeLevel: 'last' } }],
    displacement: obImpulse, allowChoch: false, searchBars: 8, maxDisplacementToStructureBars: 3,
    maxSourceAgeBars: 12, confirmationWaitBars: 3, geometry: 'full-range', minSizeTicks: 1,
    invalidation: { mode: 'close', ticks: 0, comparison: 'at-least' }, maxAgeBars: undefined,
    fvg: null, sweep: null, breaker: { enabled: true, requireStructure: false, waitBars: 10 },
};
function checkEveryPrefix(input: SmcInput, settings: OrderBlockOptions): void {
    const full = orderBlocks(input, settings);
    expect(full).toEqual(referenceOrderBlocks(prepareOrderBlocks(input, settings)));
    for (let n = 0; n <= input.bars.length; n++) {
        const prefix = { ...input, bars: input.bars.slice(0, n) }, actual = orderBlocks(prefix, settings);
        expect(actual).toEqual(referenceOrderBlocks(prepareOrderBlocks(prefix, settings)));
        expect(actual.events).toEqual(full.events.filter(e => e.index < n));
        expect(actual.zones).toEqual(full.zones.filter(z => z.createdIndex < n).map(z => ({ ...z, history: z.history.filter(e => e.index < n) })));
        expect(actual.candidates).toEqual(full.candidates.filter(c => c.createdIndex < n).map(c => ({ ...c, history: c.history.filter(e => e.index < n) })));
        expect(actual.breakerCandidates).toEqual(full.breakerCandidates.filter(c => c.createdIndex < n).map(c => ({ ...c, history: c.history.filter(e => e.index < n) })));
    }
}
function manualBreak(mirror: boolean, second = false) {
    const config = { pivotOptions: obPivot, equalToleranceTicks: 1, breakTicks: 1, breakComparison: 'at-least', changeLevel: 'last', tickSize: 0.1 };
    const prefix = `OB-SYNTH/1m/ob-golden-1/${JSON.stringify(config)}`;
    const pivotIndex = second ? 6 : 3, activationIndex = second ? 7 : 4, index = second ? 10 : 6;
    const pivotId = `OB-SYNTH/1m/ob-golden-1/${JSON.stringify(obPivot)}/${mirror ? 'low' : 'high'}/${pivotIndex * 60}`;
    const levelId = `${prefix}/level/structural/${pivotId}/${activationIndex}`, price = second ? 14.1 : 14;
    return { id: `${prefix}/${levelId}/BOS`, kind: 'BOS', direction: mirror ? 'bearish' : 'bullish',
        index, confirmedAt: (index + 1) * 60, availableAt: (index + 1) * 60,
        price: mirror ? -price : price, pivotId, pivotTime: pivotIndex * 60, levelId };
}
function primary(result: OrderBlockResult) {
    return result.zones.find(z => z.kind === 'order-block' && z.source.index === 5)!;
}
for (const mirror of [false, true]) {
    test(`Breaker: отмена, срок, структура и отключение инверсии, mirror=${mirror}`, () => {
        const reflected = (source: SmcInput) => mirror ? obMirror(source) : source;
        const cancelled = orderBlocks(reflected(obBreakerCancelled), options);
        expect(cancelled.breakerCandidates[0].history.map(e => [e.index, e.state])).toEqual([[13, 'candidate'], [14, 'invalidated']]);
        expect(cancelled.zones.filter(z => z.kind === 'breaker')).toEqual([]);
        checkEveryPrefix(reflected(obBreakerCancelled), options);
        const shortWait: OrderBlockOptions = { ...options, breaker: { enabled: true, requireStructure: false, waitBars: 1 } };
        const expired = orderBlocks(reflected(obBreakerExpired), shortWait);
        expect(expired.breakerCandidates[0].history.map(e => [e.index, e.state])).toEqual([[13, 'candidate'], [15, 'expired']]);
        expect(expired.zones.filter(z => z.kind === 'breaker')).toEqual([]);
        checkEveryPrefix(reflected(obBreakerExpired), shortWait);
        const structured: OrderBlockOptions = { ...options, breaker: { requireStructure: true } };
        const absent = orderBlocks(reflected(obLifecycle), structured);
        expect(absent.zones.filter(z => z.kind === 'breaker')).toEqual([]);
        expect(absent.breakerCandidates[0].history.map(e => [e.index, e.state])).toEqual([[13, 'candidate'], [16, 'invalidated']]);
        checkEveryPrefix(reflected(obLifecycle), structured);
        const allowed = { ...structured, allowChoch: true }, confirmed = orderBlocks(reflected(obLifecycle), allowed);
        const child = confirmed.zones.find(z => z.kind === 'breaker')!;
        expect(child.createdIndex).toBe(14);
        expect(child.breakerEvidence!.structureEvent!.kind).toBe('CHoCH');
        expect(child.breakerEvidence!.structureEvent!.index).toBe(13);
        expect(child.breakerEvidence!.structureEvent!.direction).toBe(mirror ? 'bullish' : 'bearish');
        expect(confirmed.zones.filter(z => z.kind === 'order-block').map(z => [z.createdIndex, z.source.index])).toEqual([[6, 5], [13, 6]]);
        expect(confirmed.breakerCandidates).toHaveLength(1); // Инвалидированный Breaker не порождает обратную цепочку.
        checkEveryPrefix(reflected(obLifecycle), allowed);
        const disabled: OrderBlockOptions = { ...options, breaker: { enabled: false } };
        expect(orderBlocks(reflected(obLifecycle), disabled).breakerCandidates).toEqual([]);
        checkEveryPrefix(reflected(obLifecycle), disabled);
    });
    test(`Свежесть FVG на конкретном баре, возраст, окна и численные границы, mirror=${mirror}`, () => {
        const reflected = (source: SmcInput) => mirror ? obMirror(source) : source;
        const required: OrderBlockOptions = { ...options, fvg: { required: true, requireActive: true } };
        const active = orderBlocks(reflected(obInactiveFvg), required);
        expect(active.zones.filter(z => z.kind === 'order-block').map(z => z.createdIndex)).toEqual([7]);
        expect(active.candidates[1].history.at(-1)!.reason).toBe('INACTIVE_FVG');
        const allowFilled: OrderBlockOptions = { ...required, fvg: { required: true, requireActive: false } };
        expect(orderBlocks(reflected(obInactiveFvg), allowFilled).zones.filter(z => z.kind === 'order-block').map(z => z.createdIndex)).toEqual([7, 8]);
        checkEveryPrefix(reflected(obInactiveFvg), required);
        checkEveryPrefix(reflected(obInactiveFvg), allowFilled);
        const shortAge = { ...options, maxAgeBars: 2 }, expired = primary(orderBlocks(reflected(obLifecycle), shortAge));
        expect(expired.history.map(e => [e.index, e.state, e.depth])).toEqual([[6, 'fresh', 0], [7, 'tested', 0], [8, 'partial', 0.5], [9, 'expired', 0.5]]);
        expect(orderBlocks(reflected(obLifecycle), shortAge).breakerCandidates).toEqual([]);
        checkEveryPrefix(reflected(obLifecycle), shortAge);
        const shortSource: OrderBlockOptions = { ...options, maxSourceAgeBars: 1, fvg: { required: true } };
        expect(orderBlocks(reflected(obDelayedFilters), shortSource).candidates.at(-1)!.history.at(-1)!.reason).toBe('SOURCE_TOO_OLD');
        checkEveryPrefix(reflected(obDelayedFilters), shortSource);
        const narrowSearch = { ...options, searchBars: 1 };
        expect(orderBlocks(reflected(obSeveralImpulses), narrowSearch).candidates[0].history.at(-1)!.reason).toBe('NO_SOURCE');
        checkEveryPrefix(reflected(obSeveralImpulses), narrowSearch);
        const zeroDistance = { ...options, maxDisplacementToStructureBars: 0 }, separated = orderBlocks(reflected(obSeveralBreaks), zeroDistance);
        expect(separated.zones.filter(z => z.kind === 'order-block').map(z => z.createdIndex)).toEqual([6]);
        expect(separated.candidates[1].history.at(-1)!.reason).toBe('NO_DISPLACEMENT');
        checkEveryPrefix(reflected(obSeveralBreaks), zeroDistance);
        const close = primary(orderBlocks(reflected(obWickViolation), options));
        expect(close.history.at(-1)!.state).toBe('full');
        const wick: OrderBlockOptions = { ...options, invalidation: { mode: 'wick', ticks: 1, comparison: 'at-least' } };
        expect(primary(orderBlocks(reflected(obWickViolation), wick)).history.at(-1)!.state).toBe('invalidated');
        const beyondWick: OrderBlockOptions = { ...wick, invalidation: { mode: 'wick', ticks: 1, comparison: 'beyond' } };
        expect(primary(orderBlocks(reflected(obWickViolation), beyondWick)).history.at(-1)!.state).toBe('full');
        const atLeast: OrderBlockOptions = { ...options, invalidation: { mode: 'close', ticks: 1, comparison: 'at-least' } };
        const beyond: OrderBlockOptions = { ...atLeast, invalidation: { mode: 'close', ticks: 1, comparison: 'beyond' } };
        expect(primary(orderBlocks(reflected(obExactInvalidationTick), atLeast)).history.at(-1)!.state).toBe('invalidated');
        expect(primary(orderBlocks(reflected(obExactInvalidationTick), beyond)).history.at(-1)!.state).toBe('full');
        for (const settings of [options, wick, beyondWick])
            checkEveryPrefix(reflected(obWickViolation), settings);
        for (const settings of [atLeast, beyond])
            checkEveryPrefix(reflected(obExactInvalidationTick), settings);
    });
    test(`Независимая история OB и Breaker с ручными ID, mirror=${mirror}`, () => {
        const input = mirror ? obMirror(obLifecycle) : obLifecycle;
        const result = orderBlocks(input, options), zone = primary(result);
        expect(result.parameters).toEqual(expectedParameters);
        expect(result.tickSize).toBe(0.1);
        expect(result.candidates).toHaveLength(1);
        expect(result.zones.filter(z => z.kind === 'order-block')).toHaveLength(1);
        const context = `OB-SYNTH/1m/ob-golden-1/${JSON.stringify({ ...expectedParameters, tickSize: 0.1 })}/order-block`;
        const event = manualBreak(mirror), candidateId = `${context}/candidate/${event.id}`;
        const zoneId = `${candidateId}/block`, activationId = `${zoneId}/activation/6`;
        expect(zone.id).toBe(zoneId);
        expect(zone.candidateId).toBe(candidateId);
        expect(zone.structureEvent).toEqual(event);
        expect(zone.impulse!.id).toBe(`OB-SYNTH/1m/ob-golden-1/${JSON.stringify({ ...obImpulse, tickSize: 0.1 })}/displacement/360`);
        expect(zone.impulse!.baselineAtr).toBeCloseTo(3.2, 12);
        expect(zone.source).toEqual({ id: 'OB-SYNTH/1m/ob-golden-1/candle/300', index: 5, time: 300,
            open: mirror ? -13.2 : 13.2, high: mirror ? -12.8 : 13.2, low: mirror ? -13.2 : 12.8, close: mirror ? -13 : 13 });
        expect(zone.low).toBe(mirror ? -13.2 : expectedObGeometry.full.low);
        expect(zone.high).toBe(mirror ? -12.8 : expectedObGeometry.full.high);
        expect(zone.width).toBeCloseTo(0.4, 12);
        expect(zone.midpoint).toBe(mirror ? -13 : 13);
        expect(zone.activation).toEqual({ id: activationId, index: 6, confirmedAt: 420, availableAt: 420 });
        expect(zone.history.map(e => [e.index, e.state, e.depth])).toEqual(expectedObLifecycle);
        const kinds = ['confirmed', 'tested', 'partial', 'full', 'tested', 'invalidated'] as const;
        const barDepth = [0, 0, 0.5, 1, 0, 1];
        expect(zone.history).toEqual(expectedObLifecycle.map(([index, state, depth], position) => ({
            id: `${activationId}/${kinds[position]}/${index}`, zoneId, activationId, kind: kinds[position],
            index, confirmedAt: (index + 1) * 60, availableAt: (index + 1) * 60, state, depth,
            barDepth: barDepth[position], overlap: index !== 6, gap: false,
            simultaneousId: `${context}/bar/${index}`, intrabarOrder: 'unknown',
        })));
        const candidate = result.candidates[0];
        expect(candidate.id).toBe(candidateId);
        expect(candidate.history.map(e => [e.id, e.index, e.state])).toEqual([
            [`${candidateId}/candidate/6`, 6, 'candidate'], [`${candidateId}/confirmed/6`, 6, 'confirmed'],
        ]);
        const breakerCandidateId = `${zoneId}/breaker-candidate/13`, breakerId = `${breakerCandidateId}/block`;
        const breaker = result.zones.find(z => z.kind === 'breaker')!;
        const breakerCandidate = result.breakerCandidates[0];
        expect(result.breakerCandidates).toHaveLength(1);
        expect(breakerCandidate.id).toBe(breakerCandidateId);
        expect(breakerCandidate.parentBlockId).toBe(zoneId);
        expect(breakerCandidate.history.map(e => [e.index, e.state])).toEqual(expectedBreakerLifecycle.slice(0, 2).map(([index, state]) => [index, state === 'fresh' ? 'confirmed' : state]));
        expect(breaker.id).toBe(breakerId);
        expect(breaker.parentBlockId).toBe(zoneId);
        expect(breaker.direction).toBe(mirror ? 'bullish' : 'bearish');
        expect(breaker.activation).toEqual({ id: `${breakerId}/activation/14`, index: 14, confirmedAt: 900, availableAt: 900 });
        expect(breaker.history.map(e => [e.index, e.state, e.depth])).toEqual(expectedBreakerLifecycle.slice(1));
        expect(breaker.breakerEvidence).toEqual({ invalidationEventId: `${activationId}/invalidated/13`, retestIndex: 14, structureEvent: undefined });
        checkEveryPrefix(input, options);
    });
    test(`Body, gap и выбор кандидата по ручным векторам, mirror=${mirror}`, () => {
        const input = mirror ? obMirror(obLifecycle) : obLifecycle;
        const body = primary(orderBlocks(input, { ...options, geometry: 'body' }));
        expect(body.low).toBe(mirror ? -13.2 : 13);
        expect(body.high).toBe(mirror ? -13 : 13.2);
        expect(body.midpoint).toBeCloseTo(mirror ? -13.1 : 13.1, 12);
        expect(body.width).toBeCloseTo(0.2, 12);
        expect(body.history.map(e => [e.index, e.state, e.depth])).toEqual([[6, 'fresh', 0], [7, 'tested', 0], [8, 'full', 1], [12, 'full', 1], [13, 'invalidated', 1]]);
        checkEveryPrefix(input, { ...options, geometry: 'body' });
        const reflected = (original: SmcInput) => mirror ? obMirror(original) : original;
        const gap = primary(orderBlocks(reflected(obGap()), options));
        expect(gap.history.map(e => [e.index, e.state, e.depth, e.overlap, e.gap])).toEqual([[6, 'fresh', 0, false, false], [7, 'invalidated', 1, false, true]]);
        checkEveryPrefix(reflected(obGap()), options);
        const variants = [
            [obNoOpposite(), 'NO_SOURCE'],
            [obViolatedBeforeConfirmation, 'INVALID_SOURCE'],
        ] as const;
        for (const [original, reason] of variants) {
            const source = reflected(original), out = orderBlocks(source, options);
            expect(out.zones).toHaveLength(0);
            expect(out.candidates[0].history.at(-1)!.reason).toBe(reason);
            checkEveryPrefix(source, options);
        }
        const noBreak = reflected(obNoBreak());
        expect(orderBlocks(noBreak, options).candidates).toHaveLength(0);
        checkEveryPrefix(noBreak, options);
        const absentImpulse = { ...options, displacement: { ...obImpulse, atrMultiple: 1000 } };
        expect(orderBlocks(input, absentImpulse).candidates[0].history.at(-1)!.reason).toBe('NO_DISPLACEMENT');
        checkEveryPrefix(input, absentImpulse);
        const latestSource = primary(orderBlocks(reflected(obSeveralOpposite), options));
        expect(latestSource.source.index).toBe(5);
        const latestImpulse = primary(orderBlocks(reflected(obSeveralImpulses), options));
        expect(latestImpulse.impulse!.index).toBe(7);
        expect(latestImpulse.structureEvent!.index).toBe(7);
        const breaks = orderBlocks(reflected(obSeveralBreaks), options).zones.filter(z => z.kind === 'order-block');
        expect(breaks.map(z => [z.source.index, z.impulse!.index, z.structureEvent!.index])).toEqual([[5, 6, 6], [5, 6, 8]]);
        expect(breaks[0].id).not.toBe(breaks[1].id);
        expect(breaks[0].structureEvent!.levelId).not.toBe(breaks[1].structureEvent!.levelId);
        for (const original of [obSeveralOpposite, obSeveralImpulses, obSeveralBreaks])
            checkEveryPrefix(reflected(original), options);
    });
    test(`FVG позже BOS и предшествующий Sweep: подтверждение без lookahead, mirror=${mirror}`, () => {
        const input = mirror ? obMirror(obDelayedFilters) : obDelayedFilters;
        const settings: OrderBlockOptions = { ...options,
            fvg: { required: true, minTicks: 1, requireActive: true },
            sweep: { required: true, options: { pivots: [obPivot] }, maxAgeBars: 8, scales: ['swing'], sources: ['single'] },
        };
        const full = orderBlocks(input, settings), zone = full.zones.find(z => z.kind === 'order-block' && z.source.index === 9)!;
        expect(zone.source.index).toBe(9);
        expect(zone.createdIndex).toBe(11);
        expect(zone.activation.index).toBe(11);
        expect([zone.activation.confirmedAt, zone.activation.availableAt]).toEqual([720, 720]);
        expect(zone.low).toBe(mirror ? -13.3 : 11.9);
        expect(zone.high).toBe(mirror ? -11.9 : 13.3);
        expect(zone.structureEvent).toEqual(manualBreak(mirror, true));
        expect(zone.impulse!.index).toBe(10);
        expect(zone.fvg).toEqual({ id: `OB-SYNTH/1m/ob-golden-1/${JSON.stringify({ minTicks: 1, tickSize: 0.1, displacement: null })}/fvg/${mirror ? 'bearish' : 'bullish'}/660`, index: 11, confirmedAt: 720, availableAt: 720 });
        expect([zone.sweep!.event.index, zone.sweep!.event.sourceIndex, zone.sweep!.event.side, zone.sweep!.scale, zone.sweep!.source]).toEqual([9, 7, mirror ? 'BSL' : 'SSL', 'swing', 'single']);
        expect(zone.sweep!.levelId).toBe(zone.sweep!.event.levelId);
        const beforeFvg = orderBlocks({ ...input, bars: input.bars.slice(0, 11) }, settings);
        expect(beforeFvg.zones.filter(z => z.source.index === 9)).toEqual([]);
        expect(beforeFvg.candidates.find(c => c.source?.index === 9)!.history.at(-1)!.state).toBe('candidate');
        const expired = orderBlocks(input, { ...settings, confirmationWaitBars: 0 });
        expect(expired.zones.filter(z => z.source.index === 9)).toEqual([]);
        expect(expired.candidates.find(c => c.source?.index === 9)!.history.at(-1)!.state).toBe('expired');
        const noSweep = orderBlocks(input, { ...settings, sweep: { ...settings.sweep, maxAgeBars: 0 } });
        expect(noSweep.zones).toHaveLength(0);
        expect(noSweep.candidates.at(-1)!.history.at(-1)!.reason).toBe('NO_SWEEP');
        checkEveryPrefix(input, settings);
        checkEveryPrefix(input, { ...settings, confirmationWaitBars: 0 });
        checkEveryPrefix(input, { ...settings, sweep: { ...settings.sweep, maxAgeBars: 0 } });
    });
    test(`Независимые предусловия: doji, несколько источников/импульсов/пробоев, mirror=${mirror}`, () => {
        const cases = [
            [obNoOpposite(), [[6, 14]], [[6, 'bullish'], [13, 'bearish'], [16, 'bullish']]],
            [obNoBreak(), [], [[6, 'bullish']]],
            [obSeveralOpposite, [[6, 14]], [[4, 'bearish'], [6, 'bullish']]],
            [obSeveralImpulses, [[7, 14]], [[6, 'bullish'], [7, 'bullish']]],
            [obSeveralBreaks, [[6, 14], [8, 14.1]], [[6, 'bullish']]],
            [obViolatedBeforeConfirmation, [[7, 13.2]], [[7, 'bullish']]],
        ] as const;
        for (const [original, expectedBreaks, expectedImpulses] of cases) {
            const input = mirror ? obMirror(original) : original;
            expect(structure(input, obPivot).events.filter(e => e.kind === 'BOS').map(e => [e.index, e.price])).toEqual(expectedBreaks.map(([index, price]) => [index, mirror ? -price : price]));
            expect(displacement(input, obImpulse).map(e => [e.index, e.direction])).toEqual(expectedImpulses.map(([index, direction]) => [index,
                mirror ? direction === 'bullish' ? 'bearish' : 'bullish' : direction]));
        }
    });
    test(`Независимые сквозные OHLC: события зависимых модулей до OB, mirror=${mirror}`, () => {
        const input = mirror ? obMirror(obLifecycle) : obLifecycle;
        const events = structure(input, obPivot).events;
        expect(events.map(e => [e.kind, e.pivotTime / 60, e.index, e.price])).toEqual(expectedObStructure.map(([kind, origin, index, price]) => [mirror ? mirroredKind[kind] : kind, origin, index, mirror ? -price : price]));
        const impulses = displacement(input, obImpulse);
        expect(impulses.map(e => [e.index, e.direction])).toEqual(expectedObImpulses.map(([index, direction]) => [index,
            mirror ? direction === 'bullish' ? 'bearish' : 'bullish' : direction]));
        expect(impulses[0].baselineAtr).toBeCloseTo(3.2, 12);
        expect(fairValueGaps(input).map(z => [z.transitions[0].index, z.direction, z.low, z.high])).toEqual(expectedObFvgs.map(([index, direction, low, high]) => [index,
            mirror ? direction === 'bullish' ? 'bearish' : 'bullish' : direction,
            mirror ? -high : low, mirror ? -low : high]));
        // Идентификаторы и времена первого BOS/импульса заданы из опубликованного контракта,
        // без вызова production identity() и без извлечения ожидания из OB Engine.
        const config = { pivotOptions: obPivot, equalToleranceTicks: 1, breakTicks: 1, breakComparison: 'at-least', changeLevel: 'last', tickSize: 0.1 };
        const prefix = `OB-SYNTH/1m/ob-golden-1/${JSON.stringify(config)}`;
        const pivotId = `OB-SYNTH/1m/ob-golden-1/${JSON.stringify(obPivot)}/${mirror ? 'low' : 'high'}/180`;
        const levelId = `${prefix}/level/structural/${pivotId}/4`;
        expect(events.find(e => e.kind === 'BOS')).toEqual({
            id: `${prefix}/${levelId}/BOS`, kind: 'BOS', direction: mirror ? 'bearish' : 'bullish',
            index: 6, confirmedAt: 420, availableAt: 420, price: mirror ? -14 : 14,
            pivotId, pivotTime: 180, levelId,
        });
        const impulseId = `OB-SYNTH/1m/ob-golden-1/${JSON.stringify({ period: 1, bodyRatio: 0.5, atrMultiple: 0.3, tickSize: 0.1 })}/displacement/360`;
        expect({ ...impulses[0], baselineAtr: undefined }).toEqual({
            id: impulseId, index: 6, confirmedAt: 420, availableAt: 420,
            direction: mirror ? 'bearish' : 'bullish', baselineAtr: undefined,
        });
    });
    test(`Независимые OHLC: Sweep до импульса и FVG после BOS, mirror=${mirror}`, () => {
        const input = mirror ? obMirror(obDelayedFilters) : obDelayedFilters;
        const direction = mirror ? 'bearish' : 'bullish';
        const linked = fairValueGaps(input).find(z => z.direction === direction && z.transitions[0].index === expectedFilterSetup.fvgIndex)!;
        const low = mirror ? -expectedFilterSetup.fvgHigh : expectedFilterSetup.fvgLow;
        const high = mirror ? -expectedFilterSetup.fvgLow : expectedFilterSetup.fvgHigh;
        const fvgId = `OB-SYNTH/1m/ob-golden-1/${JSON.stringify({ minTicks: 1, tickSize: 0.1, displacement: null })}/fvg/${direction}/660`;
        expect({ id: linked.id, low: linked.low, high: linked.high, createdAt: linked.createdAt, confirmedAt: linked.confirmedAt, availableAt: linked.availableAt }).toEqual({
            id: fvgId, low, high, createdAt: 660, confirmedAt: 720, availableAt: 720,
        });
        expect(structure(input, obPivot).events.filter(e => e.kind === 'BOS').map(e => [e.index, e.price])).toEqual([[6, mirror ? -14 : 14], [10, mirror ? -14.1 : 14.1]]);
        const observed = liquidity(input, { pivots: [obPivot] });
        const sweep = observed.events.find(e => e.kind === 'sweep' && e.index === 9)!;
        expect([sweep.index, sweep.side, sweep.sourceIndex, sweep.confirmedAt, sweep.availableAt]).toEqual([9, mirror ? 'BSL' : 'SSL', 7, 600, 600]);
        const zone = observed.zones.find(z => z.id === sweep.zoneId)!;
        expect(zone.geometries[0].referencePrice).toBe(mirror ? -12 : 12);
        const parameters = { pivots: [obPivot], tolerance: { mode: 'ticks', value: 1, atrPeriod: 14 }, minMembers: 2, minDistanceBars: 2,
            penetrationTicks: 1, sweepReturnTicks: 0, runTicks: 1, runComparison: 'at-least', invalidationTicks: 0, tickSize: 0.1 };
        const key = `OB-SYNTH/1m/ob-golden-1/${JSON.stringify(parameters)}/liquidity`;
        const pivotId = `OB-SYNTH/1m/ob-golden-1/${JSON.stringify(obPivot)}/${mirror ? 'high' : 'low'}/420`;
        const zoneId = `${key}/single/${pivotId}`, levelId = `${zoneId}/activation/8/0`;
        expect(sweep).toEqual({
            id: `${levelId}/sweep/9`, zoneId, levelId, geometryId: `${zoneId}/geometry/8`, sourceIndex: 7,
            occurredAt: 540, index: 9, confirmedAt: 600, availableAt: 600,
            side: mirror ? 'BSL' : 'SSL', state: 'swept', kind: 'sweep', overlap: true, gap: false,
            simultaneousId: `${key}/bar/9`, intrabarOrder: 'unknown',
        });
    });
}
