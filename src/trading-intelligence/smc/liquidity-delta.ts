import { createDeltaJournal, DeltaContinuity } from './delta-session';
import type { DeltaHeader, DeltaSession, DeltaSnapshot, DeltaUpdate } from './delta-session';
import { identity, epsilon } from './contracts';
import type { Pivot } from './contracts';
import { pivotParameters } from './pivot-core';
import { liquidityParameters } from './liquidity-options';
import type { LiquidityParameters, LiquidityResult, LiquidityZone, LiquidityGeometry, LiquidityActivation, LiquidityEvent } from './liquidity-types';
import type { LiquidityCoreChange, LiquidityZoneData } from './liquidity-changes';
export interface LiquidityDeltaContext {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: LiquidityParameters;
}
export type LiquidityGeometryData = Omit<LiquidityGeometry, 'addedPivots'> & {
    addedPivotIds: string[];
};
export type LiquidityDeltaChange = Exclude<LiquidityCoreChange, {
    kind: 'geometry';
}> | {
    kind: 'geometry';
    zoneId: string;
    from: number;
    value: LiquidityGeometryData;
};
interface WireZone extends LiquidityZoneData {
    geometries: LiquidityGeometryData[];
    activations: LiquidityActivation[];
}
interface Payload {
    pivots: Pivot[];
    zones: WireZone[];
    events: LiquidityEvent[];
}
export type LiquidityDeltaHeader = DeltaHeader<LiquidityDeltaContext>;
export type LiquidityDeltaSnapshot = DeltaSnapshot<LiquidityDeltaContext, Payload>;
export type LiquidityDeltaUpdate = DeltaUpdate<LiquidityDeltaContext, LiquidityDeltaChange>;
export type LiquidityDeltaSession = DeltaSession<LiquidityDeltaContext, Payload, LiquidityDeltaChange>;
const geometryData = (g: LiquidityGeometry): LiquidityGeometryData => { const { addedPivots, ...rest } = g; return { ...rest, addedPivotIds: addedPivots.map(p => p.id) }; };
export function createLiquidityDeltaJournal(context: LiquidityDeltaContext, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => {
    pivots: Iterable<Pivot>;
    result: LiquidityResult;
}, capacity: number) {
    const journal = createDeltaJournal<LiquidityDeltaContext, Payload, LiquidityDeltaChange>(context, metadata, () => { const s = snapshot(); return structuredClone({ pivots: [...s.pivots], zones: s.result.zones.map(z => { const { history, geometries, activations, ...rest } = z; return { ...rest, originPivotId: geometries[0].addedPivots[0].id, geometries: geometries.map(geometryData), activations }; }), events: s.result.events }); }, capacity);
    return { session: journal.session, invalidate: journal.invalidate, record(c: LiquidityCoreChange) { journal.record(() => structuredClone(c.kind === 'geometry' ? { ...c, value: geometryData(c.value) } : c), c.kind === 'geometry' ? 1 + c.value.addedPivots.length : 1); } };
}
function normalize(c: LiquidityDeltaContext): LiquidityDeltaContext { if (!c || typeof c.symbol !== 'string' || !c.symbol || typeof c.timeframe !== 'string' || !c.timeframe || typeof c.version !== 'string' || !c.version || !Number.isFinite(c.tickSize) || c.tickSize <= 0 || !c.parameters)
    throw new Error('Invalid liquidity context'); return { symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, parameters: liquidityParameters(c.parameters) }; }
const contextKey = (c: LiquidityDeltaContext) => JSON.stringify(normalize(c));
const inputOf = (c: LiquidityDeltaContext) => ({ ...c, bars: [], asOf: 0 });
function stamp(v: {
    index: number;
    confirmedAt: number;
    availableAt: number;
}, h: LiquidityDeltaHeader): void { if (!Number.isSafeInteger(v.index) || v.index < 0 || v.index >= h.processedBars || !Number.isFinite(v.confirmedAt) || !Number.isFinite(v.availableAt) || v.confirmedAt > v.availableAt || v.availableAt > h.asOf)
    throw new Error('Invalid liquidity time'); }
interface Stored {
    zone: LiquidityZone;
    origin: Pivot;
    members: Set<string>;
    lastSweep?: LiquidityEvent;
}
interface Storage {
    result: LiquidityResult;
    pivots: Map<string, Pivot>;
    zones: Map<string, Stored>;
    geometries: Map<string, LiquidityGeometry>;
    activations: Map<string, LiquidityActivation>;
    eventIds: Set<string>;
}
interface Pending {
    base: Stored;
    gs: LiquidityGeometry[];
    as: LiquidityActivation[];
    es: LiquidityEvent[];
    members: Set<string>;
    lastSweep?: LiquidityEvent;
}
export class LiquidityDeltaConsumer {
    private result!: LiquidityResult;
    private pivots = new Map<string, Pivot>();
    private zones = new Map<string, Stored>();
    private geometries = new Map<string, LiquidityGeometry>();
    private activations = new Map<string, LiquidityActivation>();
    private eventIds = new Set<string>();
    private continuity = new DeltaContinuity(contextKey);
    constructor(sync: LiquidityDeltaSnapshot) { this.synchronize(sync); }
    get metadata(): LiquidityDeltaHeader { return this.continuity.metadata; }
    static adoptValidated(sync: LiquidityDeltaSnapshot, state: LiquidityDeltaConsumerState): LiquidityDeltaConsumer {
        const consumer=Object.create(LiquidityDeltaConsumer.prototype) as LiquidityDeltaConsumer;
        consumer.continuity=new DeltaContinuity(contextKey);
        const h=consumer.continuity.prepareSync(sync);
        consumer.result=state.result;consumer.pivots=state.pivots;consumer.zones=state.zones;consumer.geometries=state.geometries;consumer.activations=state.activations;consumer.eventIds=state.eventIds;
        consumer.continuity.commitSync(h);return consumer;
    }
    static adoptBounded(sync: LiquidityDeltaSnapshot): LiquidityDeltaConsumer {
        const consumer=Object.create(LiquidityDeltaConsumer.prototype) as LiquidityDeltaConsumer;
        consumer.continuity=new DeltaContinuity(contextKey);
        consumer.loadSnapshot(sync,false);
        return consumer;
    }
    synchronize(sync: LiquidityDeltaSnapshot): void { this.loadSnapshot(sync,true); }
    private loadSnapshot(sync: LiquidityDeltaSnapshot, copy: boolean): void {
        const h = this.continuity.prepareSync(sync), empty = buildLiquiditySnapshot(sync, h, copy);
        this.result = empty.result;
        this.pivots = empty.pivots;
        this.zones = empty.zones;
        this.geometries = empty.geometries;
        this.activations = empty.activations;
        this.eventIds = empty.eventIds;
        this.continuity.commitSync(h);
    }
    apply(update: LiquidityDeltaUpdate): void { try {
        const h = this.continuity.prepareDelta(update), state = new LiquidityDeltaConsumerState(h.context, { result: this.result, pivots: this.pivots, zones: this.zones, geometries: this.geometries, activations: this.activations, eventIds: this.eventIds });
        state.apply(structuredClone(update.changes), h, this.continuity.metadata.processedBars);
        this.continuity.commitDelta(h);
    }
    catch (e) {
        this.continuity.fail();
        throw e;
    } }
    snapshot(): LiquidityResult { return structuredClone(this.result); }
}
/** Атомарный append: прежние массивы и множества участников не копируются. */
class LiquidityDeltaConsumerState {
    result: LiquidityResult;
    pivots: Map<string, Pivot>;
    zones: Map<string, Stored>;
    geometries: Map<string, LiquidityGeometry>;
    activations: Map<string, LiquidityActivation>;
    eventIds: Set<string>;
    constructor(context: LiquidityDeltaContext, s?: Storage) { const c = normalize(context); this.result = s?.result ?? { symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, parameters: c.parameters, zones: [], events: [] }; this.pivots = s?.pivots ?? new Map(); this.zones = s?.zones ?? new Map(); this.geometries = s?.geometries ?? new Map(); this.activations = s?.activations ?? new Map(); this.eventIds = s?.eventIds ?? new Set(); }
    apply(changes: Iterable<LiquidityDeltaChange>, h: LiquidityDeltaHeader, minimumIndex = 0): void {
        let lastIndex = minimumIndex;
        const c = normalize(h.context), key = identity(inputOf(c), { ...c.parameters, tickSize: c.tickSize }, 'liquidity'), pivots = new Map<string, Pivot>(), pending = new Map<string, Pending>(), newZones: Pending[] = [], events: LiquidityEvent[] = [], gids = new Map<string, LiquidityGeometry>(), aids = new Map<string, LiquidityActivation>(), eids = new Set<string>();
        const pv = (id: string) => pivots.get(id) ?? this.pivots.get(id);
        const get = (id: string) => { let r = pending.get(id); if (!r) {
            const b = this.zones.get(id);
            if (!b)
                throw new Error('Unknown zone');
            r = { base: b, gs: [], as: [], es: [], members: new Set(), lastSweep: b.lastSweep };
            pending.set(id, r);
        } return r; };
        const lastG = (r: Pending) => r.gs.at(-1) ?? r.base.zone.geometries.at(-1), lastA = (r: Pending) => r.as.at(-1) ?? r.base.zone.activations.at(-1), lastE = (r: Pending) => r.es.at(-1) ?? r.base.zone.history.at(-1);
        for (const op of changes) {
            const index = op.kind === 'pivot' ? op.value.confirmationIndex : op.kind === 'zone' ? op.value.createdIndex : op.value.index;
            if (!Number.isSafeInteger(index) || index! < lastIndex || index! >= h.processedBars)
                throw new Error('Invalid change chronology');
            lastIndex = index!;
            if (op.kind === 'pivot') {
                const p = { ...op.value, confirmationIndex: op.value.confirmationIndex, confirmedAt: op.value.confirmedAt, options: pivotParameters(op.value.options) }, o = p.options;
                if (pv(p.id) || p.status !== 'confirmed' || !Number.isSafeInteger(p.index) || p.index < o.left || !['high', 'low'].includes(p.kind) || !Number.isFinite(p.price) || !Number.isFinite(p.time) || p.confirmationIndex !== p.index + o.right || !Number.isFinite(p.confirmedAt) || p.confirmedAt! <= p.time || !c.parameters.pivots.some(x => JSON.stringify(x) === JSON.stringify(o)) || p.id !== identity(inputOf(c), o, `${p.kind}/${p.time}`))
                    throw new Error('Invalid liquidity pivot');
                stamp({ index: p.confirmationIndex!, confirmedAt: p.confirmedAt!, availableAt: p.availableAt }, h);
                pivots.set(p.id, p);
            }
            else if (op.kind === 'zone') {
                const v = op.value, p = pv(v.originPivotId);
                if (!p || this.zones.has(v.id) || pending.has(v.id) || op.from !== this.result.zones.length + newZones.length || !['single', 'group'].includes(v.source) || v.id !== `${key}/${v.source}/${p.id}` || v.side !== (p.kind === 'high' ? 'BSL' : 'SSL') || v.scale !== p.options.scale || v.originIndex !== p.index || v.originTime !== p.time || v.createdIndex < p.confirmationIndex!)
                    throw new Error('Invalid zone ID/origin/offset');
                const { originPivotId, ...rest } = v, zone: LiquidityZone = { ...rest, geometries: [], activations: [], history: [] };
                const r: Pending = { base: { zone, origin: p, members: new Set() }, gs: [], as: [], es: [], members: new Set() };
                pending.set(zone.id, r);
                newZones.push(r);
            }
            else if (op.kind === 'geometry') {
                const r = get(op.zoneId), z = r.base.zone, v = op.value, previous = lastG(r), offset = z.geometries.length + r.gs.length;
                stamp(v, h);
                if (op.from !== offset || v.revision !== offset || v.id !== `${z.id}/geometry/${v.index}` || this.geometries.has(v.id) || gids.has(v.id) || v.index < z.createdIndex || !v.addedPivotIds.length || !Number.isFinite(v.low) || !Number.isFinite(v.high) || v.low > v.high || !Number.isFinite(v.referencePrice) || !Number.isFinite(v.toleranceUsed) || v.toleranceUsed < 0)
                    throw new Error('Invalid geometry revision/ID');
                const added: Pivot[] = [];
                let low = previous?.low, high = previous?.high, mean = previous?.referencePrice, count = previous?.memberCount ?? 0;
                for (const id of v.addedPivotIds) {
                    const p = pv(id);
                    if (!p || r.base.members.has(id) || r.members.has(id) || p.kind !== r.base.origin.kind || JSON.stringify(p.options) !== JSON.stringify(r.base.origin.options) || p.confirmationIndex! > v.index || p.confirmedAt! > v.confirmedAt || p.availableAt > v.availableAt)
                        throw new Error('Invalid added pivot ref');
                    r.members.add(id);
                    added.push(p);
                    count++;
                    low = low === undefined ? p.price : Math.min(low, p.price);
                    high = high === undefined ? p.price : Math.max(high, p.price);
                    mean = mean === undefined ? p.price : mean + (p.price - mean) / count;
                }
                const exact = v.high - v.low <= epsilon(inputOf(c), v.low, v.high), classification = z.source === 'single' ? 'single' : z.side === 'BSL' ? (exact ? 'EQH' : 'RELATIVE_EQH') : (exact ? 'EQL' : 'RELATIVE_EQL');
                if (v.memberCount !== count || !Object.is(v.low, low) || !Object.is(v.high, high) || !Object.is(v.referencePrice, mean) || v.classification !== classification || z.source === 'single' && (offset !== 0 || count !== 1) || z.source === 'group' && count < c.parameters.minMembers || offset === 0 && (added[0].id !== r.base.origin.id || v.index !== z.createdIndex))
                    throw new Error('Invalid geometry memberCount/content');
                const last = added.at(-1)!;
                if (last.confirmationIndex !== v.index || last.confirmedAt !== v.confirmedAt || last.availableAt !== v.availableAt)
                    throw new Error('Geometry confirmation mismatch');
                const { addedPivotIds, ...rest } = v;
                const geometry: LiquidityGeometry = { ...rest, addedPivots: added };
                r.gs.push(geometry);
                gids.set(v.id, geometry);
            }
            else if (op.kind === 'activation') {
                const r = get(op.zoneId), z = r.base.zone, a = { ...op.value, previousId: op.value.previousId }, g = lastG(r), previous = lastA(r);
                stamp(a, h);
                if (op.from !== z.activations.length + r.as.length || !g || a.zoneId !== z.id || a.geometryId !== g.id || a.previousId !== previous?.id || a.id !== `${z.id}/activation/${a.index}/${g.revision}` || this.activations.has(a.id) || aids.has(a.id) || a.index < g.index || a.confirmedAt < g.confirmedAt || a.availableAt < g.availableAt)
                    throw new Error('Invalid activation links/previousId');
                if (!previous ? (a.reason !== 'created' || a.index !== z.createdIndex || g.revision !== 0) : a.index <= previous.index || a.confirmedAt <= previous.confirmedAt || a.availableAt < previous.availableAt || !['expanded', 'reset'].includes(a.reason))
                    throw new Error('Invalid activation reason/time');
                if (a.reason === 'expanded' && (g.id === previous?.geometryId || g.index !== a.index) || a.reason === 'reset' && (g.id !== previous?.geometryId || c.parameters.reactivateAfterSweepBars === undefined || lastE(r)?.state !== 'swept' || !r.lastSweep || a.index - r.lastSweep.index < c.parameters.reactivateAfterSweepBars))
                    throw new Error('Invalid activation expansion/reset');
                r.as.push(a);
                aids.set(a.id, a);
            }
            else if (op.kind === 'event') {
                const e = op.value, r = get(e.zoneId), z = r.base.zone;
                stamp(e, h);
                const geometry = gids.get(e.geometryId) ?? this.geometries.get(e.geometryId), activation = aids.get(e.levelId) ?? this.activations.get(e.levelId);
                if (!geometry || !activation || activation.zoneId !== z.id || activation.geometryId !== geometry.id || e.id !== `${activation.id}/${e.kind}/${e.index}` || op.from !== this.result.events.length + events.length || op.historyFrom !== z.history.length + r.es.length || this.eventIds.has(e.id) || eids.has(e.id) || e.side !== z.side || e.sourceIndex !== z.originIndex || e.index < activation.index || e.confirmedAt < activation.confirmedAt || e.availableAt < activation.availableAt || !Number.isFinite(e.occurredAt) || e.occurredAt >= e.confirmedAt || e.simultaneousId !== `${key}/bar/${e.index}` || e.intrabarOrder !== 'unknown')
                    throw new Error('Invalid liquidity event links/offset');
                if (typeof e.overlap !== 'boolean' || typeof e.gap !== 'boolean' || e.overlap && e.gap)
                    throw new Error('Invalid interaction flags');
                const fixed = { created: 'active', expanded: 'active', activated: 'active', sweep: 'swept', run: 'broken', retest: 'retested', invalidated: 'invalidated', expired: 'expired' } as const;
                if (e.kind in fixed && e.state !== fixed[e.kind as keyof typeof fixed])
                    throw new Error('Invalid event state');
                if (!['created', 'expanded', 'activated', 'touch', 'wick', 'sweep', 'run', 'retest', 'invalidated', 'expired', 'gap', 'sealed'].includes(e.kind) || !['active', 'touched', 'swept', 'broken', 'retested', 'invalidated', 'expired'].includes(e.state))
                    throw new Error('Invalid event kind/state');
                const currentActivation = lastA(r)!;
                // До расширения на том же баре событие ещё может ссылаться на предыдущую активацию.
                if (activation.id !== currentActivation.id && !(currentActivation.index === e.index && currentActivation.previousId === activation.id))
                    throw new Error('Event uses retired activation');
                const prior = lastE(r), global = events.at(-1) ?? this.result.events.at(-1);
                if (prior && ['invalidated', 'expired'].includes(prior.state))
                    throw new Error('Terminal zone event');
                if (!prior ? e.kind !== 'created' || e.index !== z.createdIndex : e.kind === 'created' || e.index < prior.index || e.confirmedAt < prior.confirmedAt || e.availableAt < prior.availableAt)
                    throw new Error('Invalid zone event order');
                if (global && (e.index < global.index || e.confirmedAt < global.confirmedAt || e.availableAt < global.availableAt))
                    throw new Error('Invalid global event order');
                r.es.push(e);
                events.push(e);
                eids.add(e.id);
                if (e.kind === 'sweep')
                    r.lastSweep = e;
            }
            else
                throw new Error('Unknown liquidity operation');
        }
        for (const r of newZones)
            if (!r.gs.length || !r.as.length || r.es.length < 2 || r.es[0].kind !== 'created' || r.es[1].kind !== 'activated')
                throw new Error('Incomplete zone creation');
        for (const [id, p] of pivots)
            this.pivots.set(id, p);
        for (const r of newZones) {
            this.result.zones.push(r.base.zone);
            this.zones.set(r.base.zone.id, r.base);
        }
        for (const r of pending.values()) {
            for (const g of r.gs) {
                r.base.zone.geometries.push(g);
                this.geometries.set(g.id, g);
            }
            for (const a of r.as) {
                r.base.zone.activations.push(a);
                this.activations.set(a.id, a);
            }
            for (const e of r.es)
                r.base.zone.history.push(e);
            for (const id of r.members)
                r.base.members.add(id);
            r.base.lastSweep = r.lastSweep;
        }
        for (const e of events) {
            this.result.events.push(e);
            this.eventIds.add(e.id);
        }
    }
}

/** Те же business checks, borrowed payload без копирования полного графа. */
function buildLiquiditySnapshot(sync: LiquidityDeltaSnapshot, h: LiquidityDeltaHeader, copy: boolean, clock = () => { }): LiquidityDeltaConsumerState {
    const payload = copy ? structuredClone({ pivots: sync.pivots, zones: sync.zones, events: sync.events }) : sync, buckets = new Map<number, LiquidityDeltaChange[]>();
    const add = (i: number, c: LiquidityDeltaChange) => {
        clock();
        if (!Number.isSafeInteger(i) || i < 0 || i >= h.processedBars)
            throw new Error('Invalid snapshot index');
        const b = buckets.get(i) ?? [];
        b.push(c);
        buckets.set(i, b);
    };
    for (const p of payload.pivots)
        add(p.confirmationIndex!, { kind: 'pivot', value: p });
    payload.zones.forEach((z, from) => { const { geometries, activations, ...value } = z; add(z.createdIndex, { kind: 'zone', from, value }); });
    for (const z of payload.zones)
        z.geometries.forEach((value, from) => add(value.index, { kind: 'geometry', zoneId: z.id, from, value }));
    for (const z of payload.zones)
        z.activations.forEach((value, from) => add(value.index, { kind: 'activation', zoneId: z.id, from, value }));
    const counts = new Map<string, number>();
    payload.events.forEach((value, from) => { const historyFrom = counts.get(value.zoneId) ?? 0; counts.set(value.zoneId, historyFrom + 1); add(value.index, { kind: 'event', from, historyFrom, value }); });
    const empty = new LiquidityDeltaConsumerState(h.context);
    const iterator = function* () { for (const i of [...buckets.keys()].sort((a, b) => a - b))
        for (const change of buckets.get(i)!) {
            clock();
            yield change;
        } };
    empty.apply(iterator(), h);
    return empty;
}
export function validateLiquidityBoundedSnapshot(sync: LiquidityDeltaSnapshot, clock = () => { }, prepare = false): LiquidityDeltaConsumer | undefined {
    const dense = (values: unknown): void => {
        if (!Array.isArray(values)) throw new Error('Invalid liquidity collection');
        let count = 0;
        for (let i = 0; i < values.length; i++) {
            clock();
            if (!Object.hasOwn(values, i)) throw new Error('Sparse liquidity collection');
            count++;
        }
        if (count !== values.length) throw new Error('Liquidity collection length mismatch');
    };
    dense(sync.pivots); dense(sync.zones); dense(sync.events);
    for (const zone of sync.zones) {
        dense(zone.geometries); dense(zone.activations);
        for (const geometry of zone.geometries) dense(geometry.addedPivotIds);
    }
    const h = new DeltaContinuity(contextKey).prepareSync(sync);
    const state=buildLiquiditySnapshot(sync, h, false, clock);
    return prepare ? LiquidityDeltaConsumer.adoptValidated(sync,state) : undefined;
}
