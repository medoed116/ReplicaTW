import { closedPrefix, epsilon, identity, nonnegative, positiveInteger, validateInput } from './contracts';
import type { DisplacementOptions, EventTime, FvgZone, SmcInput } from './contracts';
import { fairValueGaps } from './fvg';
import { LiquidityIndex } from './liquidity-index';
import { PriceQueue } from './price-queue';
export interface IfvgOptions {
    minFvgTicks?: number;
    fvgDisplacement?: DisplacementOptions;
    breakTicks?: number;
    breakComparison?: 'at-least' | 'beyond';
    retestDepthTicks?: number;
    sourceMaxAgeBars?: number;
    candidateWaitBars?: number;
    maxAgeBars?: number;
}
export interface IfvgParameters {
    minFvgTicks: number;
    fvgDisplacement: DisplacementOptions | null;
    breakTicks: number;
    breakComparison: 'at-least' | 'beyond';
    retestDepthTicks: number;
    sourceMaxAgeBars?: number;
    candidateWaitBars: number;
    maxAgeBars?: number;
}
export type IfvgDirection = 'bullish' | 'bearish';
export type IfvgState = 'active' | 'candidate' | 'confirmed' | 'fresh' | 'tested' | 'partial' | 'full' | 'invalidated' | 'expired';
export interface IfvgEvent extends EventTime {
    id: string;
    ownerId: string;
    occurredAt: number;
    state: IfvgState;
    kind: IfvgState;
    depth: number;
    barDepth: number;
    overlap: boolean;
    gap: boolean;
    simultaneousId: string;
    intrabarOrder: 'unknown';
}
export interface IfvgObservation {
    id: string;
    sourceFvgId: string;
    confirmationIndex: number;
    history: IfvgEvent[];
}
export interface IfvgCandidate {
    id: string;
    sourceFvgId: string;
    sourceInvalidationId: string;
    direction: IfvgDirection;
    low: number;
    high: number;
    ce: number;
    createdIndex: number;
    history: IfvgEvent[];
}
export interface IfvgZone extends IfvgCandidate {
    candidateId: string;
    activationId: string;
}
export interface IfvgResult {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: IfvgParameters;
    sourceFvgs: FvgZone[];
    observations: IfvgObservation[];
    candidates: IfvgCandidate[];
    zones: IfvgZone[];
}
export function ifvgParameters(options: IfvgOptions = {}): IfvgParameters {
    if (!options || typeof options !== 'object' || Array.isArray(options))
        throw new RangeError('Invalid IFVG options');
    for (const value of [options.minFvgTicks, options.breakTicks, options.retestDepthTicks,
        options.sourceMaxAgeBars, options.candidateWaitBars, options.maxAgeBars]) {
        if (value !== undefined && typeof value !== 'number')
            throw new RangeError('Expected numeric option');
    }
    if (options.fvgDisplacement !== undefined && (!options.fvgDisplacement || typeof options.fvgDisplacement !== 'object'))
        throw new RangeError('Invalid displacement options');
    if (options.breakComparison !== undefined && !['at-least', 'beyond'].includes(options.breakComparison))
        throw new RangeError('Invalid break comparison');
    const d = options.fvgDisplacement;
    const p: IfvgParameters = { minFvgTicks: options.minFvgTicks ?? 1,
        fvgDisplacement: d ? { period: d.period, bodyRatio: d.bodyRatio, atrMultiple: d.atrMultiple } : null,
        breakTicks: options.breakTicks ?? 0, breakComparison: options.breakComparison ?? 'at-least',
        retestDepthTicks: options.retestDepthTicks ?? 0, sourceMaxAgeBars: options.sourceMaxAgeBars,
        candidateWaitBars: options.candidateWaitBars ?? 10, maxAgeBars: options.maxAgeBars };
    for (const n of [p.minFvgTicks, p.breakTicks, p.retestDepthTicks])
        nonnegative(n);
    for (const n of [p.candidateWaitBars, p.sourceMaxAgeBars, p.maxAgeBars])
        if (n !== undefined)
            positiveInteger(n);
    if (!['at-least', 'beyond'].includes(p.breakComparison))
        throw new RangeError('Invalid break comparison');
    return p;
}
/** Отдельный наблюдатель: история и terminal-состояния исходных FVG не меняются. */
export function inverseFairValueGaps(input: SmcInput, options: IfvgOptions = {}): IfvgResult {
    validateInput(input);
    const p = ifvgParameters(options), { length, arrivals } = closedPrefix(input);
    for (const n of [p.breakTicks, p.retestDepthTicks, p.minFvgTicks])
        nonnegative(n * input.tickSize);
    const sources = fairValueGaps(input, p.minFvgTicks, p.fvgDisplacement ?? undefined);
    const key = identity(input, { ...p, tickSize: input.tickSize }, 'ifvg');
    const result: IfvgResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version,
        tickSize: input.tickSize, parameters: p, sourceFvgs: sources, observations: [], candidates: [], zones: [] };
    interface Watch {
        source: FvgZone;
        observation: IfvgObservation;
    }
    interface Live {
        zone: IfvgZone;
        depth: number;
        state: IfvgState;
        contact: boolean;
    }
    const sourceUp = new LiquidityIndex<Watch>(), sourceDown = new LiquidityIndex<Watch>();
    const zoneUp = new LiquidityIndex<Live>(), zoneDown = new LiquidityIndex<Live>();
    const watched = new Map<string, Watch>(), live = new Map<string, Live>(), contacts = new Map<string, Live>();
    const pending = new Map<string, IfvgCandidate>();
    const timers = new PriceQueue<{
        at: number;
        id: string;
        kind: 'source' | 'zone';
    }>((a, b) => a.at < b.at || a.at === b.at && a.id.localeCompare(b.id, 'en') < 0);
    const stamp = (i: number) => ({ index: i, confirmedAt: input.bars[i].closeTime, availableAt: arrivals[i] });
    const emit = (owner: {
        id: string;
        history: IfvgEvent[];
    }, state: IfvgState, i: number, depth = 0, barDepth = 0, overlap = false, gap = false, kind: IfvgState = state) => {
        const e: IfvgEvent = { id: `${owner.id}/${kind}/${i}`, ownerId: owner.id, ...stamp(i), occurredAt: input.bars[i].time,
            state, kind, depth, barDepth, overlap, gap, simultaneousId: `${key}/bar/${i}`, intrabarOrder: 'unknown' };
        owner.history.push(e);
        return e;
    };
    const crossed = (direction: IfvgDirection, low: number, high: number, i: number) => {
        const distance = direction === 'bullish' ? low - input.bars[i].close : input.bars[i].close - high;
        const tol = epsilon(input, low, high);
        return distance > tol && (p.breakComparison === 'at-least' ? distance + tol >= p.breakTicks * input.tickSize : distance > p.breakTicks * input.tickSize + tol);
    };
    const flags = (low: number, high: number, direction: IfvgDirection, i: number) => {
        const b = input.bars[i], tol = epsilon(input, low, high);
        const overlap = b.low <= high + tol && b.high >= low - tol;
        return { overlap, gap: !overlap && (direction === 'bullish' ? b.high < low - tol : b.low > high + tol) };
    };
    const removeSource = (w: Watch) => { watched.delete(w.observation.id); sourceUp.delete(w.observation.id); sourceDown.delete(w.observation.id); };
    const removeZone = (r: Live) => { live.delete(r.zone.id); contacts.delete(r.zone.id); zoneUp.delete(r.zone.id); zoneDown.delete(r.zone.id); };
    let cursor = 0;
    for (let i = 0; i < length; i++) {
        const b = input.bars[i];
        while (timers.peek() && timers.peek()!.at <= i) {
            const t = timers.pop()!;
            if (t.kind === 'source') {
                const w = watched.get(t.id);
                if (w) {
                    emit(w.observation, 'expired', i);
                    removeSource(w);
                }
            }
            else {
                const r = live.get(t.id);
                if (r) {
                    emit(r.zone, 'expired', i, r.depth);
                    removeZone(r);
                }
            }
        }
        const broken = [...sourceUp.query(-Infinity, b.close), ...sourceDown.query(b.close, Infinity)].sort((a, b) => a.observation.id.localeCompare(b.observation.id, 'en'));
        for (const w of broken) {
            const s = w.source;
            if (!crossed(s.direction, s.low, s.high, i))
                continue;
            const f = flags(s.low, s.high, s.direction, i), e = emit(w.observation, 'invalidated', i, 0, 0, f.overlap, f.gap);
            const c: IfvgCandidate = { id: `${w.observation.id}/candidate/${i}`, sourceFvgId: s.id, sourceInvalidationId: e.id,
                direction: s.direction === 'bullish' ? 'bearish' : 'bullish', low: s.low, high: s.high, ce: s.midpoint, createdIndex: i, history: [] };
            emit(c, 'candidate', i);
            result.candidates.push(c);
            pending.set(c.id, c);
            removeSource(w);
        }
        for (const r of contacts.values()) {
            if (!flags(r.zone.low, r.zone.high, r.zone.direction, i).overlap) {
                r.contact = false;
                contacts.delete(r.zone.id);
            }
        }
        const selected = [...zoneUp.query(-Infinity, b.high), ...zoneDown.query(b.low, Infinity)].sort((a, b) => a.zone.id.localeCompare(b.zone.id, 'en'));
        for (const r of selected) {
            const z = r.zone, f = flags(z.low, z.high, z.direction, i), tol = epsilon(input, z.low, z.high), width = z.high - z.low;
            const entered = f.overlap && !r.contact;
            r.contact = f.overlap;
            if (f.overlap)
                contacts.set(z.id, r);
            const extreme = z.direction === 'bullish' ? b.low : b.high, far = z.direction === 'bullish' ? z.low : z.high;
            let barDepth = Math.min(1, Math.max(0, z.direction === 'bullish' ? (z.high - extreme) / width : (extreme - z.low) / width));
            if (Math.abs(extreme - far) <= tol)
                barDepth = 1;
            if (barDepth < 1 && barDepth * width <= tol)
                barDepth = 0;
            let depth = Math.max(r.depth, barDepth);
            if (depth < 1 && (depth - r.depth) * width <= tol)
                depth = r.depth;
            const increased = depth > r.depth;
            r.depth = depth;
            if (crossed(z.direction, z.low, z.high, i)) {
                emit(z, 'invalidated', i, depth, barDepth, f.overlap, f.gap);
                removeZone(r);
            }
            else if (increased) {
                r.state = depth === 1 ? 'full' : 'partial';
                emit(z, r.state, i, depth, barDepth, f.overlap, f.gap);
            }
            else if (entered) {
                if (r.state === 'fresh')
                    r.state = 'tested';
                emit(z, r.state, i, depth, barDepth, true, false, 'tested');
            }
        }
        for (const c of [...pending.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
            if (c.createdIndex >= i)
                continue;
            if (i - c.createdIndex > p.candidateWaitBars) {
                emit(c, 'expired', i);
                pending.delete(c.id);
                continue;
            }
            const f = flags(c.low, c.high, c.direction, i);
            if (crossed(c.direction, c.low, c.high, i)) {
                emit(c, 'invalidated', i, 0, 0, f.overlap, f.gap);
                pending.delete(c.id);
                continue;
            }
            const tol = epsilon(input, c.low, c.high), prev = input.bars[i - 1].close;
            const penetration = c.direction === 'bullish' ? c.high - b.low : b.high - c.low;
            const retest = f.overlap && penetration + tol >= p.retestDepthTicks * input.tickSize && (c.direction === 'bullish'
                ? prev > c.high + tol && b.open >= c.high - tol && b.close >= c.high - tol
                : prev < c.low - tol && b.open <= c.low + tol && b.close <= c.low + tol);
            if (!retest)
                continue;
            const id = `${c.id}/zone`, z: IfvgZone = { ...c, id, candidateId: c.id, activationId: `${id}/activation/${i}`, createdIndex: i, history: [] };
            emit(c, 'confirmed', i);
            emit(z, 'fresh', i);
            result.zones.push(z);
            pending.delete(c.id);
            const r: Live = { zone: z, depth: 0, state: 'fresh', contact: false }, point = c.direction === 'bullish' ? c.high + tol : c.low - tol;
            live.set(id, r);
            (c.direction === 'bullish' ? zoneDown : zoneUp).set(id, point, point, r);
            if (p.maxAgeBars !== undefined)
                timers.push({ at: i + p.maxAgeBars + 1, id, kind: 'zone' });
        }
        while (cursor < sources.length && sources[cursor].transitions[0].index <= i) {
            const s = sources[cursor++], o: IfvgObservation = { id: `${key}/source/${s.id}`, sourceFvgId: s.id, confirmationIndex: i, history: [] };
            emit(o, 'active', i);
            result.observations.push(o);
            const w = { source: s, observation: o };
            watched.set(o.id, w);
            const tol = epsilon(input, s.low, s.high), point = s.direction === 'bullish' ? s.low - p.breakTicks * input.tickSize + tol : s.high + p.breakTicks * input.tickSize - tol;
            (s.direction === 'bullish' ? sourceDown : sourceUp).set(o.id, point, point, w);
            if (p.sourceMaxAgeBars !== undefined)
                timers.push({ at: i + p.sourceMaxAgeBars + 1, id: o.id, kind: 'source' });
        }
    }
    return result;
}
