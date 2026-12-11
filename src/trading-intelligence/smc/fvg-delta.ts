import { createDeltaJournal, DeltaContinuity } from './delta-session';
import type { DisplacementOptions, FvgZone, FvgTransition } from './contracts';
import { displacementParameters } from './incremental-displacement-core';
import type { FvgChange } from './fvg-core';
export interface FvgDeltaContext {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    minTicks: number;
    displacement: DisplacementOptions | null;
}
export interface FvgDeltaHeader {
    apiVersion: 1;
    sessionId: string;
    generation: number;
    sequence: number;
    context: FvgDeltaContext;
    processedBars: number;
    asOf: number;
}
export type FvgDeltaChange = {
    kind: 'create';
    zone: FvgZone;
} | {
    kind: 'append';
    zoneId: string;
    from: number;
    transition: FvgTransition;
};
export interface FvgDeltaSnapshot extends FvgDeltaHeader {
    kind: 'snapshot';
    zones: FvgZone[];
}
export interface FvgDeltaUpdate extends FvgDeltaHeader {
    kind: 'delta';
    changes: FvgDeltaChange[];
}
export interface FvgDeltaSession {
    synchronize(): FvgDeltaSnapshot;
    read(): FvgDeltaUpdate;
    close(): void;
}
/** Внутренний журнал: callback копирует только текущее добавление. */
export function createFvgDeltaJournal(context: FvgDeltaContext, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => FvgZone[], maxChanges: number) {
    const journal = createDeltaJournal<FvgDeltaContext, {
        zones: FvgZone[];
    }, FvgDeltaChange>(context, metadata, () => ({ zones: snapshot() }), maxChanges);
    return { session: journal.session, invalidate: journal.invalidate, record(change: FvgChange): void {
            journal.record(() => {
                const z = change.source;
                return change.state === 'active' ? { kind: 'create', zone: structuredClone(z) } :
                    { kind: 'append', zoneId: z.id, from: z.transitions.length - 1, transition: { ...z.transitions[z.transitions.length - 1] } };
            });
        } };
}
const contextKey = (c: FvgDeltaContext): string => {
    if (!c || typeof c.symbol !== 'string' || !c.symbol || typeof c.timeframe !== 'string' || !c.timeframe || typeof c.version !== 'string' || !c.version || !Number.isFinite(c.tickSize) || c.tickSize <= 0 || !Number.isFinite(c.minTicks) || c.minTicks < 0)
        throw new Error('Invalid delta context');
    return JSON.stringify({ symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, minTicks: c.minTicks, displacement: c.displacement === null ? null : displacementParameters(c.displacement) });
};
/** Один consumer на сессию. Обычный apply обходит только текущие изменения. */
export class FvgDeltaConsumer {
    private zones: FvgZone[] = [];
    private index = new Map<string, FvgZone>();
    private continuity = new DeltaContinuity(contextKey);
    constructor(sync: FvgDeltaSnapshot) { this.synchronize(sync); }
    synchronize(sync: FvgDeltaSnapshot): void {
        const nextHeader = this.continuity.prepareSync(sync);
        const zones = structuredClone(sync.zones), index = new Map<string, FvgZone>();
        for (const z of zones) {
            if (!z.id || index.has(z.id) || !Array.isArray(z.transitions) || !z.transitions.length)
                throw new Error('Invalid snapshot zones');
            index.set(z.id, z);
        }
        this.zones = zones;
        this.index = index;
        this.continuity.commitSync(nextHeader);
    }
    get metadata(): FvgDeltaHeader { return this.continuity.metadata; }
    apply(update: FvgDeltaUpdate): void { try {
        this.accept(update);
    }
    catch (error) {
        this.continuity.fail();
        throw error;
    } }
    private accept(update: FvgDeltaUpdate): void {
        const nextHeader = this.continuity.prepareDelta(update);
        const changes = structuredClone(update.changes), lengths = new Map<string, number>();
        for (const c of changes) {
            if (c.kind === 'create') {
                if (!c.zone.id || this.index.has(c.zone.id) || lengths.has(c.zone.id) || c.zone.transitions.length !== 1)
                    throw new Error('Invalid delta creation');
                lengths.set(c.zone.id, 1);
            }
            else if (c.kind === 'append') {
                const length = lengths.get(c.zoneId) ?? this.index.get(c.zoneId)?.transitions.length;
                if (length === undefined || c.from !== length || !c.transition)
                    throw new Error('Invalid delta offset');
                lengths.set(c.zoneId, length + 1);
            }
            else
                throw new Error('Unknown delta operation');
        }
        for (const c of changes) {
            if (c.kind === 'create') {
                this.zones.push(c.zone);
                this.index.set(c.zone.id, c.zone);
            }
            else
                this.index.get(c.zoneId)!.transitions.push(c.transition);
        }
        this.continuity.commitDelta(nextHeader);
    }
    snapshot(): FvgZone[] { return structuredClone(this.zones); }
}
