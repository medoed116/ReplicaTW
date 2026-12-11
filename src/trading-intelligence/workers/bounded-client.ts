import { preflightInputLimits } from './input-preflight';
import { adapters, adapterLimits, contextFor, sameContext, checkPayload } from './adapters';
import type { Adapter } from './adapters';
import type { WorkerPort } from './client';
import type { WorkerCommand, WorkerResult } from './protocol';
import type { BoundedWorkerCommand, BoundedWorkerRequest, BoundedWorkerResponse } from './bounded-protocol';
import type { SyncCheckpoint } from '../smc/bounded-sync';
import { BoundedStagingConsumer } from '../smc/bounded-staging';
import { validateInput } from '../smc/contracts';
/** Opt-in bounded transport. Один публичный запрос и один chunk in-flight; очереди нет. */
export class BoundedSmcWorkerClient<A extends Adapter> {
    private id = crypto.randomUUID();
    private epoch = 0;
    private seq = 0;
    private operation = 0;
    private consumer: any;
    private accepted?: {processedBars:number;asOf:number};
    private checkpoint?: Readonly<SyncCheckpoint>;
    private staging?: BoundedStagingConsumer<A>;
    private pending?: {
        id: number;
        expected: string;
        resolve: (v: any) => void;
        reject: (e: Error) => void;
        timer: ReturnType<typeof setTimeout>;
    };
    private status: 'uninitialized' | 'ready' | 'in-flight' | 'faulted' | 'disposed' = 'uninitialized';
    private cancelling = false;
    private staleThrough = 0;
    lastApplyMs = 0;
    lastSync = { chunks: 0, estimatedBytes: 0, utf8: 0, nodes: 0, validationMs: 0 };
    get state() { return this.status; }
    get diagnostics() { return { pending: !!this.pending, staging: !!this.staging, timer: !!this.pending?.timer, consumer: !!this.consumer, sessionMetadata: this.checkpoint ? 1 : 0 }; }
    constructor(private port: WorkerPort, private timeoutMs = 10000, readonly adapter: A) {
        if (!Object.hasOwn(adapters, adapter) || !Number.isFinite(timeoutMs) || timeoutMs <= 0)
            throw new Error('Invalid bounded client options');
        for (const type of ['message', 'error', 'messageerror'])
            port.addEventListener(type, type === 'message' ? this.message : this.error);
    }
    private abort(error: Error) {
        const p = this.pending;
        this.pending = undefined;
        if (p) {
            clearTimeout(p.timer);
            p.reject(error);
        }
        this.staging?.dispose();
        this.staging = undefined;
        this.consumer = undefined;
        if (this.status !== 'disposed')
            this.status = 'faulted';
    }
    private error: EventListener = () => { this.abort(new Error('Worker transport failure')); this.terminate(); };
    private message: EventListener = (event) => {
        const r = (event as MessageEvent<BoundedWorkerResponse<A>>).data;
        if (this.status === 'disposed')
            return;
        if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.engineId !== 'string' || !Number.isSafeInteger(r.epoch) || r.epoch < 1 || !Number.isSafeInteger(r.requestId) || r.requestId < 1) {
            this.abort(new Error('Malformed bounded response'));
            return;
        }
        if (r.engineId !== this.id || r.epoch < this.epoch || r.requestId <= this.staleThrough)
            return;
        const p = this.pending;
        try {
            if (r.protocol !== 1 || r.transport !== 'bounded-v1' || r.adapter !== this.adapter || r.epoch !== this.epoch || !p || p.id !== r.requestId || typeof r.ok !== 'boolean' || (r.ok ? 'error' in r : 'payload' in r))
                throw new Error('Bounded response continuity/envelope');
            const keys = Object.keys(r).sort(), wanted = ['protocol', 'transport', 'adapter', 'engineId', 'epoch', 'requestId', 'ok', r.ok ? 'payload' : 'error'].sort();
            if (keys.length !== wanted.length || keys.some((k, i) => k !== wanted[i]))
                throw new Error('Malformed bounded envelope fields');
            if (!r.ok) {
                if (!r.error || Array.isArray(r.error) || Object.keys(r.error).length !== 3 || !['LIMIT', 'PROTOCOL', 'ENGINE'].includes(r.error.code) || typeof r.error.message !== 'string' || r.error.resyncRequired !== true)
                    throw new Error('Malformed bounded error');
                throw new Error(r.error.message);
            }
            const v = r.payload;
            if (p.expected === 'null' ? v !== null : !v || typeof v !== 'object' || Array.isArray(v) || v.kind !== p.expected)
                throw new Error('Unexpected bounded payload');
            if (v && typeof v === 'object' && ['checkpoint', 'chunk', 'committed'].includes(v.kind)) {
                const field = v.kind === 'checkpoint' ? 'checkpoint' : v.kind === 'chunk' ? 'chunk' : 'header';
                if (Object.keys(v).length !== 2 || !Object.hasOwn(v, field))
                    throw new Error('Malformed bounded payload fields');
            }
            this.pending = undefined;
            clearTimeout(p.timer);
            p.resolve(v);
        }
        catch (e) {
            this.abort(e instanceof Error ? e : new Error(String(e)));
        }
    };
    private exchange(command: BoundedWorkerCommand<A>, expected: string): Promise<any> {
        if (this.pending)
            return Promise.reject(new Error('Bounded backpressure'));
        const requestId = ++this.seq;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { this.abort(new Error('Worker timeout')); this.terminate(); }, this.timeoutMs);
            this.pending = { id: requestId, expected, resolve, reject, timer };
            try {
                this.port.postMessage({ protocol: 1, transport: 'bounded-v1', adapter: this.adapter, engineId: this.id, epoch: this.epoch, requestId, command } as BoundedWorkerRequest as any);
            }
            catch (e) {
                this.abort(e instanceof Error ? e : new Error(String(e)));
            }
        });
    }
    async request(command: WorkerCommand<A>): Promise<void> {
        if (this.status === 'disposed')
            throw new Error('Worker disposed');
        if (this.status === 'in-flight' || this.cancelling)
            throw new Error('Worker backpressure');
        if (this.status === 'uninitialized' && command.kind === 'dispose') {
            this.terminate();
            return;
        }
        if (this.status === 'uninitialized' && !['init', 'reset', 'dispose'].includes(command.kind))
            throw new Error('Initial sync required');
        if (this.status === 'faulted' && !['init', 'reset', 'resync', 'dispose'].includes(command.kind))
            throw new Error('Worker resync required');
        // Весь локальный preflight до epoch/sequence/state mutation.
        preflightInputLimits(this.adapter,command);
        const c = structuredClone(command), fresh = c.kind === 'init' || c.kind === 'reset';
        let expectedContext: any = this.consumer?.metadata.context ?? this.checkpoint?.context;
        if ('input' in c && c.input.bars.length > adapterLimits[this.adapter].history || c.kind === 'append' && c.bars.length > adapterLimits[this.adapter].packet)
            throw new Error('LIMIT: pilot input');
        if (fresh) {
            const init = c as Extract<WorkerCommand<A>, {
                kind: 'init' | 'reset';
            }>;
            validateInput(init.input);
            expectedContext = contextFor(this.adapter, init.input, init);
            if (init.journalCapacity !== undefined && (!Number.isSafeInteger(init.journalCapacity) || init.journalCapacity < 1 || init.journalCapacity > 20000))
                throw new Error('LIMIT: journal capacity');
        }
        if (fresh)
            this.epoch++;
        this.status = 'in-flight';
        const op = ++this.operation;
        const alive = () => {
            if (op !== this.operation || this.state !== 'in-flight')
                throw new Error('Cancelled bounded operation');
        };
        try {
            if (c.kind === 'dispose') {
                await this.exchange(c, 'null');
                this.terminate();
                return;
            }
            if (fresh || c.kind === 'resync') {
                const envelope = await this.exchange(c, 'checkpoint'), cp = envelope.checkpoint as SyncCheckpoint;
                alive();
                checkPayload(this.adapter, cp);
                if (!cp || cp.adapter !== this.adapter || !sameContext(this.adapter, cp.context, expectedContext))
                    throw new Error('Incompatible bounded checkpoint');
                if (!fresh && (!this.checkpoint || cp.engineId !== this.checkpoint.engineId || cp.generation <= this.checkpoint.generation || cp.sessionId === this.checkpoint.sessionId || cp.processedBars < (this.accepted?.processedBars ?? this.checkpoint.processedBars) || cp.asOf < (this.accepted?.asOf ?? this.checkpoint.asOf)))
                    throw new Error('Stale bounded checkpoint');
                if (fresh && this.checkpoint && (this.checkpoint.sessionId === cp.sessionId || this.checkpoint.engineId === cp.engineId))
                    throw new Error('Fresh session required');
                const stage = new BoundedStagingConsumer(this.adapter,undefined,true);
                this.staging = stage;
                stage.begin(cp);
                let next: any, stats = { chunks: 0, estimatedBytes: 0, utf8: 0, nodes: 0, validationMs: 0 };
                while (true) {
                    const chunk = (await this.exchange({ kind: 'pull' }, 'chunk')).chunk;
                    alive();
                    const started = performance.now();
                    stage.apply(chunk);
                    stats = { chunks: chunk.totals.chunks, estimatedBytes: chunk.totals.estimatedBytes, utf8: chunk.totals.utf8, nodes: chunk.totals.nodes, validationMs: stage.metrics.validationMs };
                    if (chunk.final)
                        next = stage.handoff((payload,prepared) => { checkPayload(this.adapter, payload); if(!prepared)throw new Error('Validated consumer required'); return prepared; });
                    this.lastApplyMs = performance.now() - started;
                    const ack = await this.exchange({ kind: 'ack', sequence: chunk.sequence, integrity: chunk.integrity }, chunk.final ? 'committed' : 'null');
                    alive();
                    if (chunk.final) {
                        const h = ack.header, m = next.metadata;
                        if (!h || h.kind !== 'snapshot' || h.apiVersion !== 1 || h.sessionId !== m.sessionId || h.generation !== m.generation || h.sequence !== 0 || h.processedBars !== m.processedBars || h.asOf !== m.asOf || !sameContext(this.adapter, h.context, m.context))
                            throw new Error('Bootstrap Delta continuity');
                        if (op !== this.operation || this.status !== 'in-flight')
                            throw new Error('Cancelled bounded operation');
                        this.consumer = next;
                        this.checkpoint = structuredClone(cp);
                        this.accepted={processedBars:m.processedBars,asOf:m.asOf};
                        this.lastSync = stats;
                        break;
                    }
                }
                stage.dispose();
                this.staging = undefined;
            }
            else {
                const delta = await this.exchange(c, 'delta');
                checkPayload(this.adapter, delta);
                if (op !== this.operation || this.status !== 'in-flight')
                    throw new Error('Cancelled bounded operation');
                const start = performance.now();
                this.consumer.apply(delta);
                const accepted=this.consumer.metadata;
                this.accepted={processedBars:accepted.processedBars,asOf:accepted.asOf};
                this.lastApplyMs = performance.now() - start;
            }
            if (op === this.operation && this.status === 'in-flight')
                this.status = 'ready';
        }
        catch (e) {
            if (op === this.operation)
                this.abort(e instanceof Error ? e : new Error(String(e)));
            throw e;
        }
    }
    async cancel(): Promise<void> {
        if (this.status === 'disposed' || this.status === 'uninitialized')
            return;
        if (this.cancelling)
            throw new Error('Worker backpressure');
        this.cancelling = true;
        this.operation++;
        this.staleThrough = this.seq;
        this.abort(new Error('Worker sync cancelled'));
        try {
            await this.exchange({ kind: 'cancel' }, 'null');
        }
        finally {
            this.cancelling = false;
            if (this.state !== 'disposed')
                this.status = 'faulted';
        }
    }
    snapshot(): WorkerResult<A> {
        if (this.status !== 'ready' || !this.consumer)
            throw new Error('Initial sync required');
        return this.consumer.snapshot() as WorkerResult<A>;
    }
    terminate() {
        if (this.status === 'disposed')
            return;
        this.operation++;
        this.status = 'disposed';
        this.abort(new Error('Worker terminated'));
        for (const type of ['message', 'error', 'messageerror'])
            this.port.removeEventListener(type, type === 'message' ? this.message : this.error);
        this.consumer = undefined;
        this.checkpoint = undefined;
        this.accepted=undefined;
        this.port.terminate();
    }
}
export function createBoundedWorkerClient<A extends Adapter>(adapter: A, timeoutMs?: number) { return new BoundedSmcWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs, adapter); }
