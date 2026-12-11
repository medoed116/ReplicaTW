import { closedPrefix, epsilon, identity, nonnegative, positiveInteger, validateInput } from './contracts';
import type { DisplacementOptions, EventTime, FvgZone, SmcInput } from './contracts';
import { fairValueGaps } from './fvg';
import { LiquidityIndex } from './liquidity-index';
import { PriceQueue } from './price-queue';
export interface BprOptions {
    minFvgTicks?: number;
    fvgDisplacement?: DisplacementOptions;
    minWidthTicks?: number;
    maxFormationDistanceBars?: number;
    maxAgeBars?: number;
    membershipMode?: 'simultaneously-active';
    parentPolicy?: 'independent';
}
export interface BprParameters {
    minFvgTicks: number;
    fvgDisplacement: DisplacementOptions | null;
    minWidthTicks: number;
    maxFormationDistanceBars?: number;
    maxAgeBars?: number;
    membershipMode: 'simultaneously-active';
    parentPolicy: 'independent';
}
export type BprPosition = 'above' | 'below' | 'inside' | 'boundary';
export type BprState = 'fresh' | 'touched' | 'inside' | 'above' | 'below' | 'expired';
export type BprEventKind = 'created' | 'touch' | 'enter' | 'exit-up' | 'exit-down' | 'gap-up' | 'gap-down' | 'range-span' | 'expired';
export interface BprEvent extends EventTime {
    id: string;
    zoneId: string;
    pairId: string;
    activationId: string;
    occurredAt: number;
    state: BprState;
    kind: BprEventKind;
    position: BprPosition | null;
    overlap: boolean;
    gap: boolean;
    touchesLow: boolean;
    touchesHigh: boolean;
    coversRange: boolean;
    simultaneousId: string;
    intrabarOrder: 'unknown';
}
export interface BprZone extends EventTime {
    id: string;
    pairId: string;
    activationId: string;
    confirmationIndex: number;
    createdAt: number;
    bullishFvgId: string;
    bearishFvgId: string;
    firstParentId: string;
    lastParentId: string;
    parentConfirmationIndices: [
        number,
        number
    ];
    direction: 'neutral';
    lastParentDirection: FvgZone['direction'];
    low: number;
    high: number;
    width: number;
    ce: number;
    history: BprEvent[];
}
export interface BprResult {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: BprParameters;
    sourceFvgs: FvgZone[];
    zones: BprZone[];
    events: BprEvent[];
}
export function bprParameters(options: BprOptions = {}): BprParameters {
    if (!options || typeof options !== 'object' || Array.isArray(options))
        throw new RangeError('Invalid BPR options');
    for (const value of [options.minFvgTicks, options.minWidthTicks, options.maxFormationDistanceBars, options.maxAgeBars]) {
        if (value !== undefined && typeof value !== 'number')
            throw new RangeError('Expected numeric option');
    }
    const d = options.fvgDisplacement;
    if (d !== undefined && (!d || typeof d !== 'object' || Array.isArray(d)))
        throw new RangeError('Invalid displacement');
    if (options.membershipMode !== undefined && options.membershipMode !== 'simultaneously-active')
        throw new RangeError('Unsupported membership mode');
    if (options.parentPolicy !== undefined && options.parentPolicy !== 'independent')
        throw new RangeError('Unsupported parent policy');
    const p: BprParameters = { minFvgTicks: options.minFvgTicks ?? 1,
        fvgDisplacement: d ? { period: d.period, bodyRatio: d.bodyRatio, atrMultiple: d.atrMultiple } : null,
        minWidthTicks: options.minWidthTicks ?? 1, maxFormationDistanceBars: options.maxFormationDistanceBars,
        maxAgeBars: options.maxAgeBars, membershipMode: 'simultaneously-active', parentPolicy: 'independent' };
    nonnegative(p.minFvgTicks);
    nonnegative(p.minWidthTicks);
    if (p.maxAgeBars !== undefined)
        positiveInteger(p.maxAgeBars);
    if (p.maxFormationDistanceBars !== undefined && (!Number.isSafeInteger(p.maxFormationDistanceBars) || p.maxFormationDistanceBars < 0))
        throw new RangeError('Invalid formation distance');
    return p;
}
interface Runtime {
    zone: BprZone;
    position: BprPosition | null;
    contact: boolean;
    touchesLow: boolean;
    touchesHigh: boolean;
    coversRange: boolean;
}
/** Строгая совместная активность при создании и независимый нейтральный цикл после него. */
export function balancedPriceRanges(input: SmcInput, options: BprOptions = {}): BprResult {
    validateInput(input);
    const p = bprParameters(options), { length, arrivals } = closedPrefix(input);
    nonnegative(p.minFvgTicks * input.tickSize);
    nonnegative(p.minWidthTicks * input.tickSize);
    const sourceFvgs = fairValueGaps(input, p.minFvgTicks, p.fvgDisplacement ?? undefined);
    const key = identity(input, { ...p, tickSize: input.tickSize }, 'bpr');
    const result: BprResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize, parameters: p, sourceFvgs, zones: [], events: [] };
    const bulls = new LiquidityIndex<FvgZone>(), bears = new LiquidityIndex<FvgZone>(), parents = new Map<string, FvgZone>();
    const transitions = new Map<number, {
        source: FvgZone;
        state: string;
    }[]>();
    for (const source of sourceFvgs)
        for (const t of source.transitions) {
            const bucket = transitions.get(t.index) ?? [];
            bucket.push({ source, state: t.state });
            transitions.set(t.index, bucket);
        }
    const ranges = new LiquidityIndex<Runtime>(), up = new LiquidityIndex<Runtime>(), down = new LiquidityIndex<Runtime>();
    const live = new Map<string, Runtime>(), contacts = new Map<string, Runtime>(), firstTests = new Map<number, Runtime[]>();
    const timers = new PriceQueue<{
        at: number;
        id: string;
        kind: 'parent' | 'zone';
    }>((a, b) => a.at < b.at || a.at === b.at && a.id.localeCompare(b.id, 'en') < 0);
    const stamp = (i: number) => ({ index: i, confirmedAt: input.bars[i].closeTime, availableAt: arrivals[i] });
    const position = (low: number, high: number, close: number): BprPosition => {
        const e = epsilon(input, low, high);
        return close > high + e ? 'above' : close < low - e ? 'below' : close > low + e && close < high - e ? 'inside' : 'boundary';
    };
    const emit = (r: Runtime, i: number, kind: BprEventKind, state: BprState, pos: BprPosition | null, overlap = false, gap = false, touchesLow = false, touchesHigh = false, coversRange = false) => {
        const z = r.zone, e: BprEvent = { id: `${z.activationId}/${kind}/${i}`, zoneId: z.id, pairId: z.pairId, activationId: z.activationId,
            ...stamp(i), occurredAt: input.bars[i].time, kind, state, position: pos, overlap, gap, touchesLow, touchesHigh, coversRange,
            simultaneousId: `${key}/bar/${i}`, intrabarOrder: 'unknown' };
        z.history.push(e);
        result.events.push(e);
    };
    const removeParent = (id: string) => { parents.delete(id); bulls.delete(id); bears.delete(id); };
    const watch = (r: Runtime, pos: BprPosition) => {
        up.delete(r.zone.id);
        down.delete(r.zone.id);
        const z = r.zone, e = epsilon(input, z.low, z.high);
        if (pos === 'below')
            up.set(z.id, z.low - e, z.low - e, r);
        else if (pos === 'above')
            down.set(z.id, z.high + e, z.high + e, r);
        else {
            up.set(z.id, z.high + e, z.high + e, r);
            down.set(z.id, z.low - e, z.low - e, r);
        }
    };
    let cursor = 0;
    for (let i = 0; i < length; i++) {
        const b = input.bars[i];
        while (timers.peek() && timers.peek()!.at <= i) {
            const t = timers.pop()!;
            if (t.kind === 'parent')
                removeParent(t.id);
            else {
                const r = live.get(t.id);
                if (r) {
                    emit(r, i, 'expired', 'expired', null);
                    live.delete(t.id);
                    contacts.delete(t.id);
                    ranges.delete(t.id);
                    up.delete(t.id);
                    down.delete(t.id);
                }
            }
        }
        // Приём текущего состояния родителей ПЕРЕД поиском новых пар.
        for (const t of transitions.get(i) ?? [])
            if (t.state === 'filled' || t.state === 'invalidated')
                removeParent(t.source.id);
        const affected = [...ranges.query(b.low, b.high), ...up.query(-Infinity, b.high), ...down.query(b.low, Infinity), ...(firstTests.get(i) ?? []).filter(r => live.has(r.zone.id))];
        firstTests.delete(i);
        for (const r of contacts.values()) {
            const z = r.zone, e = epsilon(input, z.low, z.high);
            if (b.low > z.high + e || b.high < z.low - e)
                affected.push(r);
        }
        const selected = [...new Map(affected.map(r => [r.zone.id, r])).values()].sort((a, b) => a.zone.id.localeCompare(b.zone.id, 'en'));
        for (const r of selected) {
            const z = r.zone, e = epsilon(input, z.low, z.high), pos = position(z.low, z.high, b.close);
            const overlap = b.low <= z.high + e && b.high >= z.low - e;
            const gap = !overlap && (b.low > z.high + e || b.high < z.low - e);
            const touchesLow = b.low <= z.low + e && b.high >= z.low - e, touchesHigh = b.low <= z.high + e && b.high >= z.high - e, coversRange = touchesLow && touchesHigh;
            const changed = r.position !== pos, entered = overlap && !r.contact, ended = !overlap && r.contact;
            const newBoundary = touchesLow && !r.touchesLow || touchesHigh && !r.touchesHigh;
            if (changed || entered || ended || newBoundary || coversRange && !r.coversRange) {
                const state: BprState = pos === 'boundary' ? 'touched' : pos;
                let kind: BprEventKind;
                if (gap)
                    kind = pos === 'above' ? 'gap-up' : 'gap-down';
                else if (pos === 'above')
                    kind = 'exit-up';
                else if (pos === 'below')
                    kind = 'exit-down';
                else if (pos === 'boundary')
                    kind = 'touch';
                else if (changed || entered)
                    kind = 'enter';
                else if (coversRange && !r.coversRange)
                    kind = 'range-span';
                else
                    kind = 'touch';
                emit(r, i, kind, state, pos, overlap, gap, touchesLow, touchesHigh, coversRange);
            }
            r.position = pos;
            r.contact = overlap;
            r.touchesLow = touchesLow;
            r.touchesHigh = touchesHigh;
            r.coversRange = coversRange;
            if (overlap)
                contacts.set(z.id, r);
            else
                contacts.delete(z.id);
            watch(r, pos);
        }
        while (cursor < sourceFvgs.length && sourceFvgs[cursor].transitions[0].index <= i) {
            const source = sourceFvgs[cursor++], opposite = source.direction === 'bullish' ? bears : bulls;
            for (const parent of opposite.query(source.low, source.high).sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
                const bullish = source.direction === 'bullish' ? source : parent, bearish = source.direction === 'bearish' ? source : parent;
                const low = Math.max(bullish.low, bearish.low), high = Math.min(bullish.high, bearish.high), width = high - low;
                if (!(width > 0) || width + epsilon(input, low, high) < p.minWidthTicks * input.tickSize)
                    continue;
                const pairId = `${key}/pair/${JSON.stringify([bullish.id, bearish.id])}`, id = `${pairId}/zone`;
                const z: BprZone = { id, pairId, activationId: `${id}/activation/${i}`, ...stamp(i), confirmationIndex: i, createdAt: b.time,
                    bullishFvgId: bullish.id, bearishFvgId: bearish.id, firstParentId: parent.id, lastParentId: source.id,
                    parentConfirmationIndices: [bullish.transitions[0].index, bearish.transitions[0].index], direction: 'neutral', lastParentDirection: source.direction,
                    low, high, width, ce: low + width / 2, history: [] };
                const r: Runtime = { zone: z, position: null, contact: false, touchesLow: false, touchesHigh: false, coversRange: false };
                result.zones.push(z);
                live.set(id, r);
                emit(r, i, 'created', 'fresh', null);
                const e = epsilon(input, low, high);
                ranges.set(id, low - e, high + e, r);
                watch(r, position(low, high, b.close));
                const list = firstTests.get(i + 1) ?? [];
                list.push(r);
                firstTests.set(i + 1, list);
                if (p.maxAgeBars !== undefined)
                    timers.push({ at: i + p.maxAgeBars + 1, id, kind: 'zone' });
            }
            parents.set(source.id, source);
            (source.direction === 'bullish' ? bulls : bears).set(source.id, source.low, source.high, source);
            if (p.maxFormationDistanceBars !== undefined)
                timers.push({ at: i + p.maxFormationDistanceBars + 1, id: source.id, kind: 'parent' });
        }
    }
    return result;
}
