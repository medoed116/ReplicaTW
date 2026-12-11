/** Отдельный opt-in producer. Delta API v1 и транспорт Worker не изменяются. */
export interface SyncBudgets {
    chunkNodes: number; chunkEdges: number; chunkUtf8: number; chunkBytes: number;
    totalNodes: number; totalEdges: number; totalUtf8: number; totalBytes: number;
    chunks: number; elapsedMs: number; maxValueUtf8: number; depth: number;
}
export const pilotSyncBudgets: Readonly<SyncBudgets> = Object.freeze({
    chunkNodes: 256, chunkEdges: 1024, chunkUtf8: 128 * 1024, chunkBytes: 256 * 1024,
    totalNodes: 50000, totalEdges: 500000, totalUtf8: 32 * 1024 * 1024, totalBytes: 64 * 1024 * 1024,
    chunks: 8192, elapsedMs: 30000, maxValueUtf8: 16384, depth: 64,
});
export type SyncOptions = Partial<SyncBudgets>;
export interface SyncCheckpoint<C = unknown> {
    schema: 'pricesketch-bounded-sync'; version: 1; adapter: 'fvg' | 'liquidity' | 'ifvg' | 'bpr' | 'displacement' | 'pivots' | 'structure' | 'dealing-range' | 'order-block';
    context: C; engineId: string; sessionId: string; generation: number; sequence: 0;
    processedBars: number; asOf: number;
}
export type SyncAtom = null | boolean | number | string | ['ref', number] | ['undefined'] | ['number', '-0' | 'NaN' | '+Infinity' | '-Infinity'];
export type SyncRecord = { kind: 'node'; id: number; type: 'array' | 'object' | 'null-object'; length?: number }
    | { kind: 'edge'; id: number; key: string; value: SyncAtom } | { kind: 'root'; value: SyncAtom };
export interface SyncTotals { nodes: number; edges: number; utf8: number; estimatedBytes: number; records: number; chunks: number }
export interface SyncChunk {
    schema: 'pricesketch-bounded-sync-chunk'; version: 1; sessionId: string; generation: number;
    sequence: number; offset: number; records: SyncRecord[]; final: boolean;
    totals: SyncTotals; integrity: string; cost: { nodes: number; edges: number; utf8: number; estimatedBytes: number };
}
/** Представления не создают полные массивы/entries для Delta-проекции. */
export class SyncObjectView { constructor(readonly fields: () => Iterable<[string, unknown]>) {} }
export class SyncArrayView { constructor(readonly length: number, readonly items: () => Iterable<unknown>) {} }
export function syncOptions(options: SyncOptions = {}): SyncBudgets {
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new RangeError('Invalid sync budgets');
    const result = { ...pilotSyncBudgets };
    for (const key of Object.keys(options)) {
        const k = key as keyof SyncBudgets, v = options[k];
        if (!Object.hasOwn(result, k) || !Number.isSafeInteger(v) || v! < 1 || v! > pilotSyncBudgets[k]) throw new RangeError(`Invalid sync budget: ${k}`);
        result[k] = v!;
    }
    return result;
}
const utf8 = new TextEncoder();
function stringBytes(value: string, max: number): number {
    // UTF-16 length — нижняя граница UTF-8 bytes; отказ до большого временного буфера.
    if (value.length > max) throw new RangeError('SYNC_BUDGET: individual value');
    const size = utf8.encode(value).length;
    if (size > max) throw new RangeError('SYNC_BUDGET: individual value');
    return size;
}
/** Малый detached context, не история. Hard caps действуют до копирования поля. */
function contextCopy<C>(source: C, maxValue: number): C {
    const seen = new Map<object, any>(); let edges = 0, bytes = 0;
    const copy = (v: any, depth: number): any => {
        if (depth > 16) throw new RangeError('SYNC_BUDGET: context depth');
        if (typeof v === 'string') { bytes += stringBytes(v, maxValue); if (bytes > 32768) throw new RangeError('SYNC_BUDGET: context bytes'); return v; }
        if (!v || typeof v !== 'object') { if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') throw new TypeError('Unsupported context'); return v; }
        if (seen.has(v)) return seen.get(v);
        if (seen.size >= 128 || Array.isArray(v) && v.length > 1024) throw new RangeError('SYNC_BUDGET: context nodes');
        if (!Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) throw new TypeError('Unsupported context object');
        const out: any = Array.isArray(v) ? new Array(v.length) : Object.create(Object.getPrototypeOf(v)); seen.set(v, out);
        for (const k in v) if (Object.hasOwn(v, k)) {
            if (++edges > 1024) throw new RangeError('SYNC_BUDGET: context edges');
            bytes += stringBytes(k, maxValue); if (bytes > 32768) throw new RangeError('SYNC_BUDGET: context bytes');
            const d = Object.getOwnPropertyDescriptor(v, k)!; if (!('value' in d)) throw new TypeError('Context accessor');
            Object.defineProperty(out, k, { value: copy(d.value, depth + 1), enumerable: true, writable: true, configurable: true });
        }
        return Object.freeze(out);
    };
    return copy(source, 0);
}
/** Потоковый non-cryptographic integrity hash; записи сериализуются по одной. */
export class SyncIntegrity {
    private a = 2166136261; private b = 5381;
    constructor(checkpoint?: Readonly<SyncCheckpoint>) {
        if (!checkpoint) return;
        // Малый detached checkpoint, canonical keys; не монолитный JSON графа.
        const seen = new Map<object, number>();
        const seed = (v: any): void => {
            if (v && typeof v === 'object') {
                if (seen.has(v)) { this.add({ kind: 'root', value: ['ref', seen.get(v)!] }); return; }
                seen.set(v, seen.size);
                this.add({ kind: 'root', value: Array.isArray(v) ? `array:${v.length}` : 'object' });
                for (const key of Object.keys(v).sort()) { this.add({ kind: 'root', value: 'key' }); this.add({ kind: 'root', value: key }); this.add({ kind: 'root', value: 'value' }); seed(v[key]); }
                this.add({ kind: 'root', value: 'end-container' });
            } else { this.add({ kind: 'root', value: 'scalar' }); this.add({ kind: 'root', value: v === undefined ? ['undefined'] : typeof v === 'number' && Object.is(v, -0) ? ['number', '-0'] : typeof v === 'number' && !Number.isFinite(v) ? ['number', Number.isNaN(v) ? 'NaN' : v > 0 ? '+Infinity' : '-Infinity'] : v }); }
        };
        seed(checkpoint);
    }
    add(record: SyncRecord): void {
        for (const byte of utf8.encode(JSON.stringify(record))) { this.a = Math.imul(this.a ^ byte, 16777619) >>> 0; this.b = (Math.imul(this.b, 33) ^ byte) >>> 0; }
    }
    get value(): string { return `fnv1a32-djb2:${this.a.toString(16).padStart(8, '0')}${this.b.toString(16).padStart(8, '0')}`; }
}
export class BoundedSyncProducer<C = unknown> {
    readonly checkpoint: Readonly<SyncCheckpoint<C>>;
    readonly budgets: Readonly<SyncBudgets>;
    private factory?: () => unknown;
    private release?: () => void;
    private iterator?: Generator<SyncRecord>;
    private seen?: WeakMap<object, number> = new WeakMap();
    private assigned = 0;
    private arraySlots = 0;
    private pending?: SyncRecord;
    private waiting?: number;
    private deadline: number;
    private timer?: ReturnType<typeof setTimeout>;
    private hash = new SyncIntegrity();
    private totals: SyncTotals = { nodes: 0, edges: 0, utf8: 0, estimatedBytes: 0, records: 0, chunks: 0 };
    private state: 'open' | 'done' | 'cancelled' | 'invalidated' | 'refused' = 'open';
    constructor(checkpoint: SyncCheckpoint<C>, factory: () => unknown, options: SyncOptions = {}, release?: () => void) {
        this.budgets = Object.freeze(syncOptions(options));
        if (checkpoint.schema !== 'pricesketch-bounded-sync' || checkpoint.version !== 1 || !['fvg', 'liquidity', 'ifvg', 'bpr', 'displacement', 'pivots', 'structure', 'dealing-range', 'order-block'].includes(checkpoint.adapter) || typeof checkpoint.engineId !== 'string' || !checkpoint.engineId || typeof checkpoint.sessionId !== 'string' || !checkpoint.sessionId || !Number.isSafeInteger(checkpoint.generation) || checkpoint.generation < 1 || checkpoint.sequence !== 0 || !Number.isSafeInteger(checkpoint.processedBars) || checkpoint.processedBars < 0 || !Number.isFinite(checkpoint.asOf)) throw new RangeError('Invalid checkpoint');
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(checkpoint.engineId) || !/^[A-Za-z0-9_-]{1,64}$/.test(checkpoint.sessionId)) throw new RangeError('Invalid bounded checkpoint identity');
        stringBytes(checkpoint.engineId, this.budgets.maxValueUtf8); stringBytes(checkpoint.sessionId, this.budgets.maxValueUtf8);
        this.checkpoint = Object.freeze({ ...checkpoint, context: contextCopy(checkpoint.context, this.budgets.maxValueUtf8) });
        this.hash = new SyncIntegrity(this.checkpoint);
        this.factory = factory; this.release = release;
        this.deadline = performance.now() + this.budgets.elapsedMs;
        this.timer = setTimeout(() => this.finish('refused'), this.budgets.elapsedMs);
    }
    get status() { return this.state; }
    get diagnostics() { return { sourceAttached: !!this.factory, iteratorAttached: !!this.iterator, traversalNodes: this.seen ? this.assigned : 0, outstanding: this.waiting !== undefined }; }
    private clock(): void { if (performance.now() >= this.deadline) throw new RangeError('SYNC_BUDGET: elapsed time'); }
    private finish(state: typeof this.state): void {
        this.state = state;
        try { this.iterator?.return(undefined); } finally {
            this.iterator = undefined; this.factory = undefined; this.seen = undefined; this.pending = undefined; this.waiting = undefined;
            clearTimeout(this.timer); this.timer = undefined;
            const release = this.release; this.release = undefined; release?.();
        }
    }
    cancel(): void { if (this.state === 'open') this.finish('cancelled'); }
    close(): void { this.cancel(); }
    invalidate(): void { if (this.state === 'open') this.finish('invalidated'); }
    private *walk(value: unknown, depth = 0): Generator<SyncRecord, SyncAtom> {
        this.clock();
        if (depth > this.budgets.depth) throw new RangeError('SYNC_BUDGET: traversal depth');
        if (value === undefined) return ['undefined'];
        if (typeof value === 'number') {
            if (Object.is(value, -0)) return ['number', '-0'];
            if (!Number.isFinite(value)) return ['number', Number.isNaN(value) ? 'NaN' : value > 0 ? '+Infinity' : '-Infinity'];
            return value;
        }
        if (typeof value === 'string') { stringBytes(value, this.budgets.maxValueUtf8); return value; }
        if (value === null || typeof value === 'boolean') return value;
        if (typeof value !== 'object') throw new TypeError('Unsupported sync value');
        const previous = this.seen!.get(value); if (previous !== undefined) return ['ref', previous];
        if (this.assigned >= this.budgets.totalNodes) throw new RangeError('SYNC_BUDGET: traversal nodes');
        const id = this.assigned++; this.seen!.set(value, id);
        const array = Array.isArray(value) || value instanceof SyncArrayView;
        if (array) {
            const length = (value as any).length;
            if (!Number.isSafeInteger(length) || length < 0 || length > this.budgets.totalEdges || length > this.budgets.totalEdges - this.arraySlots) throw new RangeError('SYNC_BUDGET: array allocation');
            this.arraySlots += length;
        }
        if (!array && !(value instanceof SyncObjectView) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new TypeError('Unsupported sync object');
        yield array ? { kind: 'node', id, type: 'array', length: (value as any).length } : { kind: 'node', id, type: Object.getPrototypeOf(value) === null ? 'null-object' : 'object' };
        if (value instanceof SyncArrayView) {
            let i = 0;
            for (const item of value.items()) { if (i >= value.length) throw new Error('View length mismatch'); yield { kind: 'edge', id, key: String(i++), value: yield* this.walk(item, depth + 1) }; }
            if (i !== value.length) throw new Error('View length mismatch');
        } else if (Array.isArray(value)) {
            for (let i = 0; i < value.length; i++) {
                this.clock();
                if (Object.hasOwn(value, i)) { const d = Object.getOwnPropertyDescriptor(value, String(i))!; if (!('value' in d)) throw new TypeError('Sync array accessor'); yield { kind: 'edge', id, key: String(i), value: yield* this.walk(d.value, depth + 1) }; }
            }
        } else {
            const fields = value instanceof SyncObjectView ? value.fields() : (function* () { for (const key in value) if (Object.hasOwn(value, key)) { const d = Object.getOwnPropertyDescriptor(value, key)!; if (!('value' in d)) throw new TypeError('Sync accessor'); yield [key, d.value] as [string, unknown]; } })();
            for (const [key, item] of fields) { stringBytes(key, this.budgets.maxValueUtf8); yield { kind: 'edge', id, key, value: yield* this.walk(item, depth + 1) }; }
        }
        return ['ref', id];
    }
    private *stream(): Generator<SyncRecord> {
        const value = this.factory!();
        yield { kind: 'root', value: yield* this.walk(value) };
    }
    pull(): SyncChunk {
        if (this.state !== 'open') throw new Error(this.state === 'refused' ? 'SYNC_BUDGET: producer refused/expired' : `Sync producer ${this.state}`);
        if (this.waiting !== undefined) throw new Error('Sync backpressure: acknowledge outstanding chunk');
        try {
            this.clock();
            if (this.totals.chunks >= this.budgets.chunks) throw new RangeError('SYNC_BUDGET: chunks');
            this.iterator ??= this.stream();
            const records: SyncRecord[] = [], cost = { nodes: 0, edges: 0, utf8: 0, estimatedBytes: 1024 };
            if (this.totals.estimatedBytes + cost.estimatedBytes > this.budgets.totalBytes) throw new RangeError('SYNC_BUDGET: total bytes');
            const offset = this.totals.records, sequence = this.totals.chunks;
            let final = false;
            while (true) {
                this.clock();
                const next = this.pending ? { done: false, value: this.pending } : this.iterator.next();
                if (next.done) { final = true; break; }
                const record = next.value!;
                // Только одна ограниченная запись, никогда весь граф или весь chunk.
                const bytes = utf8.encode(JSON.stringify(record)).length;
                let chars = 0;
                if (record.kind === 'edge') {
                    chars += stringBytes(record.key, this.budgets.maxValueUtf8);
                    if (typeof record.value === 'string') chars += stringBytes(record.value, this.budgets.maxValueUtf8);
                } else if (record.kind === 'root' && typeof record.value === 'string') chars += stringBytes(record.value, this.budgets.maxValueUtf8);
                const n = record.kind === 'node' ? 1 : 0, e = record.kind === 'edge' ? 1 : 0, estimated = bytes * 2 + 64;
                if (n > this.budgets.chunkNodes || e > this.budgets.chunkEdges || chars > this.budgets.chunkUtf8 || estimated + 1024 > this.budgets.chunkBytes) throw new RangeError('SYNC_BUDGET: indivisible record');
                if (cost.nodes + n > this.budgets.chunkNodes || cost.edges + e > this.budgets.chunkEdges || cost.utf8 + chars > this.budgets.chunkUtf8 || cost.estimatedBytes + estimated > this.budgets.chunkBytes) { this.pending = record; break; }
                this.pending = undefined;
                if (this.totals.nodes + n > this.budgets.totalNodes || this.totals.edges + e > this.budgets.totalEdges || this.totals.utf8 + chars > this.budgets.totalUtf8 || this.totals.estimatedBytes + cost.estimatedBytes + estimated > this.budgets.totalBytes) throw new RangeError('SYNC_BUDGET: total');
                cost.nodes += n; cost.edges += e; cost.utf8 += chars; cost.estimatedBytes += estimated;
                this.totals.nodes += n; this.totals.edges += e; this.totals.utf8 += chars; this.totals.records++;
                this.hash.add(record); records.push(record);
            }
            this.totals.estimatedBytes += cost.estimatedBytes; this.totals.chunks++;
            this.waiting = sequence; this.lastFinal = final;
            return { schema: 'pricesketch-bounded-sync-chunk', version: 1, sessionId: this.checkpoint.sessionId, generation: this.checkpoint.generation, sequence, offset, records, final, totals: { ...this.totals }, integrity: this.hash.value, cost };
        } catch (e) { this.finish('refused'); throw e; }
    }
    acknowledge(sequence: number): void {
        if (this.state !== 'open' || !Number.isSafeInteger(sequence) || sequence !== this.waiting) throw new Error('Invalid sync acknowledgement');
        try { this.clock(); } catch (e) { this.finish('refused'); throw e; }
        this.waiting = undefined;
        // Генератор уже завершился; root — последняя запись, но final может быть пустым.
        if (this.lastFinal) this.finish('done');
    }
    private lastFinal = false;
}
/** Engine хранит только текущий producer; закрытый handle не удерживает engine callbacks. */
export class BoundedSyncLifetime {
    private active?: BoundedSyncProducer<any>;
    private generation = 0;
    readonly engineId = crypto.randomUUID();
    invalidate(): void { this.active?.invalidate(); this.active = undefined; }
    open<C>(adapter: SyncCheckpoint['adapter'], context: C, metadata: { processedBars: number; asOf: number }, factory: (checkpoint: Readonly<SyncCheckpoint<C>>) => unknown, options?: SyncOptions): BoundedSyncProducer<C> {
        let producer!: BoundedSyncProducer<C>;
        producer = new BoundedSyncProducer({ schema: 'pricesketch-bounded-sync', version: 1, adapter, context, engineId: this.engineId, sessionId: crypto.randomUUID(), generation: this.generation + 1, sequence: 0, ...metadata }, () => factory(producer.checkpoint), options, () => { if (this.active === producer) this.active = undefined; });
        this.invalidate(); this.generation++; this.active = producer; return producer;
    }
}
