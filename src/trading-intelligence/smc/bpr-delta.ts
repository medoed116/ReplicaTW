import { createDeltaJournal, DeltaContinuity } from './delta-session';
import type { DeltaHeader, DeltaSession, DeltaSnapshot, DeltaUpdate } from './delta-session';
import { identity } from './contracts';
import type { FvgZone, FvgTransition } from './contracts';
import type { FvgChange } from './fvg-core';
import { bprParameters } from './bpr';
import type { BprParameters, BprResult, BprZone, BprEvent } from './bpr';
import type { BprCoreChange, BprZoneData } from './bpr-changes';
import { displacementParameters } from './incremental-displacement-core';
export interface BprDeltaContext {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: BprParameters;
}
export type BprDeltaChange = BprCoreChange | {
    kind: 'source-create';
    value: FvgZone;
} | {
    kind: 'source-append';
    id: string;
    from: number;
    transition: FvgTransition;
};
export type BprDeltaHeader = DeltaHeader<BprDeltaContext>;
export type BprDeltaSnapshot = DeltaSnapshot<BprDeltaContext, {
    result: BprResult;
}>;
export type BprDeltaUpdate = DeltaUpdate<BprDeltaContext, BprDeltaChange>;
export type BprDeltaSession = DeltaSession<BprDeltaContext, {
    result: BprResult;
}, BprDeltaChange>;
export function createBprDeltaJournal(context: BprDeltaContext, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => BprResult, maxChanges: number) {
    const journal = createDeltaJournal<BprDeltaContext, {
        result: BprResult;
    }, BprDeltaChange>(context, metadata, () => ({ result: snapshot() }), maxChanges);
    return { session: journal.session, invalidate: journal.invalidate, record(change: BprCoreChange): void { journal.record(() => structuredClone(change)); }, source(change: FvgChange): void {
            journal.record(() => {
                const z = change.source;
                return change.state === 'active' ? { kind: 'source-create', value: structuredClone(z) } :
                    { kind: 'source-append', id: z.id, from: z.transitions.length - 1, transition: { ...z.transitions[z.transitions.length - 1] } };
            });
        } };
}
function contextKey(c: BprDeltaContext): string {
    if (!c || typeof c.symbol !== 'string' || !c.symbol || typeof c.timeframe !== 'string' || !c.timeframe || typeof c.version !== 'string' || !c.version || !Number.isFinite(c.tickSize) || c.tickSize <= 0 || !c.parameters)
        throw new Error('Invalid BPR context');
    const p = bprParameters({ ...c.parameters, fvgDisplacement: c.parameters.fvgDisplacement ?? undefined });
    if (p.fvgDisplacement)
        p.fvgDisplacement = displacementParameters(p.fvgDisplacement);
    return JSON.stringify({ symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, parameters: p });
}
function checkZone(z: BprZoneData, sources: Pick<ReadonlyMap<string, FvgZone>, 'get'>, c: BprDeltaContext): void {
    const bull = sources.get(z.bullishFvgId), bear = sources.get(z.bearishFvgId);
    const p = JSON.parse(contextKey(c)) as BprDeltaContext;
    const key = identity({ ...p, asOf: 0, bars: [] }, { ...p.parameters, tickSize: p.tickSize }, 'bpr');
    const pair = `${key}/pair/${JSON.stringify([z.bullishFvgId, z.bearishFvgId])}`;
    if (!bull || !bear || bull.direction !== 'bullish' || bear.direction !== 'bearish' || z.bullishFvgId === z.bearishFvgId || z.firstParentId === z.lastParentId || ![z.bullishFvgId, z.bearishFvgId].includes(z.firstParentId) || ![z.bullishFvgId, z.bearishFvgId].includes(z.lastParentId) || sources.get(z.lastParentId)?.direction !== z.lastParentDirection || sources.get(z.lastParentId)?.transitions[0].index !== z.index || !((sources.get(z.firstParentId)?.transitions[0].index ?? Infinity) < z.index) || z.confirmationIndex !== z.index || z.parentConfirmationIndices[0] !== bull.transitions[0].index || z.parentConfirmationIndices[1] !== bear.transitions[0].index || z.pairId !== pair || z.id !== `${pair}/zone` || z.activationId !== `${z.id}/activation/${z.index}`)
        throw new Error('Invalid BPR parent/pair/activation links');
}
function checkEvent(e: BprEvent, z: BprZone, count: number): void {
    if (e.zoneId !== z.id || e.pairId !== z.pairId || e.activationId !== z.activationId || e.id !== `${z.activationId}/${e.kind}/${e.index}` || (count === 0 ? (e.kind !== 'created' || e.index !== z.index) : e.kind === 'created'))
        throw new Error('Invalid BPR event links');
}
const eventKey = (e: BprEvent) => JSON.stringify(Object.keys(e).sort().map(k => [k, e[k as keyof BprEvent]]));
export class BprDeltaConsumer {
    private result!: BprResult;
    private sources = new Map<string, FvgZone>();
    private zones = new Map<string, BprZone>();
    private eventIds = new Set<string>();
    private continuity = new DeltaContinuity(contextKey);
    constructor(sync: BprDeltaSnapshot) { this.synchronize(sync); }
    /** Передача исключительного владения уже проверенным staging payload. */
    static adoptBounded(sync: BprDeltaSnapshot): BprDeltaConsumer {
        const consumer = Object.create(BprDeltaConsumer.prototype) as BprDeltaConsumer;
        consumer.continuity = new DeltaContinuity(contextKey);
        consumer.loadSnapshot(sync, true);
        return consumer;
    }
    static validateBounded(sync: BprDeltaSnapshot, clock = () => {}): BprDeltaConsumer {
        const validator = Object.create(BprDeltaConsumer.prototype) as BprDeltaConsumer;
        validator.continuity = new DeltaContinuity(contextKey);
        validator.loadSnapshot(sync, true, clock);
        return validator;
    }
    synchronize(sync: BprDeltaSnapshot): void { this.loadSnapshot(sync, false); }
    private loadSnapshot(sync: BprDeltaSnapshot, borrowed: boolean, clock = () => {}): void {
        const header = this.continuity.prepareSync(sync), result = borrowed ? sync.result : structuredClone(sync.result);
        if (contextKey(result) !== contextKey(sync.context))
            throw new Error('Snapshot context mismatch');
        if (!borrowed) result.parameters = bprParameters({ ...result.parameters, fvgDisplacement: result.parameters.fvgDisplacement ?? undefined });
        const sources = new Map<string, FvgZone>(), zones = new Map<string, BprZone>(), ids = new Set<string>(), histories = new Map<string, BprEvent[]>();
        for (const s of result.sourceFvgs) {
            if (borrowed) clock();
            if (!s.id || sources.has(s.id) || !s.transitions.length)
                throw new Error('Invalid source snapshot');
            sources.set(s.id, s);
        }
        for (const z of result.zones) {
            if (borrowed) clock();
            if (zones.has(z.id))
                throw new Error('Duplicate zone');
            checkZone(z, sources, sync.context);
            zones.set(z.id, z);
            histories.set(z.id, []);
        }
        for (const e of result.events) {
            if (borrowed) clock();
            const z = zones.get(e.zoneId);
            if (!z || ids.has(e.id))
                throw new Error('Invalid event snapshot');
            const h = histories.get(z.id)!;
            checkEvent(e, z, h.length);
            ids.add(e.id);
            h.push(e);
        }
        for (const z of result.zones) {
            if (borrowed) clock();
            const h = histories.get(z.id)!;
            if (!h.length || h.length !== z.history.length || h.some((e, i) => eventKey(e) !== eventKey(z.history[i])))
                throw new Error('Invalid BPR snapshot history');
            if (borrowed && h.some((e, i) => e !== z.history[i])) throw new Error('BPR event alias');
            if (!borrowed) z.history = h;
        }
        this.result = result;
        this.sources = sources;
        this.zones = zones;
        this.eventIds = ids;
        this.continuity.commitSync(header);
    }
    get metadata(): BprDeltaHeader { return this.continuity.metadata; }
    apply(update: BprDeltaUpdate): void { try {
        this.accept(update);
    }
    catch (error) {
        this.continuity.fail();
        throw error;
    } }
    private accept(update: BprDeltaUpdate): void {
        const header = this.continuity.prepareDelta(update), changes = structuredClone(update.changes);
        const addedSources = new Map<string, FvgZone>(), sourceLengths = new Map<string, number>(), addedZones = new Map<string, BprZone>(), lengths = new Map<string, number>(), ids = new Set<string>();
        const sourceLookup: Pick<ReadonlyMap<string, FvgZone>, 'get'> = { get: (id: string) => addedSources.get(id) ?? this.sources.get(id) };
        let eventCount = this.result.events.length;
        for (const c of changes) {
            if (c.kind === 'source-create') {
                if (!c.value.id || this.sources.has(c.value.id) || addedSources.has(c.value.id) || c.value.transitions.length !== 1)
                    throw new Error('Invalid source creation');
                addedSources.set(c.value.id, c.value);
                sourceLengths.set(c.value.id, 1);
            }
            else if (c.kind === 'source-append') {
                const s = sourceLookup.get(c.id), len = sourceLengths.get(c.id) ?? s?.transitions.length;
                if (len === undefined || c.from !== len || !c.transition)
                    throw new Error('Invalid source offset');
                sourceLengths.set(c.id, len + 1);
            }
            else if (c.kind === 'zone') {
                if (this.zones.has(c.value.id) || addedZones.has(c.value.id) || 'history' in c.value)
                    throw new Error('Invalid zone creation');
                checkZone(c.value, sourceLookup, update.context);
                addedZones.set(c.value.id, { ...c.value, history: [] });
                lengths.set(c.value.id, 0);
            }
            else if (c.kind === 'event') {
                const e = c.event, z = addedZones.get(e.zoneId) ?? this.zones.get(e.zoneId);
                if (!z || this.eventIds.has(e.id) || ids.has(e.id) || c.from !== eventCount)
                    throw new Error('Invalid BPR event offset/ID');
                const length = lengths.get(z.id) ?? z.history.length;
                if (c.historyFrom !== length)
                    throw new Error('Invalid BPR history offset');
                checkEvent(e, z, length);
                lengths.set(z.id, length + 1);
                ids.add(e.id);
                eventCount++;
            }
            else
                throw new Error('Unknown BPR delta operation');
        }
        for (const id of addedZones.keys())
            if (!lengths.get(id))
                throw new Error('Missing created event');
        for (const c of changes) {
            if (c.kind === 'source-create') {
                this.result.sourceFvgs.push(c.value);
                this.sources.set(c.value.id, c.value);
            }
            else if (c.kind === 'source-append')
                this.sources.get(c.id)!.transitions.push(c.transition);
            else if (c.kind === 'zone') {
                const z = addedZones.get(c.value.id)!;
                this.result.zones.push(z);
                this.zones.set(z.id, z);
            }
            else {
                this.result.events.push(c.event);
                this.zones.get(c.event.zoneId)!.history.push(c.event);
                this.eventIds.add(c.event.id);
            }
        }
        this.continuity.commitDelta(header);
    }
    snapshot(): BprResult { return structuredClone(this.result); }
}
