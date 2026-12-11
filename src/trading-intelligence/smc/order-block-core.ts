import type {OrderBlockChange} from './order-block-changes';
import { epsilon, identity } from './contracts';
import type { SmcInput, SmcBar, StructureEvent, FvgZone, Impulse } from './contracts';
import { LiquidityIndex } from './liquidity-index';
import { PriceQueue } from './price-queue';
import type { BreakerCandidate, ObCandidateEvent, ObDirection, ObRejection, ObSource, ObState, ObSweepLink, OrderBlockCandidate, OrderBlockEvent, OrderBlockOptions, OrderBlockResult, OrderBlockStats, OrderBlockZone, OrderBlockParameters } from './order-block-types';
interface LiveZone {
    zone: OrderBlockZone;
    state: ObState;
    depth: number;
    contact: boolean;
    frontier: number;
}
interface Pending {
    candidate: OrderBlockCandidate;
    sweep?: ObSweepLink;
}
interface Timer {
    at: number;
    id: string;
}
export interface OrderBlockStep {
    structures: readonly StructureEvent[];
    impulses: readonly Impulse[];
    fvgs: readonly FvgZone[];
    sweeps: readonly ObSweepLink[];
}
const compareId = (a: {
    id: string;
}, b: {
    id: string;
}) => a.id.localeCompare(b.id, 'en');
/** Возвращает последний элемент известного биржевого префикса отсортированной серии. */
function lastKnown<T extends {
    index: number;
}>(items: readonly T[], index: number): T | undefined {
    let lo = 0, hi = items.length;
    while (lo < hi) {
        const mid = lo + Math.floor((hi - lo) / 2);
        if (items[mid].index <= index)
            lo = mid + 1;
        else
            hi = mid;
    }
    return items[lo - 1];
}
/** Общее stateful replay ядро; зависимости подаются только текущим шагом. */
export function createOrderBlockCore(input: SmcInput, p: OrderBlockParameters, stats?: OrderBlockStats, notify?: (c:OrderBlockChange)=>void) {
    const bars: SmcBar[] = [], arrivals: number[] = [];
    const key = identity(input, { ...p, tickSize: input.tickSize }, 'order-block');
    const output: OrderBlockResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize, parameters: p, candidates: [], zones: [], breakerCandidates: [], events: [] };
    const live = new Map<string, LiveZone>();
    const pending = new Map<string, Pending>(), awaitingBreakers = new Map<string, BreakerCandidate>();
    // Глубина, отмена, новый контакт и выход из контакта имеют разные фронты.
    // Это позволяет пропускать продолжающийся контакт без новых событий.
    const up = new LiquidityIndex<LiveZone>(), down = new LiquidityIndex<LiveZone>();
    const invalidUp = new LiquidityIndex<LiveZone>(), invalidDown = new LiquidityIndex<LiveZone>();
    const entries = new LiquidityIndex<LiveZone>(), exitsAbove = new LiquidityIndex<LiveZone>(), exitsBelow = new LiquidityIndex<LiveZone>();
    const expiry = new PriceQueue<Timer>((a, b) => a.at < b.at || a.at === b.at && a.id.localeCompare(b.id, 'en') < 0);
    const impulses = { bullish: [] as Impulse[], bearish: [] as Impulse[] };
    const structures = { bullish: [] as StructureEvent[], bearish: [] as StructureEvent[] };
    const fvgMap = new Map<string, FvgZone[]>();
    const sweeps = { bullish: [] as ObSweepLink[], bearish: [] as ObSweepLink[] };
    if (stats)
        Object.assign(stats, { candidates: 0, zones: 0, zoneVisits: 0, maxWatched: 0 });
    const stamp = (index: number) => ({ index, confirmedAt: bars[index].closeTime, availableAt: arrivals[index] });
    const invalid = (direction: ObDirection, low: number, high: number, i: number): boolean => {
        const bar = bars[i], tol = epsilon(input, low, high);
        const probe = p.invalidation.mode === 'close' ? bar.close : direction === 'bullish' ? bar.low : bar.high;
        const distance = direction === 'bullish' ? low - probe : probe - high;
        return distance > tol && (p.invalidation.comparison === 'at-least'
            ? distance + tol >= p.invalidation.ticks * input.tickSize : distance > p.invalidation.ticks * input.tickSize + tol);
    };
    const candidateEvent = (c: OrderBlockCandidate, state: ObCandidateEvent['state'], i: number, reason?: ObRejection, zoneId?: string) => {
        c.history.push({ id: `${c.id}/${state}/${i}`, ...stamp(i), state, reason, zoneId });
        notify?.({kind:'candidate-event',id:c.id,from:c.history.length-1,value:c.history.at(-1)!});
    };
    const zoneEvent = (r: LiveZone, kind: OrderBlockEvent['kind'], i: number, barDepth = 0, overlap = false, gap = false): OrderBlockEvent => {
        const event: OrderBlockEvent = { id: `${r.zone.activation.id}/${kind}/${i}`, zoneId: r.zone.id, activationId: r.zone.activation.id,
            ...stamp(i), kind, state: r.state, depth: r.depth, barDepth, overlap, gap, simultaneousId: `${key}/bar/${i}`, intrabarOrder: 'unknown' };
        r.zone.history.push(event);
        output.events.push(event);
        notify?.({kind:'event',from:output.events.length-1,historyFrom:r.zone.history.length-1,value:event});
        return event;
    };
    const watchDepth = (r: LiveZone): void => {
        up.delete(r.zone.id);
        down.delete(r.zone.id);
        if (r.depth === 1)
            return;
        const tol = epsilon(input, r.zone.low, r.zone.high);
        // Срабатывание full внутри epsilon дальней границы возможно даже при
        // шаге от предыдущего экстремума меньше epsilon. Индекс не должен его отсечь.
        const price = r.zone.direction === 'bullish'
            ? Math.max(r.frontier - tol, r.zone.low + tol)
            : Math.min(r.frontier + tol, r.zone.high - tol);
        (r.zone.direction === 'bullish' ? down : up).set(r.zone.id, price, price, r);
    };
    const publish = (c: OrderBlockCandidate | BreakerCandidate, i: number, source: ObSource, low: number, high: number, evidence: Pick<OrderBlockZone, 'structureEvent' | 'impulse' | 'fvg' | 'sweep' | 'parentBlockId' | 'breakerEvidence'>): OrderBlockZone => {
        const id = `${c.id}/block`;
        const zone: OrderBlockZone = { id, kind: 'parentBlockId' in c ? 'breaker' : 'order-block', direction: c.direction, candidateId: c.id,
            source, low, high, midpoint: low + (high - low) / 2, width: high - low, createdIndex: i,
            activation: { id: `${id}/activation/${i}`, ...stamp(i) }, ...evidence, history: [] };
        const r: LiveZone = { zone, state: 'fresh', depth: 0, contact: false, frontier: c.direction === 'bullish' ? high : low };
        live.set(id, r);
        output.zones.push(zone);
        if(notify){const {history,...value}=zone;notify({kind:'zone',from:output.zones.length-1,value});}
        const tol = epsilon(input, low, high);
        entries.set(id, low - tol, high + tol, r);
        const minimum = p.invalidation.ticks * input.tickSize;
        const adjustment = p.invalidation.comparison === 'at-least' ? tol : -tol;
        const invalidationFrontier = c.direction === 'bullish'
            ? Math.min(low - tol, low - minimum + adjustment)
            : Math.max(high + tol, high + minimum - adjustment);
        (c.direction === 'bullish' ? invalidDown : invalidUp).set(id, invalidationFrontier, invalidationFrontier, r);
        watchDepth(r);
        if (p.maxAgeBars !== undefined)
            expiry.push({ at: i + p.maxAgeBars + 1, id });
        zoneEvent(r, 'confirmed', i);
        if (stats) {
            stats.zones++;
            stats.maxWatched = Math.max(stats.maxWatched, live.size);
        }
        return zone;
    };
    const retire = (r: LiveZone) => {
        live.delete(r.zone.id);
        for (const tree of [up, down, invalidUp, invalidDown, entries, exitsAbove, exitsBelow])
            tree.delete(r.zone.id);
    };
    const breakerEvent = (c: BreakerCandidate, state: 'candidate' | 'confirmed' | 'invalidated' | 'expired', i: number, zoneId?: string) => {
        c.history.push({ id: `${c.id}/${state}/${i}`, ...stamp(i), state, zoneId });
        notify?.({kind:'breaker-event',id:c.id,from:c.history.length-1,value:c.history.at(-1)!});
    };
    const newBreaker = (r: LiveZone, event: OrderBlockEvent, i: number) => {
        if (!p.breaker.enabled || r.zone.kind !== 'order-block')
            return;
        const c: BreakerCandidate = { id: `${r.zone.id}/breaker-candidate/${i}`, parentBlockId: r.zone.id,
            direction: r.zone.direction === 'bullish' ? 'bearish' : 'bullish', low: r.zone.low, high: r.zone.high,
            createdIndex: i, invalidationEventId: event.id, history: [] };
        if(notify){const {history,...value}=c;notify({kind:'breaker',from:output.breakerCandidates.length,value});}
        breakerEvent(c, 'candidate', i);
        output.breakerCandidates.push(c);
        awaitingBreakers.set(c.id, c);
    };
    // Родительские зоны хранятся в истории, но не возвращаются в активный ценовой индекс.
    const byZoneId = new Map<string, OrderBlockZone>();
    const confirmCandidate = (item: Pending, i: number, initial: boolean): void => {
        const c = item.candidate, source = c.source!, impulse = c.impulse!;
        if (i - c.createdIndex > p.confirmationWaitBars || i - source.index > p.maxSourceAgeBars) {
            candidateEvent(c, 'expired', i, i - c.createdIndex > p.confirmationWaitBars ? 'WAIT_EXPIRED' : 'SOURCE_TOO_OLD');
            pending.delete(c.id);
            return;
        }
        const from = initial ? source.index + 1 : i;
        for (let bar = from; bar <= i; bar++)
            if (invalid(c.direction, c.low!, c.high!, bar)) {
                candidateEvent(c, 'rejected', i, 'INVALID_SOURCE');
                pending.delete(c.id);
                return;
            }
        if (p.sweep && !item.sweep) {
            candidateEvent(c, 'rejected', i, 'NO_SWEEP');
            pending.delete(c.id);
            return;
        }
        let fvg: FvgZone | undefined;
        if (p.fvg) {
            const expectedIndex = impulse.index + 1;
            if (i < expectedIndex)
                return;
            fvg = fvgMap.get(`${c.direction}/${expectedIndex}`)?.[0];
            if (!fvg) {
                candidateEvent(c, 'rejected', i, 'NO_FVG');
                pending.delete(c.id);
                return;
            }
            const state = lastKnown(fvg.transitions, i)?.state;
            if (p.fvg.requireActive && (state === 'filled' || state === 'invalidated')) {
                candidateEvent(c, 'rejected', i, 'INACTIVE_FVG');
                pending.delete(c.id);
                return;
            }
        }
        const close = bars[i].close, tol = epsilon(input, c.low!, c.high!);
        if (c.direction === 'bullish' ? close <= c.high! + tol : close >= c.low! - tol)
            return;
        const zone = publish(c, i, source, c.low!, c.high!, { structureEvent: c.structureEvent, impulse,
            fvg: fvg ? { id: fvg.id, ...stamp(fvg.transitions[0].index) } : undefined, sweep: item.sweep, parentBlockId: undefined, breakerEvidence: undefined });
        byZoneId.set(zone.id, zone);
        candidateEvent(c, 'confirmed', i, undefined, zone.id);
        pending.delete(c.id);
    };
    const newCandidate = (event: StructureEvent, i: number): void => {
        const direction = event.direction as ObDirection;
        let impulse = lastKnown(impulses[direction], i);
        if (impulse && i - impulse.index > p.maxDisplacementToStructureBars)
            impulse = undefined;
        let source: ObSource | undefined, low: number | undefined, high: number | undefined;
        if (impulse)
            for (let j = impulse.index - 1; j >= Math.max(0, impulse.index - p.searchBars); j--) {
                const bar = bars[j], tol = epsilon(input, bar.open, bar.close);
                const opposite = direction === 'bullish' ? bar.close < bar.open - tol : bar.close > bar.open + tol;
                if (!opposite)
                    continue;
                const lo = p.geometry === 'full-range' ? bar.low : Math.min(bar.open, bar.close);
                const hi = p.geometry === 'full-range' ? bar.high : Math.max(bar.open, bar.close);
                const width = hi - lo, zoneTol = epsilon(input, lo, hi);
                if (width <= zoneTol || width + zoneTol < p.minSizeTicks * input.tickSize)
                    continue;
                source = { id: `${input.symbol}/${input.timeframe}/${input.version}/candle/${bar.time}`, index: j, time: bar.time,
                    open: bar.open, high: bar.high, low: bar.low, close: bar.close };
                low = lo;
                high = hi;
                break;
            }
        const c: OrderBlockCandidate = { id: `${key}/candidate/${event.id}`, direction, structureEvent: event, impulse, source, low, high, createdIndex: i, history: [] };
        output.candidates.push(c);
        if(notify){const {history,...value}=c;notify({kind:'candidate',from:output.candidates.length-1,value});}
        candidateEvent(c, 'candidate', i);
        if (stats)
            stats.candidates++;
        if (!impulse || !source) {
            candidateEvent(c, 'rejected', i, impulse ? 'NO_SOURCE' : 'NO_DISPLACEMENT');
            return;
        }
        let sweep: ObSweepLink | undefined;
        if (p.sweep) {
            const list = sweeps[direction];
            // Бинарный верхний предел исключает будущие sweep при пакетной загрузке.
            let lo = 0, hi = list.length;
            while (lo < hi) {
                const mid = lo + Math.floor((hi - lo) / 2);
                if (list[mid].event.index <= impulse.index)
                    lo = mid + 1;
                else
                    hi = mid;
            }
            for (let j = lo - 1; j >= 0; j--) {
                const link = list[j];
                if (link.event.index < source.index || impulse.index - link.event.index > p.sweep.maxAgeBars)
                    break;
                sweep = link;
                break;
            }
        }
        const item = { candidate: c, sweep };
        pending.set(c.id, item);
        confirmCandidate(item, i, true);
    };
    return { result: output, push(bar: SmcBar, availableAt: number, step: OrderBlockStep): void {
            const i = bars.length;
            bars.push(bar);
            arrivals.push(availableAt);
            for (const event of step.impulses)
                impulses[event.direction].push(event);
            for (const event of step.structures) {
                if (event.direction !== 'neutral' && (event.kind === 'BOS' || p.allowChoch && event.kind === 'CHoCH'))
                    structures[event.direction].push(event);
            }
            for (const zone of step.fvgs) {
                const k = `${zone.direction}/${zone.transitions[0].index}`;
                const list = fvgMap.get(k) ?? [];
                list.push(zone);
                fvgMap.set(k, list);
            }
            for (const link of step.sweeps)
                sweeps[link.event.side === 'SSL' ? 'bullish' : 'bearish'].push(link);
            const allStructures = step.structures.filter(e => e.direction !== 'neutral' && (e.kind === 'BOS' || p.allowChoch && e.kind === 'CHoCH'));
            while (expiry.peek() && expiry.peek()!.at <= i) {
                const r = live.get(expiry.pop()!.id);
                if (!r)
                    continue;
                r.state = 'expired';
                zoneEvent(r, 'expired', i);
                retire(r);
            }
            const separated = new Map([...exitsAbove.query(-Infinity, bar.low), ...exitsBelow.query(bar.high, Infinity)].map(r => [r.zone.id, r]));
            for (const r of separated.values()) {
                const z = r.zone, tol = epsilon(input, z.low, z.high);
                if (bar.low > z.high + tol || bar.high < z.low - tol) {
                    r.contact = false;
                    exitsAbove.delete(z.id);
                    exitsBelow.delete(z.id);
                    entries.set(z.id, z.low - tol, z.high + tol, r);
                }
            }
            const upperProbe = p.invalidation.mode === 'close' ? bar.close : bar.high;
            const lowerProbe = p.invalidation.mode === 'close' ? bar.close : bar.low;
            const affected = [...up.query(-Infinity, bar.high), ...down.query(bar.low, Infinity),
                ...invalidUp.query(-Infinity, upperProbe), ...invalidDown.query(lowerProbe, Infinity), ...entries.query(bar.low, bar.high)];
            const selected = [...new Map(affected.map(r => [r.zone.id, r])).values()].sort((a, b) => compareId(a.zone, b.zone));
            for (const r of selected) {
                if (stats)
                    stats.zoneVisits++;
                const z = r.zone, tol = epsilon(input, z.low, z.high), bull = z.direction === 'bullish';
                const overlap = bar.low <= z.high + tol && bar.high >= z.low - tol;
                const gap = !overlap && (bull ? bar.high < z.low - tol : bar.low > z.high + tol);
                const entered = overlap && !r.contact;
                if (entered) {
                    r.contact = true;
                    entries.delete(z.id);
                    exitsAbove.set(z.id, z.high + tol, z.high + tol, r);
                    exitsBelow.set(z.id, z.low - tol, z.low - tol, r);
                }
                const extreme = bull ? bar.low : bar.high, far = bull ? z.low : z.high;
                let barDepth = Math.min(1, Math.max(0, bull ? (z.high - extreme) / z.width : (extreme - z.low) / z.width));
                if (barDepth * z.width <= tol)
                    barDepth = 0;
                if (Math.abs(extreme - far) <= tol)
                    barDepth = 1;
                let depth = Math.max(r.depth, barDepth);
                if (depth < 1 && (depth - r.depth) * z.width <= tol)
                    depth = r.depth;
                const increased = depth > r.depth;
                r.depth = depth;
                if (invalid(z.direction, z.low, z.high, i)) {
                    r.state = 'invalidated';
                    const event = zoneEvent(r, 'invalidated', i, barDepth, overlap, gap);
                    retire(r);
                    newBreaker(r, event, i);
                    continue;
                }
                if (increased) {
                    r.frontier = extreme;
                    watchDepth(r);
                    r.state = depth === 1 ? 'full' : 'partial';
                    zoneEvent(r, r.state, i, barDepth, overlap, gap);
                }
                else if (entered) {
                    if (r.state === 'fresh')
                        r.state = 'tested';
                    zoneEvent(r, 'tested', i, barDepth, true, false);
                }
            }
            for (const c of [...awaitingBreakers.values()].sort(compareId)) {
                if (c.createdIndex >= i)
                    continue;
                if (i - c.createdIndex > p.breaker.waitBars) {
                    breakerEvent(c, 'expired', i);
                    awaitingBreakers.delete(c.id);
                    continue;
                }
                if (invalid(c.direction, c.low, c.high, i)) {
                    breakerEvent(c, 'invalidated', i);
                    awaitingBreakers.delete(c.id);
                    continue;
                }
                const tol = epsilon(input, c.low, c.high), previous = bars[i - 1].close;
                const retest = c.direction === 'bullish'
                    ? previous > c.high + tol && bar.open >= c.high - tol && bar.low <= c.high + tol && bar.high >= c.low - tol && bar.close >= c.high - tol
                    : previous < c.low - tol && bar.open <= c.low + tol && bar.high >= c.low - tol && bar.low <= c.high + tol && bar.close <= c.low + tol;
                if (!retest)
                    continue;
                const structureEvent = p.breaker.requireStructure ? lastKnown(structures[c.direction], i) : undefined;
                if (p.breaker.requireStructure && (!structureEvent || structureEvent.index < c.createdIndex))
                    continue;
                const parent = byZoneId.get(c.parentBlockId)!;
                const zone = publish(c, i, parent.source, c.low, c.high, { structureEvent, impulse: undefined, fvg: undefined, sweep: undefined,
                    parentBlockId: c.parentBlockId, breakerEvidence: { invalidationEventId: c.invalidationEventId, retestIndex: i, structureEvent } });
                byZoneId.set(zone.id, zone);
                breakerEvent(c, 'confirmed', i, zone.id);
                awaitingBreakers.delete(c.id);
            }
            for (const item of [...pending.values()].sort((a, b) => compareId(a.candidate, b.candidate)))
                confirmCandidate(item, i, false);
            for (const event of allStructures)
                newCandidate(event, i);
        } };
}
