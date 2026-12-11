// Внутренняя capability привязки frozen bootstrap, legacy session API не меняется.
const bootstrapBindings = new WeakMap<object, (header: DeltaHeader<any>) => void>();
export function bindDeltaBootstrap(session: object, header: DeltaHeader<any>): void {
    const bind = bootstrapBindings.get(session);
    if (!bind) throw new Error('Delta bootstrap unsupported');
    bind(header);
}
export function beforeDeltaBootstrap(session: object, prepare: () => void): void {
    const bind = bootstrapBindings.get(session);
    if (!bind) throw new Error('Delta bootstrap unsupported');
    bootstrapBindings.set(session, h => { prepare(); bind(h); });
}
function equalBootstrapContext(a: any, b: any): boolean {
    if (Object.is(a,b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    const ak=Object.keys(a).sort(), bk=Object.keys(b).sort();
    return ak.length===bk.length && ak.every((k,i)=>k===bk[i] && equalBootstrapContext(a[k],b[k]));
}
export interface DeltaHeader<C> {
    apiVersion: 1;
    sessionId: string;
    generation: number;
    sequence: number;
    context: C;
    processedBars: number;
    asOf: number;
}
export type DeltaSnapshot<C, S> = DeltaHeader<C> & {
    kind: 'snapshot';
} & S;
export interface DeltaUpdate<C, D> extends DeltaHeader<C> {
    kind: 'delta';
    changes: D[];
}
export interface DeltaSession<C, S, D> {
    synchronize(): DeltaSnapshot<C, S>;
    read(): DeltaUpdate<C, D>;
    close(): void;
}
/** Общая pull-сессия; payload строится лениво, только пока журнал читаем. */
export function createDeltaJournal<C, S extends object, D>(context: C, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => S, maxChanges: number) {
    if (!Number.isSafeInteger(maxChanges) || maxChanges < 1)
        throw new RangeError('Invalid delta capacity');
    let sessionId: string = crypto.randomUUID();
    const fixed = structuredClone(context);
    let active = true, ready = false, overflow = false, generation = 0, sequence = 0, changes: D[] = [], weight = 0;
    const check = () => { if (!active)
        throw new Error('Delta session invalidated; open a new session'); };
    const header = (): DeltaHeader<C> => ({ apiVersion: 1, sessionId, generation, sequence, context: structuredClone(fixed), ...metadata() });
    const session: DeltaSession<C, S, D> = {
        synchronize() { check(); const payload = snapshot(); generation++; sequence = 0; changes = []; weight = 0; overflow = false; ready = true; return { ...header(), ...payload, kind: 'snapshot' }; },
        read() { check(); if (!ready || overflow)
            throw new Error('Delta resync required'); sequence++; const result: DeltaUpdate<C, D> = { ...header(), kind: 'delta', changes }; changes = []; weight = 0; return result; },
        close() { active = false; changes = []; weight = 0; }
    };
    bootstrapBindings.set(session, h => {
        check();
        const m=metadata();
        if (ready || !h || h.apiVersion!==1 || typeof h.sessionId!=='string' || !h.sessionId || !Number.isSafeInteger(h.generation) || h.generation<1 || h.sequence!==0 || h.processedBars!==m.processedBars || h.asOf!==m.asOf || !equalBootstrapContext(h.context,fixed)) throw new Error('Invalid delta bootstrap');
        sessionId=h.sessionId; generation=h.generation; sequence=0; changes=[]; weight=0; overflow=false; ready=true;
    });
    return { session, invalidate: () => session.close(), record(make: () => D, cost = 1): void {
        if (!Number.isSafeInteger(cost) || cost < 1) throw new RangeError('Invalid delta weight'); if (!active || !ready || overflow)
            return; if (cost > maxChanges - weight) {
            changes = []; weight = 0;
            overflow = true;
            return;
        } changes.push(make()); weight += cost; } };
}
/** Preflight не меняет metadata; commit вызывается после успешной проверки payload. */
export class DeltaContinuity<C> {
    private current?: DeltaHeader<C>;
    private faulted = false;
    private retired = new Set<string>();
    constructor(private contextKey: (c: C) => string) { }
    private valid(h: DeltaHeader<C>): void {
        if (h.apiVersion !== 1 || typeof h.sessionId !== 'string' || !h.sessionId || !Number.isSafeInteger(h.generation) || h.generation < 1 || !Number.isSafeInteger(h.sequence) || h.sequence < 0 || !Number.isSafeInteger(h.processedBars) || h.processedBars < 0 || !Number.isFinite(h.asOf))
            throw new Error('Invalid delta header');
        this.contextKey(h.context);
    }
    private copy(h: DeltaHeader<C>): DeltaHeader<C> { return structuredClone({ apiVersion: h.apiVersion, sessionId: h.sessionId, generation: h.generation, sequence: h.sequence, context: h.context, processedBars: h.processedBars, asOf: h.asOf }); }
    prepareSync(sync: DeltaHeader<C> & {
        kind: 'snapshot';
    }): DeltaHeader<C> {
        this.valid(sync);
        if (sync.kind !== 'snapshot' || sync.sequence !== 0)
            throw new Error('Initial snapshot required');
        if (this.retired.has(sync.sessionId))
            throw new Error('Retired session');
        const h = this.current;
        if (h && sync.sessionId === h.sessionId && this.contextKey(sync.context) !== this.contextKey(h.context))
            throw new Error('Session context cannot change');
        if (h && sync.sessionId === h.sessionId && (sync.generation <= h.generation || sync.processedBars < h.processedBars || sync.asOf < h.asOf))
            throw new Error('Stale synchronization');
        return this.copy(sync);
    }
    commitSync(h: DeltaHeader<C>): void { if (this.current && h.sessionId !== this.current.sessionId)
        this.retired.add(this.current.sessionId); this.current = h; this.faulted = false; }
    prepareDelta(update: DeltaHeader<C> & {
        kind: 'delta';
    }): DeltaHeader<C> {
        if (this.faulted)
            throw new Error('Consumer resync required');
        this.valid(update);
        const h = this.current;
        if (!h || update.kind !== 'delta' || update.sessionId !== h.sessionId || update.generation !== h.generation || update.sequence !== h.sequence + 1 || this.contextKey(update.context) !== this.contextKey(h.context) || update.processedBars < h.processedBars || update.asOf < h.asOf)
            throw new Error('Delta continuity lost; resync required');
        return this.copy(update);
    }
    commitDelta(h: DeltaHeader<C>): void { this.current = h; }
    fail(): void { this.faulted = true; }
    get metadata(): DeltaHeader<C> { if (!this.current)
        throw new Error('Initial snapshot required'); return this.copy(this.current); }
}
