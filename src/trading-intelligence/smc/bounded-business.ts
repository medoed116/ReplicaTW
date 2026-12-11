import { IfvgDeltaConsumer } from './ifvg-delta';
import { BprDeltaConsumer } from './bpr-delta';
import { DisplacementDeltaConsumer } from './displacement-delta';
import { PivotDeltaConsumer } from './pivot-delta';
import { StructureDeltaConsumer } from './structure-delta';
import { DealingRangeDeltaConsumer } from './dealing-range-delta';
import { validateOrderBlockBoundedResult } from './order-block-delta';
import { validateIfvgBusiness, validateBprBusiness } from './bounded-business-imbalance';
import { denseBusinessGraph, resultContext, requireBusiness as check, unique, stampRegistry } from './bounded-business-common';
import { epsilon, identity } from './contracts';
import { canonicalEqual } from './bounded-staging-validation';
import type { BoundedAdapter } from './bounded-sync-contracts';
export function validateBoundedBusiness(adapter: BoundedAdapter, h: any, clock: () => void): void {
    denseBusinessGraph(h, clock);
    if (adapter === 'ifvg')
        validateIfvgBusiness(h, clock);
    else if (adapter === 'bpr')
        validateBprBusiness(h, clock);
    else if (adapter === 'displacement') {
        DisplacementDeltaConsumer.validateBounded(h, clock);
        for (const point of h.result.atr) {
            clock();
            check(Number.isFinite(point.value), 'ATR finite value');
        }
    }
    else if (adapter === 'pivots') {
        PivotDeltaConsumer.validateBounded(h, clock);
        for (const p of h.result) {
            clock();
            check(canonicalEqual(p.options, h.context.parameters), 'pivot options');
        }
    }
    else if (adapter === 'structure') {
        StructureDeltaConsumer.validateBounded(h, clock);
        structureMetadata(h, clock);
    }
    else if (adapter === 'dealing-range')
        DealingRangeDeltaConsumer.validateBounded(h, clock);
    else if (adapter === 'order-block') {
        resultContext(h.result, h.context);
        validateOrderBlockBoundedResult(h.result, h, clock);
        orderBlockMetadata(h, clock);
    }
    clock();
}
function structureMetadata(h: any, clock: () => void): void {
    const p = h.context.pivotOptions, o = h.context.structureOptions, input = { ...h.context, bars: [], asOf: 0 };
    const eventsByPivot = new Map<string, any>(), breaks = new Map<number, any>();
    let lastHigh: any, lastLow: any;
    const labels = new Map<string, string>();
    for (const e of h.events) {
        clock();
        if (['BOS', 'CHoCH'].includes(e.kind)) {
            check(!breaks.has(e.index), 'simultaneous BOS/CHoCH');
            breaks.set(e.index, e);
        }
        else {
            check(!eventsByPivot.has(e.pivotId), 'duplicate classification');
            eventsByPivot.set(e.pivotId, e);
        }
    }
    const incoming = new Map<number, any[]>();
    let expectedClassifications = 0;
    for (const v of h.pivots) {
        clock();
        check(canonicalEqual(v.options, p), 'structure pivot options');
        const previous = v.kind === 'high' ? lastHigh : lastLow;
        if (previous) {
            const delta = v.price - previous.price, equal = Math.abs(delta) <= o.equalToleranceTicks * input.tickSize + epsilon(input, v.price, previous.price), kind = v.kind === 'high' ? (equal ? 'EH' : delta > 0 ? 'HH' : 'LH') : (equal ? 'EL' : delta > 0 ? 'HL' : 'LL');
            check(eventsByPivot.get(v.id)?.kind === kind, 'classification geometry');
            labels.set(v.id, kind);
            expectedClassifications++;
        }
        else
            check(!eventsByPivot.has(v.id), 'first pivot classification');
        if (v.kind === 'high')
            lastHigh = v;
        else
            lastLow = v;
        const list = incoming.get(v.confirmationIndex) ?? [];
        list.push(v);
        incoming.set(v.confirmationIndex, list);
    }
    check(eventsByPivot.size === expectedClassifications, 'classification coverage');
    lastHigh = undefined;
    lastLow = undefined;
    let highLabel = '', lowLabel = '', trend = 'unknown';
    const retired = new Set<string>();
    let previous: any;
    for (const s of h.states) {
        clock();
        for (const v of incoming.get(s.index) ?? []) {
            if (v.kind === 'high') {
                lastHigh = v;
                highLabel = labels.get(v.id) ?? highLabel;
            }
            else {
                lastLow = v;
                lowLabel = labels.get(v.id) ?? lowLabel;
            }
            if (trend === 'unknown' && highLabel === 'HH' && lowLabel === 'HL')
                trend = 'bullish';
            if (trend === 'unknown' && highLabel === 'LH' && lowLabel === 'LL')
                trend = 'bearish';
        }
        check(s.high === lastHigh?.id && s.low === lastLow?.id, 'state latest pivots');
        const e = breaks.get(s.index);
        if (e) {
            check(trend !== 'unknown' && e.kind === (e.direction === trend ? 'BOS' : 'CHoCH'), 'BOS/CHoCH trend');
            trend = e.direction;
        }
        check(s.trend === trend, 'state trend');
        for (const key of ['highLevel', 'lowLevel', 'protectedHighLevel', 'protectedLowLevel']) {
            const id = s[key];
            if (id !== undefined)
                check(!retired.has(id), 'retired level resurrection');
            if (previous?.[key] !== undefined && previous[key] !== id)
                retired.add(previous[key]);
        }
        if (e)
            retired.add(e.levelId);
        previous = s;
    }
}
function orderBlockMetadata(h: any, clock: () => void): void {
    const r = h.result, c = h.context, p = c.parameters, input = { ...c, bars: [], asOf: 0 }, stamp = stampRegistry(h, clock);
    const zones = unique<any>(r.zones, clock), events = unique<any>(r.events, clock), candidates = unique<any>(r.candidates, clock), breakers = unique<any>(r.breakerCandidates, clock);
    let last = -1;
    for (const e of r.events) {
        stamp(e);
        check(e.index >= last, 'OB global event order');
        last = e.index;
    }
    const histories = (a: any, isBreaker: boolean) => {
        check(['bullish', 'bearish'].includes(a.direction), 'candidate direction');
        let prev: any;
        for (const e of a.history) {
            stamp(e);
            check(!prev || e.index >= prev.index, 'candidate chronology');
            if (isBreaker) {
                check(e.reason === undefined, 'breaker reason');
                if (e.state === 'expired')
                    check(e.index === a.createdIndex + p.breaker.waitBars + 1, 'breaker expiry');
                else if (e.state !== 'candidate')
                    check(e.index > a.createdIndex && e.index <= a.createdIndex + p.breaker.waitBars, 'breaker waiting age');
            }
            else {
                if (e.state === 'rejected')
                    check(['NO_DISPLACEMENT', 'NO_SOURCE', 'INVALID_SOURCE', 'NO_SWEEP', 'NO_FVG', 'INACTIVE_FVG'].includes(e.reason), 'rejection reason');
                if (e.state === 'expired')
                    check(['WAIT_EXPIRED', 'SOURCE_TOO_OLD'].includes(e.reason), 'expiry reason');
                if (e.state === 'confirmed')
                    check(e.reason === undefined, 'confirmation reason');
            }
            prev = e;
        }
        if (prev.state === 'candidate') {
            const limit = isBreaker ? p.breaker.waitBars : p.confirmationWaitBars;
            check(h.processedBars - 1 <= a.createdIndex + limit, 'missing candidate expiry');
        }
    };
    for (const a of r.candidates) {
        histories(a, false);
        stamp(a.structureEvent);
        check(a.structureEvent.levelId && Number.isFinite(a.structureEvent.price) && Number.isFinite(a.structureEvent.pivotTime) && typeof a.structureEvent.pivotId === 'string', 'OB structure evidence');
        if (!a.impulse)
            check(a.history.at(-1).state === 'rejected' && a.history.at(-1).reason === 'NO_DISPLACEMENT', 'missing impulse outcome');
        if (a.impulse) {
            stamp(a.impulse);
            check(Number.isFinite(a.impulse.baselineAtr) && a.impulse.baselineAtr > 0 && a.impulse.index >= p.displacement.period, 'impulse baseline/warmup');
            const prefix = identity(input, { ...p.displacement, tickSize: c.tickSize }, 'displacement/');
            const time = Number(a.impulse.id.slice(prefix.length));
            check(Number.isFinite(time) && String(time) === a.impulse.id.slice(prefix.length) && time < a.impulse.confirmedAt, 'impulse ID time');
        }
        if (a.impulse && !a.source)
            check(a.history.at(-1).state === 'rejected' && a.history.at(-1).reason === 'NO_SOURCE', 'missing source outcome');
        if (a.source) {
            check(a.source.time < Number(a.impulse.id.slice(a.impulse.id.lastIndexOf('/') + 1)), 'source/impulse chronological time');
            check(a.high - a.low > epsilon(input, a.low, a.high) && a.high - a.low + epsilon(input, a.low, a.high) >= p.minSizeTicks * c.tickSize, 'minimum source geometry');
        }
        const terminal = a.history.at(-1);
        if (terminal.state === 'confirmed') {
            const z = zones.get(terminal.zoneId);
            check(z && z.direction === a.direction && z.createdIndex - a.createdIndex <= p.confirmationWaitBars && z.createdIndex - a.source.index <= p.maxSourceAgeBars, 'OB confirmation age');
        }
    }
    for (const a of r.breakerCandidates) {
        histories(a, true);
        const parent = zones.get(a.parentBlockId), inv = events.get(a.invalidationEventId);
        check(parent && inv && a.low === parent.low && a.high === parent.high && a.direction === (parent.direction === 'bullish' ? 'bearish' : 'bullish'), 'breaker polarity');
    }
    for (const z of r.zones) {
        clock();
        stamp(z.activation);
        check(['bullish', 'bearish'].includes(z.direction), 'zone polarity');
        let previous: any;
        for (const e of z.history) {
            stamp(e);
            if (previous) {
                if (e.kind === 'tested')
                    check(e.overlap && !e.gap && e.depth === previous.depth, 'OB retest flags/depth');
                if (e.kind === 'partial' || e.kind === 'full')
                    check(e.depth > previous.depth && (e.kind === 'full' ? (e.overlap || e.gap) : e.overlap && !e.gap), 'OB mitigation flags/depth');
                if (e.kind === 'expired')
                    check(p.maxAgeBars !== undefined && e.index === z.createdIndex + p.maxAgeBars + 1 && e.depth === previous.depth && e.barDepth === 0 && !e.overlap && !e.gap, 'OB zone expiry');
                else
                    check(p.maxAgeBars === undefined || e.index <= z.createdIndex + p.maxAgeBars, 'OB zone age');
            }
            else
                check(e.barDepth === 0 && !e.overlap && !e.gap, 'OB fresh flags');
            previous = e;
        }
        if (!['invalidated', 'expired'].includes(previous.state))
            check(p.maxAgeBars === undefined || h.processedBars - 1 <= z.createdIndex + p.maxAgeBars, 'missing zone expiry');
        if (z.kind === 'order-block' && z.fvg) {
            const config = { minTicks: p.fvg.minTicks, tickSize: c.tickSize, displacement: null }, prefix = identity(input, config, `fvg/${z.direction}/`), time = Number(z.fvg.id.slice(prefix.length));
            check(z.fvg.id.startsWith(prefix) && Number.isFinite(time) && String(time) === z.fvg.id.slice(prefix.length) && time < z.fvg.confirmedAt, 'OB FVG ID');
        }
        if (z.sweep) {
            stamp(z.sweep.event, true);
            const l = z.sweep, event = l.event, parameters = p.sweep.parameters, key = identity(input, { ...parameters, tickSize: c.tickSize }, 'liquidity');
            check(event.id === `${l.levelId}/sweep/${event.index}` && l.zoneId.startsWith(`${key}/${l.source}/`) && l.levelId.startsWith(`${l.zoneId}/activation/`) && event.simultaneousId === `${key}/bar/${event.index}` && event.state === 'swept' && event.intrabarOrder === 'unknown' && event.overlap && !event.gap, 'sweep identity/flags');
        }
    }
}
