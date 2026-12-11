import { closedPrefix, identity, nonnegative, validateInput } from './contracts';
import type { EventTime, SmcInput } from './contracts';
import { PriceQueue } from './price-queue';
export interface MtfSource {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
}
export interface MtfDescriptor {
    key: string;
    calculator: string;
    parameters: unknown;
}
export interface MtfRecord<T> extends EventTime {
    id: string;
    originId: string | null;
    sequence: number;
    value: T;
}
export interface MtfTimeline<T> {
    id: string;
    source: MtfSource;
    descriptor: MtfDescriptor;
    records: MtfRecord<T>[];
}
export interface MtfOptions {
    decisionTime?: 'ltf-availability' | 'exchange-close';
    maxAge?: number;
    ltfContext?: unknown;
}
export interface MtfParameters {
    decisionTime: 'ltf-availability' | 'exchange-close';
    maxAge?: number;
    ltfContext: unknown;
}
export interface MtfDecision<T> extends EventTime {
    id: string;
    decisionAt: number;
    status: 'known' | 'missing' | 'stale';
    record: MtfRecord<T> | null;
    age: number | null;
    updates: MtfRecord<T>[];
}
export interface MtfResult<T> {
    id: string;
    asOf: number;
    ltf: MtfSource;
    htf: MtfSource;
    timelineId: string;
    parameters: MtfParameters;
    decisions: MtfDecision<T>[];
}
function source(input: SmcInput): MtfSource { return { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize }; }
/** Канонический JSON одновременно отделяет snapshots от изменяемых объектов вычислителя. */
export function mtfCanonical(value: unknown): unknown {
    const seen = new Set<object>();
    function copy(v: unknown): unknown {
        if (v === null || typeof v === 'string' || typeof v === 'boolean')
            return v;
        if (typeof v === 'number') {
            if (!Number.isFinite(v))
                throw new RangeError('Nonfinite context');
            return v === 0 ? 0 : v;
        }
        if (typeof v !== 'object' || seen.has(v))
            throw new RangeError('Expected acyclic JSON');
        if (!Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)
            throw new RangeError('Expected plain JSON');
        seen.add(v);
        let result: unknown;
        if (Array.isArray(v))
            result = Array.from(v, copy);
        else {
            const out: Record<string, unknown> = Object.create(null);
            for (const key of Object.keys(v).sort()) {
                const item = (v as Record<string, unknown>)[key];
                if (item !== undefined)
                    out[key] = copy(item);
            }
            result = out;
        }
        seen.delete(v);
        return result;
    }
    return copy(value);
}
function descriptor(value: MtfDescriptor): MtfDescriptor {
    if (!value || typeof value.key !== 'string' || !value.key.trim() || typeof value.calculator !== 'string' || !value.calculator.trim())
        throw new RangeError('Invalid timeline descriptor');
    return { key: value.key, calculator: value.calculator, parameters: mtfCanonical(value.parameters) };
}
function parameters(options: MtfOptions): MtfParameters {
    if (!options || typeof options !== 'object' || Array.isArray(options))
        throw new RangeError('Invalid MTF options');
    if (options.decisionTime !== undefined && typeof options.decisionTime !== 'string')
        throw new RangeError('Invalid decision policy');
    const decisionTime = options.decisionTime ?? 'ltf-availability';
    if (!['ltf-availability', 'exchange-close'].includes(decisionTime))
        throw new RangeError('Invalid decision policy');
    if (options.maxAge !== undefined)
        nonnegative(options.maxAge);
    return { decisionTime, maxAge: options.maxAge, ltfContext: mtfCanonical(options.ltfContext === undefined ? {} : options.ltfContext) };
}
export function createMtfTimeline<T, E extends EventTime>(htf: SmcInput, supplied: MtfDescriptor, history: readonly E[], project: (event: E) => T): MtfTimeline<T> {
    validateInput(htf);
    const d = descriptor(supplied), id = identity(htf, { tickSize: htf.tickSize, descriptor: d }, 'mtf-timeline');
    let previous = -1, sequence = 0;
    const originIds = new Set<string>();
    const records = history.map(event => {
        if (!Number.isSafeInteger(event.index) || event.index < 0 || event.index >= htf.bars.length || event.index < previous)
            throw new RangeError('Unordered event index');
        sequence = event.index === previous ? sequence + 1 : 0;
        previous = event.index;
        const rawId = (event as E & {
            id?: unknown;
        }).id;
        if (rawId !== undefined && (typeof rawId !== 'string' || !rawId || originIds.has(rawId)))
            throw new RangeError('Invalid source event ID');
        if (typeof rawId === 'string')
            originIds.add(rawId);
        return { id: `${id}/record/${event.index}/${sequence}`, originId: typeof rawId === 'string' ? rawId : null, sequence, index: event.index, confirmedAt: event.confirmedAt, availableAt: event.availableAt, value: mtfCanonical(project(event)) as T };
    });
    return { id, source: source(htf), descriptor: d, records };
}
export function synchronizeTimeframes<T>(ltf: SmcInput, htf: SmcInput, timeline: MtfTimeline<T>, options: MtfOptions = {}): MtfResult<T> {
    validateInput(ltf);
    validateInput(htf);
    const p = parameters(options), low = source(ltf), high = source(htf), d = descriptor(timeline.descriptor);
    if (ltf.symbol !== htf.symbol || ltf.timeframe === htf.timeframe || ltf.tickSize !== htf.tickSize || !timeline.source || Object.keys(high).some(k => timeline.source[k as keyof MtfSource] !== high[k as keyof MtfSource]))
        throw new RangeError('Incompatible sources');
    const timelineId = identity(htf, { tickSize: htf.tickSize, descriptor: d }, 'mtf-timeline');
    if (timeline.id !== timelineId)
        throw new RangeError('Incompatible timeline context');
    const asOf = Math.min(ltf.asOf, htf.asOf), lp = closedPrefix({ ...ltf, asOf }), hp = closedPrefix({ ...htf, asOf });
    const received: number[] = [];
    let max = -Infinity;
    for (const b of htf.bars) {
        max = Math.max(max, b.availableAt);
        received.push(max);
    }
    let prev = -1, seq = -1;
    for (const r of timeline.records) {
        if (!Number.isSafeInteger(r.index) || r.index < 0 || r.index >= htf.bars.length || !Number.isSafeInteger(r.sequence) || r.sequence < 0 || r.index < prev || (r.index === prev && r.sequence <= seq)
            || r.id !== `${timelineId}/record/${r.index}/${r.sequence}` || r.confirmedAt !== htf.bars[r.index].closeTime || !Number.isFinite(r.availableAt) || r.availableAt < received[r.index])
            throw new RangeError('Invalid HTF event time/context');
        prev = r.index;
        seq = r.sequence;
    }
    const id = identity(ltf, { ltf: low, htf: high, timelineId, parameters: p }, 'multi-timeframe');
    const result: MtfResult<T> = { id, asOf, ltf: low, htf: high, timelineId, parameters: p, decisions: [] };
    const queue = new PriceQueue<MtfRecord<T>>((a, b) => a.availableAt < b.availableAt || a.availableAt === b.availableAt && (a.index < b.index || a.index === b.index && a.sequence < b.sequence));
    let cursor = 0, last: MtfRecord<T> | null = null;
    for (let index = 0; index < lp.length; index++) {
        const b = ltf.bars[index], decisionAt = p.decisionTime === 'ltf-availability' ? lp.arrivals[index] : b.closeTime;
        while (cursor < timeline.records.length && timeline.records[cursor].confirmedAt <= b.closeTime) {
            const r = timeline.records[cursor++];
            if (r.index < hp.length)
                queue.push(r);
        }
        const updates: MtfRecord<T>[] = [];
        while (queue.peek() && queue.peek()!.availableAt <= decisionAt) {
            const r = queue.pop()!;
            updates.push(r);
            if (!last || r.index > last.index || r.index === last.index && r.sequence > last.sequence)
                last = r;
        }
        updates.sort((a, b) => a.index - b.index || a.sequence - b.sequence);
        const age = last ? b.closeTime - last.confirmedAt : null;
        result.decisions.push({ id: `${id}/decision/${b.time}`, index, confirmedAt: b.closeTime, availableAt: lp.arrivals[index], decisionAt,
            status: !last ? 'missing' : p.maxAge !== undefined && age! > p.maxAge ? 'stale' : 'known', record: last, age, updates });
    }
    return result;
}
