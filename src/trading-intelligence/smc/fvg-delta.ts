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
    if (!Number.isSafeInteger(maxChanges) || maxChanges < 1)
        throw new RangeError('Invalid delta capacity');
    const sessionId = crypto.randomUUID(), fixed = structuredClone(context);
    let active = true, ready = false, overflow = false, generation = 0, sequence = 0, changes: FvgDeltaChange[] = [];
    const check = () => { if (!active)
        throw new Error('Delta session invalidated; open a new session'); };
    const header = (): FvgDeltaHeader => ({ apiVersion: 1, sessionId, generation, sequence, context: structuredClone(fixed), ...metadata() });
    const session: FvgDeltaSession = {
        synchronize() { check(); const zones = snapshot(); generation++; sequence = 0; changes = []; overflow = false; ready = true; return { ...header(), kind: 'snapshot', zones }; },
        read() { check(); if (!ready || overflow)
            throw new Error('Delta resync required'); sequence++; const result: FvgDeltaUpdate = { ...header(), kind: 'delta', changes }; changes = []; return result; },
        close() { active = false; changes = []; }
    };
    return { session, invalidate: () => session.close(), record(change: FvgChange): void {
            if (!active || !ready || overflow)
                return;
            if (changes.length >= maxChanges) {
                changes = [];
                overflow = true;
                return;
            }
            const z = change.source;
            changes.push(change.state === 'active' ? { kind: 'create', zone: structuredClone(z) } :
                { kind: 'append', zoneId: z.id, from: z.transitions.length - 1, transition: { ...z.transitions[z.transitions.length - 1] } });
        } };
}
const contextKey = (c: FvgDeltaContext): string => {
    if (!c || typeof c.symbol !== 'string' || !c.symbol || typeof c.timeframe !== 'string' || !c.timeframe || typeof c.version !== 'string' || !c.version || !Number.isFinite(c.tickSize) || c.tickSize <= 0 || !Number.isFinite(c.minTicks) || c.minTicks < 0)
        throw new Error('Invalid delta context');
    return JSON.stringify({ symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, minTicks: c.minTicks, displacement: c.displacement === null ? null : displacementParameters(c.displacement) });
};
const validHeader = (h: FvgDeltaHeader) => {
    if (h.apiVersion !== 1 || typeof h.sessionId !== 'string' || !h.sessionId || !Number.isSafeInteger(h.generation) || h.generation < 1 || !Number.isSafeInteger(h.sequence) || h.sequence < 0 || !Number.isSafeInteger(h.processedBars) || h.processedBars < 0 || !Number.isFinite(h.asOf))
        throw new Error('Invalid delta header');
    contextKey(h.context);
};
/** Один consumer на сессию. Обычный apply обходит только текущие изменения. */
export class FvgDeltaConsumer {
    private zones: FvgZone[] = [];
    private index = new Map<string, FvgZone>();
    private current!: FvgDeltaHeader;
    private faulted = false;
    private retiredSessions = new Set<string>();
    constructor(sync: FvgDeltaSnapshot) { this.synchronize(sync); }
    synchronize(sync: FvgDeltaSnapshot): void {
        validHeader(sync);
        if (sync.kind !== 'snapshot' || sync.sequence !== 0)
            throw new Error('Initial snapshot required');
        if (this.retiredSessions.has(sync.sessionId))
            throw new Error('Retired session');
        if (this.current && sync.sessionId === this.current.sessionId && contextKey(sync.context) !== contextKey(this.current.context))
            throw new Error('Session context cannot change');
        if (this.current && sync.sessionId === this.current.sessionId && (sync.generation <= this.current.generation || sync.processedBars < this.current.processedBars || sync.asOf < this.current.asOf))
            throw new Error('Stale synchronization');
        const nextHeader = this.copyHeader(sync);
        const zones = structuredClone(sync.zones), index = new Map<string, FvgZone>();
        for (const z of zones) {
            if (!z.id || index.has(z.id) || !Array.isArray(z.transitions) || !z.transitions.length)
                throw new Error('Invalid snapshot zones');
            index.set(z.id, z);
        }
        if (this.current && sync.sessionId !== this.current.sessionId)
            this.retiredSessions.add(this.current.sessionId);
        this.zones = zones;
        this.index = index;
        this.current = nextHeader;
        this.faulted = false;
    }
    private copyHeader(h: FvgDeltaHeader): FvgDeltaHeader {
        return structuredClone({ apiVersion: h.apiVersion, sessionId: h.sessionId, generation: h.generation, sequence: h.sequence, context: h.context, processedBars: h.processedBars, asOf: h.asOf });
    }
    get metadata(): FvgDeltaHeader { return this.copyHeader(this.current); }
    apply(update: FvgDeltaUpdate): void {
        if (this.faulted)
            throw new Error('Consumer resync required');
        try {
            this.accept(update);
        }
        catch (error) {
            this.faulted = true;
            throw error;
        }
    }
    private accept(update: FvgDeltaUpdate): void {
        validHeader(update);
        const h = this.current;
        if (update.kind !== 'delta' || update.sessionId !== h.sessionId || update.generation !== h.generation || update.sequence !== h.sequence + 1 || contextKey(update.context) !== contextKey(h.context) || update.processedBars < h.processedBars || update.asOf < h.asOf)
            throw new Error('Delta continuity lost; resync required');
        // Проверяем весь пакет до изменения результата, без копирования старых transitions.
        const nextHeader = this.copyHeader(update);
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
        this.current = nextHeader;
    }
    snapshot(): FvgZone[] { return structuredClone(this.zones); }
}
