import { createDeltaJournal, DeltaContinuity } from './delta-session';
import type { DeltaHeader, DeltaSession, DeltaSnapshot, DeltaUpdate } from './delta-session';
import { identity, epsilon } from './contracts';
import type { EventTime, Pivot } from './contracts';
import { dealingRangeParameters, classifyDealingRangePrice } from './dealing-range';
import type { DealingRangeParameters, DealingRangeResult, DealingRangeVersion, DealingRangeEvent, DealingRangeObservation, DealingRangeExclusion } from './dealing-range';
import type { DealingRangeChange, DealingRangeData } from './dealing-range-changes';
export type { DealingRangeChange, DealingRangeData } from './dealing-range-changes';
export interface DealingRangeDeltaContext {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: DealingRangeParameters;
}
interface Payload {
    confirmedPivots: Pivot[];
    ranges: DealingRangeData[];
    events: DealingRangeEvent[];
    observations: DealingRangeObservation[];
    exclusions: DealingRangeExclusion[];
}
export type DealingRangeDeltaHeader = DeltaHeader<DealingRangeDeltaContext>;
export type DealingRangeDeltaSnapshot = DeltaSnapshot<DealingRangeDeltaContext, Payload>;
export type DealingRangeDeltaUpdate = DeltaUpdate<DealingRangeDeltaContext, DealingRangeChange>;
export type DealingRangeDeltaSession = DeltaSession<DealingRangeDeltaContext, Payload, DealingRangeChange>;
export function createDealingRangeDeltaJournal(context: DealingRangeDeltaContext, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => DealingRangeResult, capacity: number) {
    const journal = createDeltaJournal<DealingRangeDeltaContext, Payload, DealingRangeChange>(context, metadata, () => { const s = snapshot(); return structuredClone({ confirmedPivots: s.confirmedPivots, ranges: s.ranges.map(({ history, ...r }) => r), events: s.events, observations: s.observations, exclusions: s.exclusions }); }, capacity);
    return { session: journal.session, invalidate: journal.invalidate, record(change: DealingRangeChange) { const cost = change.kind === 'range' ? 5 + change.value.fibonacci.length : change.kind === 'exclusion' ? 1 + change.value.pivotIds.length : 1; journal.record(() => structuredClone(change), cost); } };
}
function normalize(c: DealingRangeDeltaContext): DealingRangeDeltaContext {
    if (!c || ![c.symbol, c.timeframe, c.version].every(v => typeof v === 'string' && v.trim()) || !Number.isFinite(c.tickSize) || c.tickSize <= 0 || !c.parameters || c.parameters.scale !== 'swing' || c.parameters.equalPolicy !== 'reject')
        throw new Error('Invalid dealing range context');
    return { symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, parameters: dealingRangeParameters(c.parameters) };
}
const contextKey = (c: DealingRangeDeltaContext) => JSON.stringify(normalize(c));
const inputOf = (c: DealingRangeDeltaContext) => ({ ...c, bars: [], asOf: 0 });
function stamp(v: EventTime, h: DealingRangeDeltaHeader) {
    if (!Number.isSafeInteger(v.index) || v.index < 0 || v.index >= h.processedBars || !Number.isFinite(v.confirmedAt) || !Number.isFinite(v.availableAt) || v.confirmedAt > v.availableAt || v.availableAt > h.asOf)
        throw new Error('Invalid range time');
}
interface Storage {
    result: DealingRangeResult;
    pivots: Map<string, Pivot>;
    ranges: Map<string, DealingRangeVersion>;
    eventIds: Set<string>;
    pair: Pivot[];
    active?: DealingRangeVersion;
    lastStamp?: EventTime;
}
interface Frame {
    index: number;
    pivots: Pivot[];
    flushed: boolean;
    outcome: boolean;
    observed: Set<string>;
    confirmedAt?: number;
    availableAt?: number;
    price?: number;
    previousConfirmedAt?: number;
    pendingBreak?: DealingRangeObservation;
    awaitCreated?: string;
}
/** Восстановление начального порядка по индексам; полный проход допустим только для synchronize. */
function* initialChanges(s: Payload): Generator<DealingRangeChange> {
    const buckets = new Map<number, DealingRangeChange[]>(), add = (i: number, c: DealingRangeChange) => {
        if (!Number.isSafeInteger(i) || i < 0)
            throw new Error('Invalid initial index');
        const list = buckets.get(i) ?? [];
        list.push(c);
        buckets.set(i, list);
    };
    s.confirmedPivots.forEach((value, from) => add(value.confirmationIndex!, { kind: 'pivot', from, value }));
    s.ranges.forEach((value, from) => add(value.index, { kind: 'range', from, value }));
    const histories = new Map<string, number>();
    s.events.forEach((value, from) => { const historyFrom = histories.get(value.rangeId) ?? 0; histories.set(value.rangeId, historyFrom + 1); add(value.index, { kind: 'event', from, historyFrom, value }); });
    s.observations.forEach((value, from) => add(value.index, { kind: 'observation', from, value }));
    s.exclusions.forEach((value, from) => add(value.index, { kind: 'exclusion', from, value }));
    for (const index of [...buckets.keys()].sort((a, b) => a - b)) {
        const list = buckets.get(index)!, used = new Set<DealingRangeChange>();
        for (const x of list)
            if (x.kind === 'pivot') {
                yield x;
                used.add(x);
            }
        for (const x of list)
            if (x.kind === 'event' && x.value.kind !== 'created') {
                if (x.value.kind === 'broken-up' || x.value.kind === 'broken-down') {
                    const obs = list.find(o => o.kind === 'observation' && o.value.rangeId === x.value.rangeId);
                    if (!obs || used.has(obs))
                        throw new Error('Missing break observation');
                    yield obs;
                    used.add(obs);
                }
                yield x;
                used.add(x);
            }
        for (const x of list)
            if (x.kind === 'exclusion') {
                yield x;
                used.add(x);
            }
        for (const x of list)
            if (x.kind === 'range') {
                yield x;
                used.add(x);
                const created = list.find(e => e.kind === 'event' && e.value.rangeId === x.value.id && e.value.kind === 'created');
                if (!created || used.has(created))
                    throw new Error('Missing created event');
                yield created;
                used.add(created);
            }
        for (const x of list)
            if (x.kind === 'observation' && !used.has(x)) {
                yield x;
                used.add(x);
            }
        if (used.size !== list.length)
            throw new Error('Unlinked initial operation');
    }
}
export class DealingRangeDeltaConsumer {
    private storage!: Storage;
    private continuity = new DeltaContinuity(contextKey);
    constructor(sync: DealingRangeDeltaSnapshot) { this.synchronize(sync); }
    get metadata(): DealingRangeDeltaHeader { return this.continuity.metadata; }
    snapshot(): DealingRangeResult { return structuredClone(this.storage.result); }
    /** Передача исключительного владения уже проверенным staging payload. */
    static adoptBounded(sync: DealingRangeDeltaSnapshot): DealingRangeDeltaConsumer {
        const consumer = Object.create(DealingRangeDeltaConsumer.prototype) as DealingRangeDeltaConsumer;
        consumer.continuity = new DeltaContinuity(contextKey);
        consumer.loadSnapshot(sync, true);
        return consumer;
    }
    static validateBounded(sync: DealingRangeDeltaSnapshot, clock = () => {}): DealingRangeDeltaConsumer {
        const validator = Object.create(DealingRangeDeltaConsumer.prototype) as DealingRangeDeltaConsumer;
        validator.continuity = new DeltaContinuity(contextKey);
        validator.loadSnapshot(sync, true, clock);
        return validator;
    }
    synchronize(sync: DealingRangeDeltaSnapshot): void { this.loadSnapshot(sync, false); }
    private loadSnapshot(sync: DealingRangeDeltaSnapshot, borrowed: boolean, clock = () => {}): void {
        const h = this.continuity.prepareSync(sync), c = normalize(h.context), storage: Storage = { result: { symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, parameters: c.parameters, confirmedPivots: [], ranges: [], events: [], observations: [], exclusions: [] }, pivots: new Map(), ranges: new Map(), eventIds: new Set(), pair: [] };
        applyChanges(storage, initialChanges(borrowed ? sync : structuredClone({ confirmedPivots: sync.confirmedPivots, ranges: sync.ranges, events: sync.events, observations: sync.observations, exclusions: sync.exclusions })), h, 0);
        this.storage = storage;
        this.continuity.commitSync(h);
    }
    apply(delta: DealingRangeDeltaUpdate): void {
        try {
            const h = this.continuity.prepareDelta(delta);
            applyChanges(this.storage, structuredClone(delta.changes), h, this.continuity.metadata.processedBars);
            this.continuity.commitDelta(h);
        }
        catch (e) {
            this.continuity.fail();
            throw e;
        }
    }
}
/** Preflight хранит лишь новые объекты, последние две опоры и активную версию. */
function applyChanges(s: Storage, changes: Iterable<DealingRangeChange>, h: DealingRangeDeltaHeader, minimumIndex: number): void {
    const c = normalize(h.context), input = inputOf(c), p = c.parameters, o = { left: p.left, right: p.right, scale: p.scale, equalPolicy: p.equalPolicy }, key = identity(input, { ...p, tickSize: c.tickSize }, 'dealing-range');
    const pivots: Pivot[] = [], ranges: DealingRangeVersion[] = [], events: DealingRangeEvent[] = [], observations: DealingRangeObservation[] = [], exclusions: DealingRangeExclusion[] = [], pmap = new Map<string, Pivot>(), rmap = new Map<string, DealingRangeVersion>(), eids = new Set<string>(), histories = new Map<string, DealingRangeEvent[]>();
    let pair = s.pair.slice(), active = s.active, frame: Frame | undefined, lastStamp = s.lastStamp;
    const lookup = (id: string) => rmap.get(id) ?? s.ranges.get(id), lastEvent = (r: DealingRangeVersion) => histories.get(r.id)?.at(-1) ?? r.history.at(-1);
    const flush = () => {
        if (!frame || frame.flushed)
            return;
        frame.flushed = true;
        if (frame.pivots.length === 1) {
            const v = frame.pivots[0];
            if (pair.at(-1)?.kind === v.kind)
                pair[pair.length - 1] = v;
            else {
                pair.push(v);
                if (pair.length > 2)
                    pair.shift();
            }
        }
        else if (frame.pivots.length > 2)
            throw new Error('Too many pivots');
    };
    const finish = () => {
        if (!frame)
            return;
        flush();
        if (frame.pendingBreak || frame.awaitCreated || frame.pivots.length === 2 && !frame.outcome || frame.pivots.length === 1 && pair.length === 2 && !frame.outcome || active && !frame.observed.has(active.id))
            throw new Error('Incomplete dealing range frame');
    };
    const price = (v: number) => {
        if (!Number.isFinite(v) || frame!.price !== undefined && v !== frame!.price)
            throw new Error('Inconsistent range close');
        frame!.price = v;
    };
    for (const change of changes) {
        const i = change.kind === 'pivot' ? change.value.confirmationIndex : change.value.index;
        if (!Number.isSafeInteger(i) || i! < minimumIndex || i! >= h.processedBars || frame && i! < frame.index)
            throw new Error('Invalid change chronology');
        if (!frame || frame.index !== i) {
            finish();
            if (active) {
                const previous = observations.at(-1) ?? s.result.observations.at(-1);
                if (!previous || i !== previous.index + 1)
                    throw new Error('Missing active observation');
            }
            frame = { index: i!, pivots: [], flushed: false, outcome: false, observed: new Set(), previousConfirmedAt: lastStamp?.confirmedAt };
        }
        const v = change.value, t = change.kind === 'pivot' ? { index: i!, confirmedAt: change.value.confirmedAt!, availableAt: change.value.availableAt } : change.value;
        stamp(t, h);
        if (lastStamp && t.index > lastStamp.index && (t.confirmedAt <= lastStamp.confirmedAt || t.availableAt < lastStamp.availableAt))
            throw new Error('Nonmonotonic confirmation/availability');
        lastStamp = { index: t.index, confirmedAt: t.confirmedAt, availableAt: t.availableAt };
        if (frame.confirmedAt !== undefined && (t.confirmedAt !== frame.confirmedAt || t.availableAt !== frame.availableAt))
            throw new Error('Inconsistent bar time');
        frame.confirmedAt = t.confirmedAt;
        frame.availableAt = t.availableAt;
        if (change.kind === 'pivot') {
            const v = change.value, previous = pivots.at(-1) ?? s.result.confirmedPivots.at(-1);
            if (frame.flushed || change.from !== s.result.confirmedPivots.length + pivots.length || pmap.has(v.id) || s.pivots.has(v.id) || v.status !== 'confirmed' || !['high', 'low'].includes(v.kind) || !Number.isSafeInteger(v.index) || v.index < p.left || !Number.isFinite(v.price) || !Number.isFinite(v.time) || v.confirmationIndex !== v.index + p.right || v.confirmedAt! <= v.time || JSON.stringify({ left: v.options.left, right: v.options.right, scale: v.options.scale, equalPolicy: v.options.equalPolicy }) !== JSON.stringify(o) || v.id !== identity(input, o, `${v.kind}/${v.time}`))
                throw new Error('Invalid confirmed pivot');
            if (previous && (v.index < previous.index || v.index === previous.index && (previous.kind !== 'high' || v.kind !== 'low' || v.time !== previous.time || v.confirmedAt !== previous.confirmedAt || v.availableAt !== previous.availableAt) || v.index > previous.index && (v.time <= previous.time || v.confirmedAt! <= previous.confirmedAt!) || v.availableAt < previous.availableAt))
                throw new Error('Invalid pivot order');
            pivots.push(v);
            pmap.set(v.id, v);
            frame.pivots.push(v);
            continue;
        }
        flush();
        if (frame.pendingBreak && !(change.kind === 'event' && change.value.rangeId === frame.pendingBreak.rangeId && ['broken-up', 'broken-down'].includes(change.value.kind)))
            throw new Error('Break must follow outside observation');
        if (frame.awaitCreated && !(change.kind === 'event' && change.value.kind === 'created' && change.value.rangeId === frame.awaitCreated))
            throw new Error('Created event required');
        if (change.kind === 'range') {
            const r = change.value, [start, end] = pair;
            if (active || frame.outcome || frame.pivots.length !== 1 || !start || !end || start.index >= end.index || start.kind === end.kind || r.startPivotId !== start.id || r.endPivotId !== end.id || r.startIndex !== start.index || r.endIndex !== end.index || r.index !== end.confirmationIndex || r.confirmedAt !== end.confirmedAt || r.availableAt !== end.availableAt || change.from !== s.result.ranges.length + ranges.length || s.ranges.has(r.id) || rmap.has(r.id) || r.id !== `${key}/pair/${JSON.stringify([start.id, end.id])}` || r.activationId !== `${r.id}/activation/${r.index}`)
                throw new Error('Invalid pair/activation links');
            const lowPivot = start.kind === 'low' ? start : end, highPivot = start.kind === 'high' ? start : end, low = lowPivot.price, high = highPivot.price, width = high - low, direction = end.kind === 'high' ? 'ascending' : 'descending', project = (ratio: number) => direction === 'ascending' ? high - width * ratio : low + width * ratio, a = project(p.ote.start), b = project(p.ote.end);
            if (!(width > 0) || !Number.isFinite(width) || r.lowPivotId !== lowPivot.id || r.highPivotId !== highPivot.id || r.direction !== direction || r.low !== low || r.high !== high || r.width !== width || r.eq !== low + width / 2 || r.fibonacci.length !== p.fibonacci.length || r.fibonacci.some((f, j) => f.ratio !== p.fibonacci[j] || f.price !== project(f.ratio)) || r.ote.low !== Math.min(a, b) || r.ote.high !== Math.max(a, b) || r.ote.ratio !== p.ote.level || r.ote.level !== project(p.ote.level))
                throw new Error('Invalid geometry/EQ/Fibonacci/OTE');
            active = { ...r, history: [] };
            ranges.push(active);
            rmap.set(r.id, active);
            frame.outcome = true;
            frame.awaitCreated = r.id;
        }
        else if (change.kind === 'event') {
            const e = change.value, r = lookup(e.rangeId);
            price(e.close);
            if (!r || active?.id !== r.id || change.from !== s.result.events.length + events.length || change.historyFrom !== r.history.length + (histories.get(r.id)?.length ?? 0) || s.eventIds.has(e.id) || eids.has(e.id) || e.id !== `${r.activationId}/${e.kind}/${e.index}` || !Number.isFinite(e.occurredAt) || e.occurredAt >= e.confirmedAt || frame.previousConfirmedAt !== undefined && e.occurredAt < frame.previousConfirmedAt || e.index < r.index || e.confirmedAt < r.confirmedAt || e.availableAt < r.availableAt || e.position !== classifyDealingRangePrice(input, r.low, r.high, e.close))
                throw new Error('Invalid event links/offset/time/position');
            const previous = lastEvent(r), outside = e.position === 'above-range' || e.position === 'below-range';
            if (e.kind === 'created') {
                if (previous || frame.awaitCreated !== r.id || e.index !== r.index || outside)
                    throw new Error('Invalid created lifecycle');
                frame.awaitCreated = undefined;
            }
            else {
                if (!previous || previous.kind !== 'created')
                    throw new Error('Terminal range cannot reactivate');
                if (e.kind === 'superseded') {
                    if (frame.pivots.length !== 1 || pair.length !== 2 || frame.outcome || outside)
                        throw new Error('Invalid supersede');
                }
                else if (e.kind === 'broken-up' || e.kind === 'broken-down') {
                    if (!frame.pendingBreak || frame.pendingBreak.rangeId !== r.id || e.kind !== (e.position === 'above-range' ? 'broken-up' : e.position === 'below-range' ? 'broken-down' : ''))
                        throw new Error('Invalid break');
                    frame.pendingBreak = undefined;
                }
                else
                    throw new Error('Unknown range event');
                active = undefined;
            }
            const previousGlobal = events.at(-1) ?? s.result.events.at(-1);
            if (previousGlobal && (e.index < previousGlobal.index || e.confirmedAt < previousGlobal.confirmedAt || e.availableAt < previousGlobal.availableAt))
                throw new Error('Invalid event order');
            const list = histories.get(r.id) ?? [];
            list.push(e);
            histories.set(r.id, list);
            events.push(e);
            eids.add(e.id);
        }
        else if (change.kind === 'observation') {
            const v = change.value, r = lookup(v.rangeId);
            price(v.price);
            if (!r || active?.id !== r.id || lastEvent(r)?.kind !== 'created' || frame.observed.has(r.id) || change.from !== s.result.observations.length + observations.length || v.index < r.index || v.confirmedAt < r.confirmedAt || v.availableAt < r.availableAt || v.position !== classifyDealingRangePrice(input, r.low, r.high, v.price))
                throw new Error('Invalid observation links/offset/position');
            const tol = epsilon(input, r.low, r.high), outside = v.position === 'above-range' || v.position === 'below-range', inOte = !outside && v.price >= r.ote.low - tol && v.price <= r.ote.high + tol;
            if (v.inOte !== inOte)
                throw new Error('Invalid OTE observation');
            frame.observed.add(r.id);
            if (outside)
                frame.pendingBreak = v;
            observations.push(v);
        }
        else if (change.kind === 'exclusion') {
            const v = change.value;
            if (change.from !== s.result.exclusions.length + exclusions.length || frame.outcome || v.pivotIds.length !== 2 || new Set(v.pivotIds).size !== 2)
                throw new Error('Invalid exclusion offset/refs');
            if (v.reason === 'ambiguous-same-index') {
                if (frame.pivots.length !== 2 || v.pivotIds.some((id, j) => id !== frame!.pivots[j].id))
                    throw new Error('Invalid dual exclusion');
            }
            else {
                if (active || frame.pivots.length !== 1 || pair.length !== 2 || v.pivotIds.some((id, j) => id !== pair[j].id))
                    throw new Error('Invalid exclusion pair');
                const lo = pair.find(x => x.kind === 'low')!.price, hi = pair.find(x => x.kind === 'high')!.price, width = hi - lo, valid = width > 0 && Number.isFinite(width);
                if (v.reason === 'invalid-geometry' ? valid : v.reason === 'outside-on-confirmation' ? !valid : true)
                    throw new Error('Invalid exclusion reason/geometry');
                if (v.reason === 'outside-on-confirmation' && frame.price !== undefined && !['above-range', 'below-range'].includes(classifyDealingRangePrice(input, lo, hi, frame.price)))
                    throw new Error('Invalid outside exclusion');
            }
            frame.outcome = true;
            exclusions.push(v);
        }
        else
            throw new Error('Unknown dealing range change');
    }
    finish();
    if (active && (observations.at(-1) ?? s.result.observations.at(-1))?.index !== h.processedBars - 1)
        throw new Error('Missing final observation');
    // Только после полного preflight дописываем новые элементы и общие ссылки.
    for (const v of pivots) {
        s.result.confirmedPivots.push(v);
        s.pivots.set(v.id, v);
    }
    for (const r of ranges) {
        s.result.ranges.push(r);
        s.ranges.set(r.id, r);
    }
    for (const e of events) {
        s.result.events.push(e);
        s.eventIds.add(e.id);
        s.ranges.get(e.rangeId)!.history.push(e);
    }
    for (const v of observations)
        s.result.observations.push(v);
    for (const v of exclusions)
        s.result.exclusions.push(v);
    s.pair = pair;
    s.active = active;
    s.lastStamp = lastStamp;
}
