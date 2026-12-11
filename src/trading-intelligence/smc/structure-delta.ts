import { createDeltaJournal, DeltaContinuity } from './delta-session';
import type { DeltaHeader, DeltaSession, DeltaSnapshot, DeltaUpdate } from './delta-session';
import { identity } from './contracts';
import type { Pivot, PivotOptions, StructureOptions, StructureLevel, StructureEvent, StructureState, SmcInput } from './contracts';
import { pivotParameters } from './pivot-core';
import { structureParameters } from './structure-core';
import type { StructureCoreChange } from './structure-changes';
export interface StructureDeltaContext {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    pivotOptions: PivotOptions;
    structureOptions: Required<StructureOptions>;
}
export type StructureLevelData = Omit<StructureLevel, 'pivot'> & {
    pivotId: string;
};
const pivotFields = ['high', 'low', 'protectedHigh', 'protectedLow'] as const;
const levelFields = ['highLevel', 'lowLevel', 'protectedHighLevel', 'protectedLowLevel'] as const;
export type StructureStateData = Pick<StructureState, 'index' | 'confirmedAt' | 'availableAt' | 'trend'> & Partial<Record<typeof pivotFields[number] | typeof levelFields[number], string>>;
export type StructureDeltaChange = {
    kind: 'pivot';
    value: Pivot;
} | {
    kind: 'level';
    value: StructureLevelData;
} | {
    kind: 'event';
    from: number;
    value: StructureEvent;
} | {
    kind: 'state';
    from: number;
    value: StructureStateData;
};
interface Payload {
    pivots: Pivot[];
    levels: StructureLevelData[];
    events: StructureEvent[];
    states: StructureStateData[];
}
export type StructureDeltaHeader = DeltaHeader<StructureDeltaContext>;
export type StructureDeltaSnapshot = DeltaSnapshot<StructureDeltaContext, Payload>;
export type StructureDeltaUpdate = DeltaUpdate<StructureDeltaContext, StructureDeltaChange>;
export type StructureDeltaSession = DeltaSession<StructureDeltaContext, Payload, StructureDeltaChange>;
const levelData = (l: StructureLevel): StructureLevelData => { const { pivot, ...rest } = l; return { ...rest, pivotId: pivot.id }; };
function stateData(s: StructureState): StructureStateData { return { index: s.index, confirmedAt: s.confirmedAt, availableAt: s.availableAt, trend: s.trend, high: s.high?.id, low: s.low?.id, protectedHigh: s.protectedHigh?.id, protectedLow: s.protectedLow?.id, highLevel: s.highLevel?.id, lowLevel: s.lowLevel?.id, protectedHighLevel: s.protectedHighLevel?.id, protectedLowLevel: s.protectedLowLevel?.id }; }
export function createStructureDeltaJournal(context: StructureDeltaContext, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => {
    pivots: Iterable<Pivot>;
    levels: Iterable<StructureLevel>;
    events: StructureEvent[];
    states: StructureState[];
}, capacity: number) {
    const journal = createDeltaJournal<StructureDeltaContext, Payload, StructureDeltaChange>(context, metadata, () => { const s = snapshot(); return structuredClone({ pivots: [...s.pivots], levels: [...s.levels].map(levelData), events: s.events, states: s.states.map(stateData) }); }, capacity);
    return { session: journal.session, invalidate: journal.invalidate, record(c: StructureCoreChange) { journal.record(() => structuredClone(c.kind === 'level' ? { kind: 'level', value: levelData(c.value) } : c.kind === 'state' ? { kind: 'state', from: c.from, value: stateData(c.value) } : c)); } };
}
function normalized(c: StructureDeltaContext): StructureDeltaContext {
    if (!c || typeof c.symbol !== 'string' || !c.symbol || typeof c.timeframe !== 'string' || !c.timeframe || typeof c.version !== 'string' || !c.version || !Number.isFinite(c.tickSize) || c.tickSize <= 0)
        throw new Error('Invalid structure context');
    return { symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, pivotOptions: pivotParameters(c.pivotOptions), structureOptions: structureParameters({ ...c, asOf: 0, bars: [] }, c.structureOptions) };
}
const contextKey = (c: StructureDeltaContext) => JSON.stringify(normalized(c));
const inputOf = (c: StructureDeltaContext): SmcInput => ({ ...c, asOf: 0, bars: [] });
const configOf = (c: StructureDeltaContext) => ({ pivotOptions: c.pivotOptions, ...c.structureOptions, tickSize: c.tickSize });
type Lookup<T> = {
    get(id: string): T | undefined;
};
function stamp(v: {
    index: number;
    confirmedAt: number;
    availableAt: number;
}, h: StructureDeltaHeader): void { if (!Number.isSafeInteger(v.index) || v.index < 0 || v.index >= h.processedBars || !Number.isFinite(v.confirmedAt) || !Number.isFinite(v.availableAt) || v.confirmedAt > v.availableAt || v.availableAt > h.asOf)
    throw new Error('Invalid structure time/index'); }
function checkPivot(p: Pivot, h: StructureDeltaHeader, previous?: Pivot): void {
    const c = normalized(h.context), o = c.pivotOptions;
    if (p.status !== 'confirmed' || !['high', 'low'].includes(p.kind) || !Number.isSafeInteger(p.index) || p.index < o.left || !Number.isFinite(p.time) || !Number.isFinite(p.price) || p.confirmationIndex !== p.index + o.right || !Number.isFinite(p.confirmedAt) || p.confirmedAt! <= p.time || JSON.stringify(pivotParameters(p.options)) !== JSON.stringify(o) || p.id !== identity(inputOf(c), o, `${p.kind}/${p.time}`))
        throw new Error('Invalid structure pivot');
    stamp({ index: p.confirmationIndex!, confirmedAt: p.confirmedAt!, availableAt: p.availableAt }, h);
    if (previous && (p.index < previous.index || p.index === previous.index && (previous.kind !== 'high' || p.kind !== 'low' || p.time !== previous.time || p.confirmedAt !== previous.confirmedAt || p.availableAt !== previous.availableAt) || p.index > previous.index && (p.time <= previous.time || p.confirmedAt! <= previous.confirmedAt!) || p.availableAt < previous.availableAt))
        throw new Error('Invalid structure pivot order');
}
function makeLevel(v: StructureLevelData, pivots: Lookup<Pivot>, h: StructureDeltaHeader): StructureLevel {
    const c = normalized(h.context), p = pivots.get(v.pivotId);
    stamp(v, h);
    if (!p || !['structural', 'protected'].includes(v.role) || v.index < p.confirmationIndex! || v.confirmedAt < p.confirmedAt! || v.availableAt < p.availableAt || v.role === 'structural' && v.index !== p.confirmationIndex || v.id !== identity(inputOf(c), configOf(c), `level/${v.role}/${p.id}/${v.index}`))
        throw new Error('Invalid structure activation');
    const { pivotId, ...rest } = v;
    return { ...rest, pivot: p };
}
function makeEvent(e: StructureEvent, pivots: Lookup<Pivot>, levels: Lookup<StructureLevel>, h: StructureDeltaHeader): StructureEvent {
    const c = normalized(h.context), p = pivots.get(e.pivotId), breakEvent = e.kind === 'BOS' || e.kind === 'CHoCH', l = e.levelId === undefined ? undefined : levels.get(e.levelId);
    stamp(e, h);
    if (!p || !['HH', 'HL', 'LH', 'LL', 'EH', 'EL', 'BOS', 'CHoCH'].includes(e.kind) || e.index < p.confirmationIndex! || e.confirmedAt < p.confirmedAt! || e.availableAt < p.availableAt || !Object.is(e.price, p.price) || e.pivotTime !== p.time ||
        (breakEvent ? (!l || l.pivot !== p || l.index > e.index || l.confirmedAt > e.confirmedAt || l.availableAt > e.availableAt || e.direction !== (p.kind === 'high' ? 'bullish' : 'bearish')) : (e.levelId !== undefined || e.direction !== 'neutral' || e.index !== p.confirmationIndex || (['HH', 'LH', 'EH'].includes(e.kind) ? p.kind !== 'high' : p.kind !== 'low'))) || e.id !== identity(inputOf(c), configOf(c), `${l?.id ?? p.id}/${e.kind}`))
        throw new Error('Invalid structure event links/ID');
    // levelId отсутствует у classification events, не добавляем новый undefined ключ.
    return { ...e };
}
function makeState(v: StructureStateData, pivots: Lookup<Pivot>, levels: Lookup<StructureLevel>, h: StructureDeltaHeader): StructureState {
    stamp(v, h);
    if (!['unknown', 'bullish', 'bearish'].includes(v.trend))
        throw new Error('Invalid trend');
    const s: StructureState = { index: v.index, confirmedAt: v.confirmedAt, availableAt: v.availableAt, trend: v.trend, high: undefined, low: undefined, protectedHigh: undefined, protectedLow: undefined, highLevel: undefined, lowLevel: undefined, protectedHighLevel: undefined, protectedLowLevel: undefined };
    for (const k of pivotFields) {
        const id = v[k], p = id === undefined ? undefined : pivots.get(id);
        if (id !== undefined && (!p || p.kind !== (k === 'high' || k === 'protectedHigh' ? 'high' : 'low') || p.confirmationIndex! > v.index || p.confirmedAt! > v.confirmedAt || p.availableAt > v.availableAt))
            throw new Error('Invalid state pivot ref');
        s[k] = p;
    }
    for (const k of levelFields) {
        const id = v[k], l = id === undefined ? undefined : levels.get(id);
        const pk = ({ highLevel: 'high', lowLevel: 'low', protectedHighLevel: 'protectedHigh', protectedLowLevel: 'protectedLow' } as const)[k];
        if (id !== undefined && (!l || l.pivot !== s[pk] || l.role !== (k.startsWith('protected') ? 'protected' : 'structural') || l.index > v.index || l.confirmedAt > v.confirmedAt || l.availableAt > v.availableAt))
            throw new Error('Invalid state level ref');
        s[k] = l;
    }
    if ((s.protectedHigh !== undefined) !== (s.protectedHighLevel !== undefined) || (s.protectedLow !== undefined) !== (s.protectedLowLevel !== undefined))
        throw new Error('Invalid protected refs');
    return s;
}
export class StructureDeltaConsumer {
    private pivots = new Map<string, Pivot>();
    private levels = new Map<string, StructureLevel>();
    private events: StructureEvent[] = [];
    private states: StructureState[] = [];
    private eventIds = new Set<string>();
    private consumed = new Set<string>();
    private lastPivot?: Pivot;
    private continuity = new DeltaContinuity(contextKey);
    constructor(sync: StructureDeltaSnapshot) { this.synchronize(sync); }
    /** Передача исключительного владения уже проверенным staging payload. */
    static adoptBounded(sync: StructureDeltaSnapshot): StructureDeltaConsumer {
        const consumer = Object.create(StructureDeltaConsumer.prototype) as StructureDeltaConsumer;
        consumer.continuity = new DeltaContinuity(contextKey);
        consumer.loadSnapshot(sync, true);
        return consumer;
    }
    static validateBounded(sync: StructureDeltaSnapshot, clock = () => {}): StructureDeltaConsumer {
        const validator = Object.create(StructureDeltaConsumer.prototype) as StructureDeltaConsumer;
        validator.continuity = new DeltaContinuity(contextKey);
        validator.loadSnapshot(sync, true, clock);
        return validator;
    }
    synchronize(sync: StructureDeltaSnapshot): void { this.loadSnapshot(sync, false); }
    private loadSnapshot(sync: StructureDeltaSnapshot, borrowed: boolean, clock = () => {}): void {
        const h = this.continuity.prepareSync(sync), p = new Map<string, Pivot>(), l = new Map<string, StructureLevel>(), events: StructureEvent[] = [], states: StructureState[] = [], ids = new Set<string>(), used = new Set<string>();
        let last: Pivot | undefined;
        for (const raw of (borrowed ? sync.pivots : structuredClone(sync.pivots))) {
            if (borrowed) clock();
            const value = { ...raw, confirmationIndex: raw.confirmationIndex, confirmedAt: raw.confirmedAt, options: pivotParameters(raw.options) };
            if (p.has(value.id))
                throw new Error('Duplicate pivot');
            checkPivot(value, h, last);
            p.set(value.id, value);
            last = value;
        }
        for (const raw of (borrowed ? sync.levels : structuredClone(sync.levels))) {
            if (borrowed) clock();
            if (l.has(raw.id))
                throw new Error('Duplicate level');
            l.set(raw.id, makeLevel(raw, p, h));
        }
        for (const raw of (borrowed ? sync.events : structuredClone(sync.events))) {
            if (borrowed) clock();
            const e = makeEvent(raw, p, l, h);
            this.checkEventOrder(e, events.at(-1), ids, used);
            events.push(e);
            ids.add(e.id);
            if (e.levelId)
                used.add(e.levelId);
        }
        for (const v of (borrowed ? sync.states : structuredClone(sync.states))) {
            if (borrowed) clock();
            if (v.index !== states.length)
                throw new Error('Invalid state offset');
            const s = makeState(v, p, l, h);
            this.checkStateOrder(s, states.at(-1));
            states.push(s);
        }
        this.checkTimes([...p.values()], [...l.values()], events, index => states[index]);
        if (states.length !== h.processedBars)
            throw new Error('Missing structure states');
        this.pivots = p;
        this.levels = l;
        this.events = events;
        this.states = states;
        this.eventIds = ids;
        this.consumed = used;
        this.lastPivot = last;
        this.continuity.commitSync(h);
    }
    private checkEventOrder(e: StructureEvent, last: StructureEvent | undefined, ids: {
        has(id: string): boolean;
    }, used: {
        has(id: string): boolean;
    }): void { if (ids.has(e.id) || e.levelId && used.has(e.levelId) || last && (e.index < last.index || e.confirmedAt < last.confirmedAt || e.availableAt < last.availableAt))
        throw new Error('Invalid event order/consumed activation'); }
    private checkStateOrder(s: StructureState, last?: StructureState): void { if (last && (s.confirmedAt <= last.confirmedAt || s.availableAt < last.availableAt))
        throw new Error('Invalid state time order'); }
    private checkTimes(pivots: Iterable<Pivot>, levels: Iterable<StructureLevel>, events: Iterable<StructureEvent>, state: (i: number) => StructureState | undefined): void {
        const check = (i: number, t: number, a: number) => { const s = state(i); if (!s || s.confirmedAt !== t || s.availableAt !== a)
            throw new Error('Inconsistent confirmation/state times'); };
        for (const p of pivots)
            check(p.confirmationIndex!, p.confirmedAt!, p.availableAt);
        for (const l of levels)
            check(l.index, l.confirmedAt, l.availableAt);
        for (const e of events)
            check(e.index, e.confirmedAt, e.availableAt);
    }
    get metadata(): StructureDeltaHeader { return this.continuity.metadata; }
    apply(update: StructureDeltaUpdate): void { try {
        this.accept(update);
    }
    catch (e) {
        this.continuity.fail();
        throw e;
    } }
    private accept(update: StructureDeltaUpdate): void {
        const h = this.continuity.prepareDelta(update), changes = structuredClone(update.changes), p = new Map<string, Pivot>(), l = new Map<string, StructureLevel>(), events: StructureEvent[] = [], states: StructureState[] = [], ids = new Set<string>(), used = new Set<string>();
        let last = this.lastPivot;
        const ps = { get: (id: string) => p.get(id) ?? this.pivots.get(id) }, ls = { get: (id: string) => l.get(id) ?? this.levels.get(id) };
        for (const c of changes) {
            if (c.kind === 'pivot') {
                const v = { ...c.value, confirmationIndex: c.value.confirmationIndex, confirmedAt: c.value.confirmedAt, options: pivotParameters(c.value.options) };
                if (ps.get(v.id) || v.confirmationIndex! < this.states.length)
                    throw new Error('Duplicate/old pivot');
                checkPivot(v, h, last);
                p.set(v.id, v);
                last = v;
            }
            else if (c.kind === 'level') {
                if (ls.get(c.value.id) || c.value.index < this.states.length)
                    throw new Error('Duplicate/old activation');
                l.set(c.value.id, makeLevel(c.value, ps, h));
            }
            else if (c.kind === 'event') {
                if (c.from !== this.events.length + events.length || c.value.index < this.states.length)
                    throw new Error('Invalid event offset');
                const e = makeEvent(c.value, ps, ls, h);
                this.checkEventOrder(e, events.at(-1) ?? this.events.at(-1), { has: id => ids.has(id) || this.eventIds.has(id) }, { has: id => used.has(id) || this.consumed.has(id) });
                events.push(e);
                ids.add(e.id);
                if (e.levelId)
                    used.add(e.levelId);
            }
            else if (c.kind === 'state') {
                if (c.from !== this.states.length + states.length || c.value.index !== c.from)
                    throw new Error('Invalid state offset');
                const s = makeState(c.value, ps, ls, h);
                this.checkStateOrder(s, states.at(-1) ?? this.states.at(-1));
                states.push(s);
            }
            else
                throw new Error('Unknown structure operation');
        }
        if (this.states.length + states.length !== h.processedBars)
            throw new Error('Missing structure states');
        this.checkTimes(p.values(), l.values(), events, i => i < this.states.length ? this.states[i] : states[i - this.states.length]);
        for (const [id, v] of p)
            this.pivots.set(id, v);
        for (const [id, v] of l)
            this.levels.set(id, v);
        for (const e of events) {
            this.events.push(e);
            this.eventIds.add(e.id);
            if (e.levelId)
                this.consumed.add(e.levelId);
        }
        for (const s of states)
            this.states.push(s);
        this.lastPivot = last;
        this.continuity.commitDelta(h);
    }
    snapshot() { const s = this.states.at(-1); return structuredClone({ events: this.events, states: this.states, trend: s?.trend ?? 'unknown', protectedHigh: s?.protectedHigh, protectedLow: s?.protectedLow }); }
}
