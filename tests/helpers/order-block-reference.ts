import { closedPrefix, epsilon, identity } from '../../src/trading-intelligence/smc/contracts';
import type { Impulse, StructureEvent } from '../../src/trading-intelligence/smc/contracts';
import type { BreakerCandidate, ObDirection, ObFvgLink, ObRejection, ObSource, ObState, ObSweepLink, OrderBlockCandidate, OrderBlockEvent, OrderBlockResult, OrderBlockZone, PreparedOrderBlocks } from '../../src/trading-intelligence/smc/order-block-types';
/** Независимый простой эталон обнаружения и жизненного цикла OB.
 * На входе — отдельно проверенные зависимости и нормализованная конфигурация.
 * Production replay, поиск кандидатов, индексы и его helpers не используются.
 * Рабочие списки перебираются напрямую; полная история сохраняется. */
export function referenceOrderBlocks(prepared: PreparedOrderBlocks): OrderBlockResult {
    const { input, parameters: p } = prepared;
    const { length, arrivals } = closedPrefix(input);
    const context = identity(input, { ...p, tickSize: input.tickSize }, 'order-block');
    const result: OrderBlockResult = {
        symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize,
        parameters: p, candidates: [], zones: [], breakerCandidates: [], events: [],
    };
    interface Live {
        zone: OrderBlockZone;
        state: ObState;
        depth: number;
        contact: boolean;
    }
    let live: Live[] = [];
    let pending: OrderBlockCandidate[] = [];
    let breakers: BreakerCandidate[] = [];
    const byZoneId = new Map<string, OrderBlockZone>();
    const maxTol = input.tickSize * 1e-6;
    const eventBuckets = new Map<number, StructureEvent[]>();
    const impulseBuckets = new Map<number, Impulse[]>();
    const sweepBuckets = new Map<number, ObSweepLink[]>();
    const latestStructures: Partial<Record<ObDirection, StructureEvent>> = {};
    const latestImpulses: Partial<Record<ObDirection, Impulse>> = {};
    const knownSweeps: Record<ObDirection, ObSweepLink[]> = { bullish: [], bearish: [] };
    const fvgByBar = new Map<string, PreparedOrderBlocks['fvgs'][number]>();
    for (const event of prepared.structures) {
        if (event.kind !== 'BOS' && !(p.allowChoch && event.kind === 'CHoCH'))
            continue;
        const bucket = eventBuckets.get(event.index) ?? [];
        bucket.push(event);
        eventBuckets.set(event.index, bucket);
    }
    for (const bucket of eventBuckets.values())
        bucket.sort((a, b) => a.id.localeCompare(b.id, 'en'));
    for (const impulse of prepared.impulses) {
        const bucket = impulseBuckets.get(impulse.index) ?? [];
        bucket.push(impulse);
        impulseBuckets.set(impulse.index, bucket);
    }
    for (const bucket of impulseBuckets.values())
        bucket.sort((a, b) => a.id.localeCompare(b.id, 'en'));
    for (const link of prepared.sweeps) {
        const bucket = sweepBuckets.get(link.event.index) ?? [];
        bucket.push(link);
        sweepBuckets.set(link.event.index, bucket);
    }
    for (const bucket of sweepBuckets.values())
        bucket.sort((a, b) => a.event.id.localeCompare(b.event.id, 'en'));
    for (const zone of prepared.fvgs) {
        const key = `${zone.direction}/${zone.transitions[0].index}`;
        if (!fvgByBar.has(key))
            fvgByBar.set(key, zone);
    }
    const stamp = (index: number) => ({ index, confirmedAt: input.bars[index].closeTime, availableAt: arrivals[index] });
    const candidateEvent = (candidate: OrderBlockCandidate, state: 'candidate' | 'confirmed' | 'rejected' | 'expired', i: number, reason?: ObRejection, zoneId?: string) => {
        candidate.history.push({ id: `${candidate.id}/${state}/${i}`, ...stamp(i), state, reason, zoneId });
    };
    const breakerEvent = (candidate: BreakerCandidate, state: 'candidate' | 'confirmed' | 'invalidated' | 'expired', i: number, zoneId?: string) => {
        candidate.history.push({ id: `${candidate.id}/${state}/${i}`, ...stamp(i), state, zoneId });
    };
    const invalid = (direction: ObDirection, low: number, high: number, i: number) => {
        const bar = input.bars[i];
        const tolerance = epsilon(input, low, high);
        const distance = direction === 'bullish'
            ? low - (p.invalidation.mode === 'close' ? bar.close : bar.low)
            : (p.invalidation.mode === 'close' ? bar.close : bar.high) - high;
        const threshold = p.invalidation.ticks * input.tickSize;
        return distance > tolerance && (p.invalidation.comparison === 'at-least'
            ? distance + tolerance >= threshold : distance > threshold + tolerance);
    };
    const zoneEvent = (entry: Live, kind: OrderBlockEvent['kind'], i: number, barDepth: number, overlap = false, gap = false) => {
        const zone = entry.zone;
        const event: OrderBlockEvent = {
            id: `${zone.activation.id}/${kind}/${i}`, zoneId: zone.id, activationId: zone.activation.id,
            ...stamp(i), kind, state: entry.state, depth: entry.depth, barDepth, overlap, gap,
            simultaneousId: `${context}/bar/${i}`, intrabarOrder: 'unknown',
        };
        zone.history.push(event);
        result.events.push(event);
        return event;
    };
    const publish = (zone: OrderBlockZone, i: number) => {
        const entry: Live = { zone, state: 'fresh', depth: 0, contact: false };
        live.push(entry);
        result.zones.push(zone);
        byZoneId.set(zone.id, zone);
        zoneEvent(entry, 'confirmed', i, 0);
    };
    const oppositeStructure = (direction: ObDirection, first: number): StructureEvent | undefined => {
        const event = latestStructures[direction];
        return event && event.index >= first ? event : undefined;
    };
    const boundFvg = (candidate: OrderBlockCandidate, i: number): ObFvgLink | 'wait' | 'absent' | 'inactive' | undefined => {
        if (!p.fvg)
            return undefined;
        const neededIndex = candidate.impulse!.index + 1;
        if (i < neededIndex)
            return 'wait';
        const fvg = fvgByBar.get(`${candidate.direction}/${neededIndex}`);
        if (!fvg)
            return 'absent';
        const known = fvg.transitions.filter(t => t.index <= i).at(-1);
        if (!known)
            return 'wait';
        if (p.fvg.requireActive && (known.state === 'filled' || known.state === 'invalidated'))
            return 'inactive';
        return { id: fvg.id, ...stamp(neededIndex) };
    };
    const boundSweep = (candidate: OrderBlockCandidate): ObSweepLink | undefined => {
        if (!p.sweep)
            return undefined;
        const impulseIndex = candidate.impulse!.index;
        const list = knownSweeps[candidate.direction];
        for (let k = list.length - 1; k >= 0; k--) {
            const link = list[k];
            if (link.event.index > impulseIndex)
                continue;
            if (link.event.index < candidate.source!.index || impulseIndex - link.event.index > p.sweep.maxAgeBars)
                break;
            if (p.sweep.scales.includes(link.scale) && p.sweep.sources.includes(link.source))
                return link;
        }
        return undefined;
    };
    const tryCandidate = (candidate: OrderBlockCandidate, i: number, initial: boolean) => {
        if (i - candidate.createdIndex > p.confirmationWaitBars) {
            candidateEvent(candidate, 'expired', i, 'WAIT_EXPIRED');
            return;
        }
        if (i - candidate.source!.index > p.maxSourceAgeBars) {
            candidateEvent(candidate, 'expired', i, 'SOURCE_TOO_OLD');
            return;
        }
        for (let k = initial ? candidate.source!.index + 1 : i; k <= i; k++) {
            if (invalid(candidate.direction, candidate.low!, candidate.high!, k)) {
                candidateEvent(candidate, 'rejected', i, 'INVALID_SOURCE');
                return;
            }
        }
        const sweep = boundSweep(candidate);
        if (p.sweep && !sweep) {
            candidateEvent(candidate, 'rejected', i, 'NO_SWEEP');
            return;
        }
        const fvg = boundFvg(candidate, i);
        if (fvg === 'absent') {
            candidateEvent(candidate, 'rejected', i, 'NO_FVG');
            return;
        }
        if (fvg === 'inactive') {
            candidateEvent(candidate, 'rejected', i, 'INACTIVE_FVG');
            return;
        }
        if (fvg === 'wait')
            return;
        const tol = epsilon(input, candidate.low!, candidate.high!);
        const departed = candidate.direction === 'bullish'
            ? input.bars[i].close > candidate.high! + tol : input.bars[i].close < candidate.low! - tol;
        if (!departed)
            return;
        const id = `${candidate.id}/block`;
        const zone: OrderBlockZone = {
            id, kind: 'order-block', direction: candidate.direction, candidateId: candidate.id, source: candidate.source!,
            low: candidate.low!, high: candidate.high!, midpoint: candidate.low! + (candidate.high! - candidate.low!) / 2,
            width: candidate.high! - candidate.low!, createdIndex: i,
            activation: { id: `${id}/activation/${i}`, ...stamp(i) }, structureEvent: candidate.structureEvent,
            impulse: candidate.impulse, fvg, sweep, parentBlockId: undefined, breakerEvidence: undefined, history: [],
        };
        publish(zone, i);
        candidateEvent(candidate, 'confirmed', i, undefined, id);
    };
    const makeCandidate = (event: StructureEvent, i: number) => {
        const candidate: OrderBlockCandidate = {
            id: `${context}/candidate/${event.id}`, direction: event.direction as ObDirection,
            structureEvent: event, impulse: undefined, source: undefined, low: undefined, high: undefined, createdIndex: i, history: [],
        };
        result.candidates.push(candidate);
        candidateEvent(candidate, 'candidate', i);
        const lastImpulse = latestImpulses[event.direction as ObDirection];
        const impulse = lastImpulse && i - lastImpulse.index <= p.maxDisplacementToStructureBars ? lastImpulse : undefined;
        if (!impulse) {
            candidateEvent(candidate, 'rejected', i, 'NO_DISPLACEMENT');
            return;
        }
        candidate.impulse = impulse;
        for (let sourceIndex = impulse.index - 1; sourceIndex >= Math.max(0, impulse.index - p.searchBars); sourceIndex--) {
            const bar = input.bars[sourceIndex], tol = epsilon(input, bar.open, bar.close);
            const opposite = event.direction === 'bullish' ? bar.close < bar.open - tol : bar.close > bar.open + tol;
            if (!opposite)
                continue;
            const low = p.geometry === 'full-range' ? bar.low : Math.min(bar.open, bar.close);
            const high = p.geometry === 'full-range' ? bar.high : Math.max(bar.open, bar.close);
            const width = high - low, e = epsilon(input, low, high);
            if (width <= e || width + e < p.minSizeTicks * input.tickSize)
                continue;
            const source: ObSource = {
                id: `${input.symbol}/${input.timeframe}/${input.version}/candle/${bar.time}`,
                index: sourceIndex, time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close,
            };
            candidate.source = source;
            candidate.low = low;
            candidate.high = high;
            break;
        }
        if (!candidate.source) {
            candidateEvent(candidate, 'rejected', i, 'NO_SOURCE');
            return;
        }
        tryCandidate(candidate, i, true);
        if (candidate.history.at(-1)!.state === 'candidate')
            pending.push(candidate);
    };
    for (let i = 0; i < length; i++) {
        const bar = input.bars[i];
        for (const event of eventBuckets.get(i) ?? [])
            latestStructures[event.direction as ObDirection] = event;
        for (const impulse of impulseBuckets.get(i) ?? [])
            latestImpulses[impulse.direction] = impulse;
        for (const link of sweepBuckets.get(i) ?? [])
            knownSweeps[link.event.side === 'SSL' ? 'bullish' : 'bearish'].push(link);
        // Сроки просматриваются независимо от цены; завершённые рабочие элементы
        // удаляются только из live, а вся история остаётся в result.zones.
        const expired = p.maxAgeBars === undefined ? [] : live.filter(entry => i > entry.zone.createdIndex + p.maxAgeBars!)
            .sort((a, b) => a.zone.id.localeCompare(b.zone.id, 'en'));
        for (const entry of expired) {
            entry.state = 'expired';
            zoneEvent(entry, 'expired', i, 0);
        }
        const observed: Live[] = [];
        for (const entry of live) {
            if (entry.state === 'expired')
                continue;
            const zone = entry.zone;
            if (zone.direction === 'bullish' ? bar.low > zone.high + maxTol : bar.high < zone.low - maxTol) {
                entry.contact = false;
                continue;
            }
            const tol = epsilon(input, zone.low, zone.high);
            if (zone.direction === 'bullish' ? bar.low > zone.high + tol : bar.high < zone.low - tol) {
                entry.contact = false;
                continue;
            }
            observed.push(entry);
        }
        observed.sort((a, b) => a.zone.id.localeCompare(b.zone.id, 'en'));
        for (const entry of observed) {
            if (entry.state === 'expired')
                continue;
            const zone = entry.zone, tol = epsilon(input, zone.low, zone.high);
            const overlap = bar.low <= zone.high + tol && bar.high >= zone.low - tol;
            const gap = !overlap && (zone.direction === 'bullish' ? bar.high < zone.low - tol : bar.low > zone.high + tol);
            const entered = overlap && !entry.contact;
            entry.contact = overlap;
            const extreme = zone.direction === 'bullish' ? bar.low : bar.high;
            let barDepth = Math.max(0, Math.min(1, zone.direction === 'bullish'
                ? (zone.high - bar.low) / zone.width : (bar.high - zone.low) / zone.width));
            if (barDepth * zone.width <= tol)
                barDepth = 0;
            if (Math.abs(extreme - (zone.direction === 'bullish' ? zone.low : zone.high)) <= tol)
                barDepth = 1;
            let depth = Math.max(entry.depth, barDepth);
            if (depth < 1 && (depth - entry.depth) * zone.width <= tol)
                depth = entry.depth;
            const increased = depth > entry.depth;
            entry.depth = depth;
            if (invalid(zone.direction, zone.low, zone.high, i)) {
                entry.state = 'invalidated';
                const event = zoneEvent(entry, 'invalidated', i, barDepth, overlap, gap);
                if (zone.kind === 'order-block' && p.breaker.enabled) {
                    const candidate: BreakerCandidate = {
                        id: `${zone.id}/breaker-candidate/${i}`, parentBlockId: zone.id,
                        direction: zone.direction === 'bullish' ? 'bearish' : 'bullish', low: zone.low, high: zone.high,
                        createdIndex: i, invalidationEventId: event.id, history: [],
                    };
                    breakerEvent(candidate, 'candidate', i);
                    breakers.push(candidate);
                    result.breakerCandidates.push(candidate);
                }
            }
            else if (increased) {
                entry.state = depth === 1 ? 'full' : 'partial';
                zoneEvent(entry, depth === 1 ? 'full' : 'partial', i, barDepth, overlap, gap);
            }
            else if (entered) {
                entry.state = depth === 1 ? 'full' : depth > 0 ? 'partial' : 'tested';
                zoneEvent(entry, 'tested', i, barDepth, overlap, gap);
            }
        }
        for (const candidate of breakers.filter(c => c.createdIndex < i && c.history.at(-1)!.state === 'candidate').sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
            if (i > candidate.createdIndex + p.breaker.waitBars) {
                breakerEvent(candidate, 'expired', i);
                continue;
            }
            if (invalid(candidate.direction, candidate.low, candidate.high, i)) {
                breakerEvent(candidate, 'invalidated', i);
                continue;
            }
            const tol = epsilon(input, candidate.low, candidate.high), previous = input.bars[i - 1];
            const retest = candidate.direction === 'bullish'
                ? previous.close > candidate.high + tol && bar.open >= candidate.high - tol && bar.low <= candidate.high + tol && bar.close >= candidate.high - tol
                : previous.close < candidate.low - tol && bar.open <= candidate.low + tol && bar.high >= candidate.low - tol && bar.close <= candidate.low + tol;
            if (!retest)
                continue;
            const event = p.breaker.requireStructure ? oppositeStructure(candidate.direction, candidate.createdIndex) : undefined;
            if (p.breaker.requireStructure && !event)
                continue;
            const parent = byZoneId.get(candidate.parentBlockId)!;
            const id = `${candidate.id}/block`;
            const zone: OrderBlockZone = {
                id, kind: 'breaker', direction: candidate.direction, candidateId: candidate.id, source: parent.source,
                low: candidate.low, high: candidate.high, midpoint: candidate.low + (candidate.high - candidate.low) / 2,
                width: candidate.high - candidate.low, createdIndex: i, activation: { id: `${id}/activation/${i}`, ...stamp(i) },
                structureEvent: event, impulse: undefined, fvg: undefined, sweep: undefined, parentBlockId: parent.id,
                breakerEvidence: { invalidationEventId: candidate.invalidationEventId, retestIndex: i, structureEvent: event }, history: [],
            };
            publish(zone, i);
            breakerEvent(candidate, 'confirmed', i, id);
        }
        for (const candidate of pending.filter(c => c.history.at(-1)!.state === 'candidate').sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
            tryCandidate(candidate, i, false);
        }
        for (const event of eventBuckets.get(i) ?? [])
            makeCandidate(event, i);
        if (expired.length || observed.some(entry => entry.state === 'invalidated'))
            live = live.filter(entry => entry.state !== 'invalidated' && entry.state !== 'expired');
        pending = pending.filter(candidate => candidate.history.at(-1)!.state === 'candidate');
        breakers = breakers.filter(candidate => candidate.history.at(-1)!.state === 'candidate');
    }
    return result;
}
