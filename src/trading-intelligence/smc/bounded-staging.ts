import { validateBoundedBusiness } from './bounded-business';
import { syncOptions, SyncIntegrity } from './bounded-sync';
import type { SyncCheckpoint, SyncOptions, SyncBudgets, SyncRecord, SyncAtom, SyncTotals, SyncChunk } from './bounded-sync';
import type { BoundedAdapter, BoundedPayload } from './bounded-sync-contracts';
import { validateFvgBoundedSnapshot } from './fvg-delta';
import { validateLiquidityBoundedSnapshot } from './liquidity-delta';
import { shape, plain, integer, fail, copyContext, validateContext, canonicalEqual } from './bounded-staging-validation';
export type Frozen<T> = T extends object ? {
    readonly [K in keyof T]: Frozen<T[K]>;
} : T;
export interface StagingPublication<A extends BoundedAdapter> {
    checkpoint: Readonly<SyncCheckpoint>;
    payload: Frozen<BoundedPayload<A>>;
    validation: 'business-pilot' | 'business-validated' | 'structural-only';
    deltaContinuity: 'not-established' | 'requires-legacy-resync';
}
type Node = {
    value: any;
    type: 'array' | 'object' | 'null-object';
    length?: number;
    refs: number[];
    fields: number;
};
type Stage = {
    checkpoint: SyncCheckpoint;
    nodes: Node[];
    hash: SyncIntegrity;
    totals: SyncTotals;
    slots: number;
    rooted: boolean;
    root?: any;
    rootId?: number;
    deadline: number;
    timer?: ReturnType<typeof setTimeout>;
};
const checkpointKeys = ['schema', 'version', 'adapter', 'context', 'engineId', 'sessionId', 'generation', 'sequence', 'processedBars', 'asOf'];
const totalsKeys = ['nodes', 'edges', 'utf8', 'estimatedBytes', 'records', 'chunks'];
const costKeys = ['nodes', 'edges', 'utf8', 'estimatedBytes'];
const chunkKeys = ['schema', 'version', 'sessionId', 'generation', 'sequence', 'offset', 'records', 'final', 'totals', 'integrity', 'cost'];
const encoder = new TextEncoder();
/** Опциональный staging без transport. Commit передаёт immutable ownership, без clone всего графа. */
export class BoundedStagingConsumer<A extends BoundedAdapter> {
    readonly budgets: Readonly<SyncBudgets>;
    private stage?: Stage;
    private prepared:any;
    private validationMs = 0;
    get metrics() { return { validationMs: this.validationMs }; }
    private published?: Readonly<StagingPublication<A>>;
    private engineId?: string;
    private generation = 0;
    private sessions = new Set<string>();
    private status: 'uninitialized' | 'staging' | 'validated' | 'ready' | 'faulted' | 'cancelled' | 'disposed' = 'uninitialized';
    constructor(readonly adapter: A, options?: SyncOptions, private prepareLive = false) {
        if (!['fvg', 'ifvg', 'bpr', 'displacement', 'pivots', 'structure', 'liquidity', 'dealing-range', 'order-block'].includes(adapter))
            fail('adapter');
        this.budgets = Object.freeze(syncOptions(options));
    }
    get state() { return this.status; }
    get diagnostics() { return { stagingNodes: this.stage?.nodes.length ?? 0, stagingSlots: this.stage?.slots ?? 0, timerActive: !!this.stage?.timer, retiredSessionMetadata: this.sessions.size }; }
    private clear() { this.prepared=undefined; if (this.stage) {
        clearTimeout(this.stage.timer);
        this.stage.timer = undefined;
        this.stage.nodes.length = 0;
        this.stage.root = undefined;
        this.stage.rootId = undefined;
    } this.stage = undefined; }
    private fault(error: unknown): never { this.clear(); this.status = this.status === 'disposed' ? 'disposed' : 'faulted'; throw error; }
    private clock() { if (!this.stage || performance.now() >= this.stage.deadline)
        fail('elapsed time'); }
    private string(s: any): number { if (typeof s !== 'string' || s.length > this.budgets.maxValueUtf8)
        fail('scalar string'); const n = encoder.encode(s).length; if (n > this.budgets.maxValueUtf8)
        fail('scalar UTF8'); return n; }
    begin(input: unknown): void {
        if (this.status === 'disposed')
            fail('disposed');
        this.clear();
        this.validationMs = 0;
        try {
            shape(input, checkpointKeys);
            const c = input as SyncCheckpoint;
            if (c.schema !== 'pricesketch-bounded-sync' || c.version !== 1 || c.adapter !== this.adapter || typeof c.engineId !== 'string' || typeof c.sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(c.engineId) || !/^[A-Za-z0-9_-]{1,64}$/.test(c.sessionId))
                fail('checkpoint identity/schema');
            integer(c.generation, 1);
            integer(c.processedBars);
            if (c.sequence !== 0 || Object.is(c.sequence, -0) || !Number.isFinite(c.asOf))
                fail('checkpoint clock');
            if (this.engineId && c.engineId !== this.engineId || c.generation <= this.generation || this.sessions.has(c.sessionId) || this.sessions.size >= 128)
                fail('stale checkpoint/session lineage');
            this.string(c.engineId);
            this.string(c.sessionId);
            const context = copyContext(c.context, this.budgets.maxValueUtf8);
            validateContext(this.adapter, context);
            const checkpoint = { ...c, context };
            const stage: Stage = { checkpoint, nodes: [], hash: new SyncIntegrity(checkpoint), totals: { nodes: 0, edges: 0, utf8: 0, estimatedBytes: 0, records: 0, chunks: 0 }, slots: 0, rooted: false, deadline: performance.now() + this.budgets.elapsedMs };
            this.engineId = c.engineId;
            this.generation = c.generation;
            this.sessions.add(c.sessionId);
            this.stage = stage;
            this.status = 'staging';
            stage.timer = setTimeout(() => { if (this.stage === stage) {
                this.clear();
                this.status = 'faulted';
            } }, this.budgets.elapsedMs);
        }
        catch (e) {
            this.fault(e);
        }
    }
    private atom(v: any, declared: number): SyncAtom {
        if (typeof v === 'string') {
            this.string(v);
            return v;
        }
        if (v === null || typeof v === 'boolean')
            return v;
        if (typeof v === 'number') {
            if (!Number.isFinite(v) || Object.is(v, -0))
                fail('untagged special number');
            return v;
        }
        if (!Array.isArray(v) || Object.getPrototypeOf(v) !== Array.prototype || v.length < 1 || v.length > 2 || Reflect.ownKeys(v).length !== v.length + 1)
            fail('atom shape');
        for (let i = 0; i < v.length; i++) {
            const d = Object.getOwnPropertyDescriptor(v, String(i));
            if (!d || !('value' in d))
                fail('atom accessor/hole');
        }
        if (v[0] === 'undefined' && v.length === 1)
            return ['undefined'];
        if (v[0] === 'ref' && v.length === 2) {
            integer(v[1]);
            if (v[1] >= declared)
                fail('unknown/forward ref');
            return ['ref', v[1]];
        }
        if (v[0] === 'number' && v.length === 2 && ['-0', 'NaN', '+Infinity', '-Infinity'].includes(v[1]))
            return ['number', v[1]];
        return fail('atom tag');
    }
    private decode(v: SyncAtom, s: Stage): any {
        if (!Array.isArray(v))
            return v;
        if (v[0] === 'ref')
            return s.nodes[v[1]].value;
        if (v[0] === 'undefined')
            return undefined;
        return { '-0': -0, NaN: NaN, '+Infinity': Infinity, '-Infinity': -Infinity }[v[1]];
    }
    apply(input: unknown): void {
        if (this.status === 'disposed')
            fail('disposed');
        try {
            if (this.status !== 'staging' || !this.stage)
                fail('no active staging');
            this.clock();
            const s = this.stage;
            shape(input, chunkKeys);
            const c = input as SyncChunk;
            if (c.schema !== 'pricesketch-bounded-sync-chunk' || c.version !== 1 || c.sessionId !== s.checkpoint.sessionId || c.generation !== s.checkpoint.generation || c.sequence !== s.totals.chunks || c.offset !== s.totals.records || typeof c.final !== 'boolean' || typeof c.integrity !== 'string' || c.integrity.length !== 29)
                fail('chunk identity/continuity');
            integer(c.sequence);
            integer(c.offset);
            shape(c.cost, costKeys);
            shape(c.totals, totalsKeys);
            for (const k of costKeys)
                integer(c.cost[k as keyof typeof c.cost]);
            for (const k of totalsKeys)
                integer(c.totals[k as keyof SyncTotals]);
            if (!Array.isArray(c.records) || Object.getPrototypeOf(c.records) !== Array.prototype || c.records.length > this.budgets.chunkNodes + this.budgets.chunkEdges + 1 || !c.records.length)
                fail('records length');
            let recordKeys = 0;
            for (const k in c.records)
                if (Object.hasOwn(c.records, k)) {
                    const n = Number(k);
                    if (++recordKeys > c.records.length || !Number.isSafeInteger(n) || n < 0 || String(n) !== k || n >= c.records.length)
                        fail('record table field');
                }
            if (Reflect.ownKeys(c.records).length !== c.records.length + 1)
                fail('record table shape');
            if (s.totals.chunks >= this.budgets.chunks)
                fail('chunks budget');
            const records: SyncRecord[] = [], cost = { nodes: 0, edges: 0, utf8: 0, estimatedBytes: 1024 };
            const planned = new Map<number, {
                type: Node['type'];
                length?: number;
            }>(), keys = new Map<number, Set<string>>();
            let slots = s.slots, declared = s.nodes.length, rooted = s.rooted;
            // Вся ограниченная порция проходит preflight до new Array и изменений staging graph.
            for (let i = 0; i < c.records.length; i++) {
                this.clock();
                const d = Object.getOwnPropertyDescriptor(c.records, String(i));
                if (!d || !('value' in d))
                    fail('record hole/accessor');
                const raw = d.value;
                plain(raw);
                const kd = Object.getOwnPropertyDescriptor(raw, 'kind');
                if (!kd || !('value' in kd))
                    fail('record kind accessor');
                const kind = kd.value;
                let r: SyncRecord;
                if (kind === 'node') {
                    const td = Object.getOwnPropertyDescriptor(raw, 'type');
                    if (!td || !('value' in td))
                        fail('record type accessor');
                    shape(raw, td.value === 'array' ? ['kind', 'id', 'type', 'length'] : ['kind', 'id', 'type']);
                    integer(raw.id);
                    if (rooted || raw.id !== declared || !['array', 'object', 'null-object'].includes(raw.type))
                        fail('node order/type');
                    if (++declared > this.budgets.totalNodes)
                        fail('nodes budget');
                    if (raw.type === 'array') {
                        integer(raw.length);
                        if (raw.length > this.budgets.totalEdges - slots)
                            fail('array allocation');
                        slots += raw.length;
                        r = { kind: 'node', id: raw.id, type: 'array', length: raw.length };
                    }
                    else
                        r = { kind: 'node', id: raw.id, type: raw.type };
                    planned.set(raw.id, { type: r.type, length: r.length });
                    cost.nodes++;
                }
                else if (kind === 'edge') {
                    shape(raw, ['kind', 'id', 'key', 'value']);
                    integer(raw.id);
                    if (rooted || raw.id >= declared)
                        fail('edge owner');
                    this.string(raw.key);
                    const node = planned.get(raw.id) ?? s.nodes[raw.id];
                    if (node.type === 'array') {
                        const n = Number(raw.key);
                        integer(n);
                        if (String(n) !== raw.key || n >= node.length!)
                            fail('array bounds');
                    }
                    const set = keys.get(raw.id) ?? new Set<string>();
                    if (set.has(raw.key) || s.nodes[raw.id] && Object.hasOwn(s.nodes[raw.id].value, raw.key))
                        fail('duplicate field');
                    set.add(raw.key);
                    keys.set(raw.id, set);
                    const value = this.atom(raw.value, declared);
                    r = { kind: 'edge', id: raw.id, key: raw.key, value };
                    cost.edges++;
                    cost.utf8 += this.string(raw.key) + (typeof value === 'string' ? this.string(value) : 0);
                }
                else if (kind === 'root') {
                    shape(raw, ['kind', 'value']);
                    if (rooted || !c.final || i !== c.records.length - 1)
                        fail('root order');
                    rooted = true;
                    const value = this.atom(raw.value, declared);
                    r = { kind: 'root', value };
                    if (typeof value === 'string')
                        cost.utf8 += this.string(value);
                }
                else
                    fail('record kind');
                cost.estimatedBytes += encoder.encode(JSON.stringify(r)).length * 2 + 64;
                if (cost.nodes > this.budgets.chunkNodes || cost.edges > this.budgets.chunkEdges || cost.utf8 > this.budgets.chunkUtf8 || cost.estimatedBytes > this.budgets.chunkBytes)
                    fail('chunk budget');
                records.push(r);
            }
            const totals: SyncTotals = { nodes: s.totals.nodes + cost.nodes, edges: s.totals.edges + cost.edges, utf8: s.totals.utf8 + cost.utf8, estimatedBytes: s.totals.estimatedBytes + cost.estimatedBytes, records: s.totals.records + records.length, chunks: s.totals.chunks + 1 };
            if (totals.nodes > this.budgets.totalNodes || totals.edges > this.budgets.totalEdges || totals.utf8 > this.budgets.totalUtf8 || totals.estimatedBytes > this.budgets.totalBytes || !canonicalEqual(cost, c.cost) || !canonicalEqual(totals, c.totals))
                fail('cost/totals budget or mismatch');
            for (const r of records)
                s.hash.add(r);
            if (s.hash.value !== c.integrity)
                fail('integrity');
            if (c.final && !rooted)
                fail('premature final');
            for (const r of records) {
                if (r.kind === 'node')
                    s.nodes.push({ value: r.type === 'array' ? new Array(r.length!) : r.type === 'null-object' ? Object.create(null) : {}, type: r.type, length: r.length, refs: [], fields: 0 });
                else if (r.kind === 'edge') {
                    const n = s.nodes[r.id];
                    Object.defineProperty(n.value, r.key, { value: this.decode(r.value, s), enumerable: true, writable: true, configurable: true });
                    n.fields++;
                    if (Array.isArray(r.value) && r.value[0] === 'ref')
                        n.refs.push(r.value[1]);
                }
                else {
                    s.root = this.decode(r.value, s);
                    s.rooted = true;
                    if (Array.isArray(r.value) && r.value[0] === 'ref')
                        s.rootId = r.value[1];
                }
            }
            s.slots = slots;
            s.totals = totals;
            if (c.final) {
                const started = performance.now();
                try {
                    this.finalValidation();
                }
                finally {
                    this.validationMs = performance.now() - started;
                }
                this.clock();
                this.status = 'validated';
            }
        }
        catch (e) {
            this.fault(e);
        }
    }
    private finalValidation(): void {
        const s = this.stage!;
        const visited = new Set<number>();
        const stack: {
            id: number;
            depth: number;
            next: number;
            entered: boolean;
        }[] = s.rootId === undefined ? [] : [{ id: s.rootId, depth: 0, next: 0, entered: false }];
        while (stack.length) {
            this.clock();
            const f = stack[stack.length - 1], n = s.nodes[f.id];
            if (!f.entered) {
                if (f.depth > this.budgets.depth)
                    fail('depth');
                if (visited.has(f.id)) {
                    stack.pop();
                    continue;
                }
                visited.add(f.id);
                if (n.fields && f.depth + 1 > this.budgets.depth)
                    fail('scalar depth');
                f.entered = true;
            }
            if (f.next < n.refs.length)
                stack.push({ id: n.refs[f.next++], depth: f.depth + 1, next: 0, entered: false });
            else
                stack.pop();
        }
        if (visited.size !== s.nodes.length)
            fail('unreachable node');
        const r = s.root, c = s.checkpoint;
        plain(r);
        const fields = ['apiVersion', 'sessionId', 'generation', 'sequence', 'context', 'processedBars', 'asOf', 'kind'];
        const extras = this.adapter === 'fvg' ? ['zones'] : this.adapter === 'liquidity' ? ['pivots', 'zones', 'events'] : this.adapter === 'structure' ? ['pivots', 'levels', 'events', 'states'] : this.adapter === 'dealing-range' ? ['confirmedPivots', 'ranges', 'events', 'observations', 'exclusions'] : this.adapter === 'order-block' ? ['projection', 'result'] : ['result'];
        shape(r, [...fields, ...extras]);
        if (r.apiVersion !== 1 || r.kind !== 'snapshot' || r.sessionId !== c.sessionId || r.generation !== c.generation || !Object.is(r.sequence, 0) || !Object.is(r.processedBars, c.processedBars) || !Object.is(r.asOf, c.asOf) || !canonicalEqual(r.context, c.context))
            fail('payload header/context');
        if (this.adapter === 'order-block' && r.projection !== 'order-block-graph-v1')
            fail('OB projection');
        for (const key of extras)
            if (!['projection', 'result'].includes(key) && !Array.isArray(r[key]))
                fail('collection shape');
        if (extras.includes('result') && (this.adapter === 'pivots' ? !Array.isArray(r.result) : !r.result || typeof r.result !== 'object' || Array.isArray(r.result)))
            fail('result shape');
        if (this.adapter === 'fvg')
            this.prepared=validateFvgBoundedSnapshot(r as any, () => this.clock(),this.prepareLive);
        if (this.adapter === 'liquidity')
            this.prepared=validateLiquidityBoundedSnapshot(r as any, () => this.clock(),this.prepareLive);
        if (this.adapter !== 'fvg' && this.adapter !== 'liquidity')
            this.prepared=validateBoundedBusiness(this.adapter, r, () => this.clock(),this.prepareLive);
        if(!this.prepareLive)this.prepared=undefined;
    }
    /** Исключительная передача владения: staging-граф не публикуется, получатель принимает его атомарно. */
    handoff<T>(accept: (payload: BoundedPayload<A>, prepared?: any) => T): T {
        try {
            if (this.status !== 'validated' || !this.stage) fail('not validated');
            this.clock();
            const result=accept(this.stage.root,this.prepared);
            this.clock();
            this.clear();
            this.status='uninitialized';
            return result;
        } catch(e) { return this.fault(e); }
    }
    commit(): Readonly<StagingPublication<A>> {
        try {
            if (this.status !== 'validated' || !this.stage)
                fail('not validated');
            this.clock();
            const s = this.stage;
            for (const n of s.nodes) {
                this.clock();
                Object.freeze(n.value);
            }
            const checkpoint = Object.freeze(s.checkpoint); // Context принадлежит consumer; замораживается отдельно, это малая копия.
            const freeze = (v: any) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) {
                for (const k of Object.keys(v))
                    freeze(v[k]);
                Object.freeze(v);
            } };
            freeze(checkpoint.context);
            const publication = Object.freeze({ checkpoint, payload: s.root, validation: this.adapter === 'fvg' || this.adapter === 'liquidity' ? 'business-pilot' as const : 'business-validated' as const, deltaContinuity: this.adapter === 'order-block' ? 'requires-legacy-resync' as const : 'not-established' as const });
            this.clock();
            this.published = publication;
            this.clear();
            this.status = 'ready';
            return publication;
        }
        catch (e) {
            this.fault(e);
        }
    }
    current(): Readonly<StagingPublication<A>> { if (this.status !== 'ready' || !this.published)
        fail('not ready'); return this.published; }
    lastKnown(): Readonly<StagingPublication<A>> | undefined { return this.published; }
    cancel(): void { if (this.status === 'disposed')
        return; this.clear(); this.status = 'cancelled'; }
    dispose(): void { this.clear(); this.published = undefined; this.sessions.clear(); this.engineId = undefined; this.status = 'disposed'; }
}
