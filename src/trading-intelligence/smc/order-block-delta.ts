import { orderBlockBootstrapBridge } from './order-block-bootstrap-bridge';
import { beforeDeltaBootstrap } from './delta-session';
import { createDeltaJournal, DeltaContinuity } from './delta-session';
import type { DeltaHeader, DeltaSnapshot, DeltaUpdate, DeltaSession } from './delta-session';
import { identity, epsilon } from './contracts';
import { normalizeOrderBlockOptions } from './order-block-options';
import type { OrderBlockOptions, OrderBlockParameters, OrderBlockResult, OrderBlockCandidate, OrderBlockZone, BreakerCandidate } from './order-block-types';
import type { OrderBlockChange } from './order-block-changes';
export interface OrderBlockDeltaContext {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: OrderBlockParameters;
}
/** Локальные ссылки графа не заменяют рыночные ID. Теги различают undefined и отсутствие поля. */
type Atom = string | number | boolean | null | {
    ref: number;
} | {
    undefined: true;
};
export interface ObRegistryNode {
    array: boolean;
    fields: [
        string,
        Atom
    ][];
}
export type OrderBlockDeltaChange = OrderBlockChange extends infer C ? C extends {
    value: unknown;
} ? Omit<C, 'value'> & {
    value: number;
} : never : never;
interface Payload {
    registry: ObRegistryNode[];
    root: number;
}
export type OrderBlockDeltaSnapshot = DeltaSnapshot<OrderBlockDeltaContext, Payload>;
export type OrderBlockDeltaUpdate = DeltaUpdate<OrderBlockDeltaContext, OrderBlockDeltaChange & {
    registry: ObRegistryNode[];
    registryFrom: number;
}>;
export type OrderBlockDeltaSession = DeltaSession<OrderBlockDeltaContext, Payload, OrderBlockDeltaUpdate['changes'][number]>;
function encoder() {
    let ids = new WeakMap<object, number>(), count = 0;
    const cost = (value: unknown, seen = new WeakSet<object>()): number => { if (!value || typeof value !== 'object' || ids.has(value) || seen.has(value))
        return 1; seen.add(value); return 1 + Object.values(value).reduce<number>((n, v) => n + cost(v, seen), 0); };
    const encode = (value: unknown): {
        registry: ObRegistryNode[];
        value: number;
        registryFrom: number;
    } => {
        const registry: ObRegistryNode[] = [], registryFrom = count;
        const atom = (v: any): Atom => { if (v === undefined)
            return { undefined: true }; if (v === null || typeof v !== 'object')
            return v; const known = ids.get(v); if (known !== undefined)
            return { ref: known }; const node: ObRegistryNode = { array: Array.isArray(v), fields: [] }; for (const k of Object.keys(v))
            node.fields.push([k, atom(v[k])]); const id = count++; ids.set(v, id); registry.push(node); return { ref: id }; };
        const ref = atom(value);
        if (!ref || typeof ref !== 'object' || !('ref' in ref))
            throw new Error('Object required');
        return { registry, registryFrom, value: ref.ref };
    };
    return { cost, encode, seed(root: object) { const bridge=orderBlockBootstrapBridge(root); ids=bridge.ids; count=bridge.registry.size; }, reset() { ids = new WeakMap(); count = 0; } };
}
export function createOrderBlockDeltaJournal(context: OrderBlockDeltaContext, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => OrderBlockResult, capacity: number) {
    const graph = encoder(), j = createDeltaJournal<OrderBlockDeltaContext, Payload, OrderBlockDeltaUpdate['changes'][number]>(context, metadata, () => { graph.reset(); const e = graph.encode(snapshot()); return { registry: structuredClone(e.registry), root: e.value }; }, capacity);
    beforeDeltaBootstrap(j.session, () => graph.seed(snapshot()));
    return { session: j.session, invalidate: j.invalidate, record(c: OrderBlockChange) { j.record(() => { const e = graph.encode(c.value); return structuredClone({ ...c, ...e }); }, graph.cost(c.value)); } };
}
function normalized(c: OrderBlockDeltaContext): OrderBlockDeltaContext {
    if (!c || ![c.symbol, c.timeframe, c.version].every(x => typeof x === 'string' && x.trim()) || !Number.isFinite(c.tickSize) || c.tickSize <= 0 || !c.parameters)
        throw new Error('Invalid OB context');
    const p = c.parameters;
    const parameters = normalizeOrderBlockOptions({ ...p, fvg: p.fvg === null ? undefined : { ...p.fvg, required: true }, sweep: p.sweep === null ? undefined : { ...p.sweep, required: true, options: p.sweep.parameters } } as OrderBlockOptions);
    return { symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, parameters };
}
const contextKey = (c: OrderBlockDeltaContext) => JSON.stringify(normalized(c));
function decode(nodes: ObRegistryNode[], from: number, known: Map<number, any>) {
    const added = new Map<number, any>();
    if (from !== known.size)
        throw new Error('Registry offset');
    const atom = (a: Atom): any => { if (a === null || typeof a !== 'object') {
        if (typeof a === 'number' && !Number.isFinite(a))
            throw new Error('Invalid number');
        return a;
    } if (Object.keys(a).length !== 1)
        throw new Error('Invalid atom'); if ('undefined' in a && a.undefined === true)
        return undefined; if ('ref' in a && Number.isSafeInteger(a.ref) && (added.has(a.ref) || known.has(a.ref)))
        return added.has(a.ref) ? added.get(a.ref) : known.get(a.ref); throw new Error('Unknown registry reference'); };
    nodes.forEach((node, n) => { if (typeof node.array !== 'boolean' || !Array.isArray(node.fields))
        throw new Error('Invalid registry node'); const v: any = node.array ? [] : {}, keys = new Set<string>(); for (const [k, a] of node.fields) {
        if (typeof k !== 'string' || keys.has(k) || ['__proto__', 'prototype', 'constructor'].includes(k) || node.array && k !== String(v.length))
            throw new Error('Invalid registry field');
        keys.add(k);
        Object.defineProperty(v, k, { value: atom(a), writable: true, enumerable: true, configurable: true });
    } added.set(from + n, v); });
    return added;
}
interface State {
    result: OrderBlockResult;
    registry: Map<number, any>;
    candidates: Map<string, OrderBlockCandidate>;
    zones: Map<string, OrderBlockZone>;
    breakers: Map<string, BreakerCandidate>;
    events: Map<string, any>;
}
function time(v: any, h: DeltaHeader<OrderBlockDeltaContext>) { if (!Number.isSafeInteger(v.index) || v.index < 0 || v.index >= h.processedBars || !Number.isFinite(v.confirmedAt) || !Number.isFinite(v.availableAt) || v.confirmedAt > v.availableAt || v.availableAt > h.asOf)
    throw new Error('Invalid OB time'); }
function checks(s: State, h: DeltaHeader<OrderBlockDeltaContext>) {
    const c = normalized(h.context), p = c.parameters, input = { ...c, bars: [], asOf: 0 }, key = identity(input, { ...p, tickSize: c.tickSize }, 'order-block');
    const evidence = (e: any, i: number) => { if (e) {
        time(e, h);
        if (e.index > i)
            throw new Error('Future evidence');
    } };
    const geometry = (v: any) => { if (!Number.isFinite(v.low) || !Number.isFinite(v.high) || !(v.high > v.low) || !Number.isFinite(v.high - v.low))
        throw new Error('Invalid OB geometry'); };
    const candidate = (v: OrderBlockCandidate) => {
        const e = v.structureEvent;
        evidence(e, v.createdIndex);
        if (v.id !== `${key}/candidate/${e.id}` || e.index !== v.createdIndex || e.direction !== v.direction || !['BOS', ...(p.allowChoch ? ['CHoCH'] : [])].includes(e.kind) || !p.structures.some(stream => e.levelId?.startsWith(identity(input, { pivotOptions: stream.pivot, ...stream.structure, tickSize: c.tickSize }, 'level/')) && e.id === identity(input, { pivotOptions: stream.pivot, ...stream.structure, tickSize: c.tickSize }, `${e.levelId}/${e.kind}`)))
            throw new Error('Invalid candidate structure');
        evidence(v.impulse, v.createdIndex);
        if (v.impulse && (v.impulse.direction !== v.direction || v.createdIndex - v.impulse.index > p.maxDisplacementToStructureBars || !v.impulse.id.startsWith(identity(input, { ...p.displacement, tickSize: c.tickSize }, 'displacement/'))))
            throw new Error('Invalid impulse');
        if (v.source) {
            const a = v.source;
            if (!v.impulse || a.id !== `${c.symbol}/${c.timeframe}/${c.version}/candle/${a.time}` || !Number.isSafeInteger(a.index) || a.index < 0 || a.index >= v.impulse.index || v.impulse.index - a.index > p.searchBars || ![a.open, a.high, a.low, a.close, a.time].every(Number.isFinite) || a.high < Math.max(a.open, a.close, a.low) || a.low > Math.min(a.open, a.close, a.high))
                throw new Error('Invalid source');
            geometry(v);
            const low = p.geometry === 'body' ? Math.min(a.open, a.close) : a.low, high = p.geometry === 'body' ? Math.max(a.open, a.close) : a.high;
            if (v.low !== low || v.high !== high || (v.direction === 'bullish' ? a.close >= a.open - epsilon(input, a.open, a.close) : a.close <= a.open + epsilon(input, a.open, a.close)))
                throw new Error('Invalid source geometry');
        }
    };
    const breaker = (v: BreakerCandidate) => { const parent = s.zones.get(v.parentBlockId), inv = s.events.get(v.invalidationEventId); geometry(v); if (!p.breaker.enabled || !parent || parent.kind !== 'order-block' || !inv || inv.zoneId !== parent.id || inv.kind !== 'invalidated' || v.createdIndex !== inv.index || v.id !== `${parent.id}/breaker-candidate/${v.createdIndex}` || v.direction == parent.direction || v.low !== parent.low || v.high !== parent.high)
        throw new Error('Invalid breaker parent'); };
    const zone = (v: OrderBlockZone) => {
        geometry(v);
        time(v.activation, h);
        for (const e of [v.structureEvent, v.impulse, v.fvg, v.sweep?.event])
            if (e && (e.index > v.createdIndex || e.confirmedAt > v.activation.confirmedAt || e.availableAt > v.activation.availableAt))
                throw new Error('Unavailable zone evidence');
        if (v.id !== `${v.candidateId}/block` || v.activation.id !== `${v.id}/activation/${v.createdIndex}` || v.activation.index !== v.createdIndex || v.width !== v.high - v.low || v.midpoint !== v.low + v.width / 2)
            throw new Error('Invalid zone activation');
        if (v.kind === 'order-block') {
            const a = s.candidates.get(v.candidateId);
            if (!a || a.source !== v.source || a.impulse !== v.impulse || a.structureEvent !== v.structureEvent || v.low !== a.low || v.high !== a.high || v.parentBlockId !== undefined || v.breakerEvidence !== undefined)
                throw new Error('Invalid OB evidence links');
            if (p.fvg && !v.fvg || p.sweep && !v.sweep)
                throw new Error('Missing filter evidence');
            evidence(v.fvg, v.createdIndex);
            if (v.fvg && v.fvg.index !== v.impulse!.index + 1)
                throw new Error('Invalid FVG link');
            if (v.sweep) {
                const l = v.sweep;
                evidence(l.event, v.createdIndex);
                if (!p.sweep || l.event.kind !== 'sweep' || l.zoneId !== l.event.zoneId || l.levelId !== l.event.levelId || l.event.side !== (v.direction === 'bullish' ? 'SSL' : 'BSL') || !p.sweep.scales.includes(l.scale) || !p.sweep.sources.includes(l.source) || l.event.index < a.source!.index || l.event.index > a.impulse!.index || a.impulse!.index - l.event.index > p.sweep.maxAgeBars)
                    throw new Error('Invalid sweep evidence');
            }
        }
        else if (v.kind === 'breaker') {
            const a = s.breakers.get(v.candidateId), parent = a && s.zones.get(a.parentBlockId);
            if (!a || !parent || parent.kind !== 'order-block' || v.parentBlockId !== parent.id || v.source !== parent.source || v.direction !== a.direction || v.low !== a.low || v.high !== a.high || v.createdIndex <= a.createdIndex || v.createdIndex - a.createdIndex > p.breaker.waitBars || v.breakerEvidence?.invalidationEventId !== a.invalidationEventId || v.breakerEvidence.retestIndex !== v.createdIndex || v.breakerEvidence.structureEvent !== v.structureEvent || p.breaker.requireStructure && !v.structureEvent || v.impulse !== undefined || v.fvg !== undefined || v.sweep !== undefined)
                throw new Error('Invalid breaker evidence');
            evidence(v.structureEvent, v.createdIndex);
            if (v.structureEvent && (v.structureEvent.direction !== v.direction || v.structureEvent.index < a.createdIndex))
                throw new Error('Invalid breaker structure');
        }
        else
            throw new Error('Unknown zone kind');
    };
    const event = (v: any, z: OrderBlockZone, previous: any) => {
        time(v, h);
        if (v.zoneId !== z.id || v.activationId !== z.activation.id || v.id !== `${z.activation.id}/${v.kind}/${v.index}` || v.simultaneousId !== `${key}/bar/${v.index}` || v.intrabarOrder !== 'unknown' || ![v.depth, v.barDepth].every(n => Number.isFinite(n) && n >= 0 && n <= 1) || typeof v.overlap !== 'boolean' || typeof v.gap !== 'boolean' || v.overlap && v.gap || v.index < z.createdIndex || v.confirmedAt < z.activation.confirmedAt || v.availableAt < z.activation.availableAt)
            throw new Error('Invalid zone event');
        if (!previous) {
            if (v.kind !== 'confirmed' || v.state !== 'fresh' || v.index !== z.createdIndex || v.depth !== 0)
                throw new Error('Invalid initial event');
        }
        else if (['invalidated', 'expired'].includes(previous.state) || v.index <= previous.index || v.confirmedAt <= previous.confirmedAt || v.availableAt < previous.availableAt || v.depth < previous.depth || !['tested', 'partial', 'full', 'invalidated', 'expired'].includes(v.kind) || v.kind !== 'tested' && v.kind !== v.state || v.kind === 'full' && v.depth !== 1 || v.kind === 'partial' && !(v.depth > 0 && v.depth < 1) || v.kind === 'tested' && v.state !== (previous.state === 'fresh' ? 'tested' : previous.state))
            throw new Error('Invalid zone lifecycle');
    };
    const transition = (v: any, a: any, previous: any, isBreaker: boolean) => { time(v, h); if (v.id !== `${a.id}/${v.state}/${v.index}` || v.index < a.createdIndex || !previous && (v.state !== 'candidate' || v.index !== a.createdIndex) || previous && (previous.state !== 'candidate' || !['confirmed', 'expired', ...(isBreaker ? ['invalidated'] : ['rejected'])].includes(v.state) || v.index < previous.index || v.confirmedAt < previous.confirmedAt || v.availableAt < previous.availableAt))
        throw new Error('Invalid candidate lifecycle'); if (v.state === 'confirmed') {
        const z = s.zones.get(v.zoneId);
        if (!z || z.candidateId !== a.id || z.createdIndex !== v.index)
            throw new Error('Invalid confirmation link');
    }
    else if (v.zoneId !== undefined)
        throw new Error('Unexpected zone link'); };
    return { candidate, breaker, zone, event, transition };
}
class Overlay<T> extends Map<string, T> {
    constructor(private base: Map<string, T>) { super(); }
    get(k: string) { return super.has(k) ? super.get(k) : this.base.get(k); }
    has(k: string) { return super.has(k) || this.base.has(k); }
}
function state(result: OrderBlockResult, registry: Map<number, any>): State { return { result, registry, candidates: new Map(result.candidates.map(x => [x.id, x])), zones: new Map(result.zones.map(x => [x.id, x])), breakers: new Map(result.breakerCandidates.map(x => [x.id, x])), events: new Map(result.events.map(x => [x.id, x])) }; }
export class OrderBlockDeltaConsumer {
    private s!: State;
    private continuity = new DeltaContinuity(contextKey);
    constructor(sync: OrderBlockDeltaSnapshot) { this.synchronize(sync); }
    static adoptBounded(sync: import('./bounded-sync-contracts').OrderBlockGraphBootstrap, clock=()=>{}): OrderBlockDeltaConsumer {
        const consumer=Object.create(OrderBlockDeltaConsumer.prototype) as OrderBlockDeltaConsumer;
        consumer.continuity=new DeltaContinuity(contextKey);
        const h=consumer.continuity.prepareSync(sync);
        const bridge=orderBlockBootstrapBridge(sync.result);
        consumer.s=validateOrderBlockResult(sync.result,h,bridge.registry,clock);
        consumer.continuity.commitSync(h);
        return consumer;
    }
    get metadata() { return this.continuity.metadata; }
    snapshot(): OrderBlockResult { return structuredClone(this.s.result); }
    synchronize(sync: OrderBlockDeltaSnapshot) {
        const h = this.continuity.prepareSync(sync), registry = decode(structuredClone(sync.registry), 0, new Map()), result = registry.get(sync.root) as OrderBlockResult, c = normalized(h.context);
        const s = validateOrderBlockResult(result, h, registry);
        this.s = s;
        this.continuity.commitSync(h);
    }
    apply(delta: OrderBlockDeltaUpdate) {
        try {
            const h = this.continuity.prepareDelta(delta), s = this.s, addedRegistry = new Map<number, any>(), newCandidates = new Overlay(s.candidates), newZones = new Overlay(s.zones), newBreakers = new Overlay(s.breakers), newEvents = new Overlay(s.events), next = { ...s, candidates: newCandidates, zones: newZones, breakers: newBreakers, events: newEvents }, v = checks(next, h), ops = structuredClone(delta.changes), pending: {
                array: any[];
                value: any;
            }[] = [], histories = new Map<any[], any[]>();
            let ci = 0, zi = 0, bi = 0, ei = 0, lastIndex = this.continuity.metadata.processedBars;
            const tail = (a: any[]) => histories.get(a)?.at(-1) ?? a.at(-1), length = (a: any[]) => a.length + (histories.get(a)?.length ?? 0), append = (a: any[], value: any) => { const list = histories.get(a) ?? []; list.push(value); histories.set(a, list); pending.push({ array: a, value }); };
            for (const op of ops) {
                const known = { size: s.registry.size + addedRegistry.size, has: (n: number) => addedRegistry.has(n) || s.registry.has(n), get: (n: number) => addedRegistry.has(n) ? addedRegistry.get(n) : s.registry.get(n) } as Map<number, any>;
                const nodes = decode(op.registry, op.registryFrom, known);
                for (const [n, x] of nodes)
                    addedRegistry.set(n, x);
                const value = known.get(op.value);
                if (!value)
                    throw new Error('Missing change value');
                const index = 'createdIndex' in value ? value.createdIndex : value.index;
                if (!Number.isSafeInteger(index) || index < lastIndex || index >= h.processedBars)
                    throw new Error('Change chronology');
                lastIndex = index;
                if (op.kind === 'candidate') {
                    if (op.from !== s.result.candidates.length + ci++ || newCandidates.has(value.id))
                        throw new Error('Candidate offset/ID');
                    const a = { ...value, history: [] };
                    v.candidate(a);
                    newCandidates.set(a.id, a);
                    pending.push({ array: s.result.candidates, value: a });
                }
                else if (op.kind === 'zone') {
                    if (op.from !== s.result.zones.length + zi++ || newZones.has(value.id))
                        throw new Error('Zone offset/ID');
                    const z = { ...value, history: [] };
                    v.zone(z);
                    newZones.set(z.id, z);
                    pending.push({ array: s.result.zones, value: z });
                }
                else if (op.kind === 'breaker') {
                    if (op.from !== s.result.breakerCandidates.length + bi++ || newBreakers.has(value.id))
                        throw new Error('Breaker offset/ID');
                    const b = { ...value, history: [] };
                    v.breaker(b);
                    newBreakers.set(b.id, b);
                    pending.push({ array: s.result.breakerCandidates, value: b });
                }
                else if (op.kind === 'event') {
                    const z = newZones.get(value.zoneId);
                    if (!z || op.from !== s.result.events.length + ei++ || op.historyFrom !== length(z.history) || newEvents.has(value.id))
                        throw new Error('Event offset/link');
                    v.event(value, z, tail(z.history));
                    newEvents.set(value.id, value);
                    append(z.history, value);
                    pending.push({ array: s.result.events, value });
                }
                else if (op.kind === 'candidate-event' || op.kind === 'breaker-event') {
                    const a = op.kind === 'candidate-event' ? newCandidates.get(op.id) : newBreakers.get(op.id);
                    if (!a || op.from !== length(a.history))
                        throw new Error('Candidate history offset');
                    v.transition(value, a, tail(a.history), op.kind === 'breaker-event');
                    append(a.history, value);
                }
                else
                    throw new Error('Unknown OB operation');
            }
            for (const list of [newCandidates, newZones, newBreakers])
                for (const a of list.values())
                    if (length(a.history) === 0)
                        throw new Error('Missing creation history');
            for (const item of pending)
                item.array.push(item.value);
            for (const [k, x] of addedRegistry)
                s.registry.set(k, x);
            for (const [dest, src] of [[s.candidates, newCandidates], [s.zones, newZones], [s.breakers, newBreakers], [s.events, newEvents]] as [
                Map<string, any>,
                Map<string, any>
            ][])
                for (const [k, x] of src)
                    dest.set(k, x);
            this.continuity.commitDelta(h);
        }
        catch (e) {
            this.continuity.fail();
            throw e;
        }
    }
}

/** Общие business checks decoded result; bootstrap не использует legacy numeric registry. */
function validateOrderBlockResult(result: OrderBlockResult, h: DeltaHeader<OrderBlockDeltaContext>, registry = new Map<number, any>(), clock = () => {}): State {
 const c = normalized(h.context);
        if (!result || result.symbol !== c.symbol || result.timeframe !== c.timeframe || result.version !== c.version || result.tickSize !== c.tickSize || contextKey({ ...c, parameters: result.parameters }) !== contextKey(c))
            throw new Error('Invalid initial context');
        const s = state(result, registry), v = checks(s, h);
        if (s.candidates.size !== result.candidates.length || s.zones.size !== result.zones.length || s.breakers.size !== result.breakerCandidates.length || s.events.size !== result.events.length)
            throw new Error('Duplicate initial ID');
        for (const x of result.candidates)
            v.candidate(x);
        for (const x of result.breakerCandidates)
            v.breaker(x);
        for (const x of result.zones) {
            clock();
            v.zone(x);
            let prev;
            for (const e of x.history) {
            clock();
                if (s.events.get(e.id) !== e)
                    throw new Error('Event alias');
                v.event(e, x, prev);
                prev = e;
            }
        }
        let total = 0;
        for (const z of result.zones)
            total += z.history.length;
        if (total !== result.events.length)
            throw new Error('Initial event coverage');
        for (const [list, breaker] of [[result.candidates, false], [result.breakerCandidates, true]] as const)
            for (const a of list) {
            clock();
                let prev;
                for (const e of a.history) {
            clock();
                    v.transition(e, a, prev, breaker);
                    prev = e;
                }
                if (!prev)
                    throw new Error('Empty history');
            }

return s;
}
export function validateOrderBlockBoundedResult(result: OrderBlockResult, h: DeltaHeader<OrderBlockDeltaContext>, clock = () => {}, prepare=false): OrderBlockDeltaConsumer | undefined {
 if(prepare)return OrderBlockDeltaConsumer.adoptBounded({...h,kind:'snapshot',projection:'order-block-graph-v1',result},clock);
 const header = new DeltaContinuity(contextKey).prepareSync({...h,kind:'snapshot'}); validateOrderBlockResult(result,header,new Map(),clock);
 return undefined;
}
