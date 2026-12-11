import { preflightInputLimits } from './input-preflight';
import { adapters, adapterLimits, contextFor, sameContext } from './adapters';
import type { Adapter } from './adapters';
import type { WorkerResult } from './protocol';
import { validateInput } from '../smc/contracts';
import type { WorkerCommand, WorkerRequest, WorkerResponse } from './protocol';
export interface WorkerPort {
    postMessage(value: WorkerRequest): void;
    terminate(): void;
    addEventListener(type: string, listener: EventListener): void;
    removeEventListener(type: string, listener: EventListener): void;
}
/** Один consumer, один in-flight; очередь отсутствует. Ошибки не запускают batch fallback. */
export class SmcWorkerClient<A extends Adapter> {
    public lastApplyMs = 0;
    private consumer?: any;
    private epoch = 0;
    private seq = 0;
    private dead = false;
    private fault = false;
    private status: 'uninitialized' | 'ready' | 'in-flight' | 'faulted' | 'disposed' = 'uninitialized';
    get state() { return this.status; }
    private sessions = new Set<string>();
    private readonly id = crypto.randomUUID();
    private pending?: {
        id: number;
        expected: 'snapshot' | 'delta' | 'null';
        fresh: boolean;
        context?: any;
        resolve: () => void;
        reject: (e: Error) => void;
        timer: ReturnType<typeof setTimeout>;
    };
    constructor(private port: WorkerPort, private timeoutMs = 10000, private adapter: A) {
        if (!Object.hasOwn(adapters, adapter))
            throw new Error('Invalid worker adapter');
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
            throw new Error('Invalid timeout');
        port.addEventListener('message', this.message);
        port.addEventListener('error', this.error);
        port.addEventListener('messageerror', this.error);
    }
    private fail(e: Error) {
        this.fault = true;
        this.status = this.dead ? 'disposed' : 'faulted';
        const p = this.pending;
        this.pending = undefined;
        if (p) {
            clearTimeout(p.timer);
            p.reject(e);
        }
    }
    private error: EventListener = () => { this.fail(new Error('Worker transport failure')); this.terminate(); };
    private message: EventListener = (event) => {
        const r = (event as MessageEvent<WorkerResponse<A>>).data;
        if (!r || typeof r !== 'object') {
            this.fail(new Error('Malformed worker response'));
            return;
        }
        if (typeof r.engineId !== 'string' || !r.engineId || !Number.isSafeInteger(r.epoch) || r.epoch < 1 || !Number.isSafeInteger(r.requestId) || r.requestId < 1) {
            this.fail(new Error('Invalid response identity'));
            return;
        }
        if (this.dead || r.engineId !== this.id || r.epoch < this.epoch)
            return;
        if (r.epoch !== this.epoch || r.protocol !== 1 || r.adapter !== this.adapter || !this.pending || r.requestId !== this.pending.id) {
            this.fail(new Error('Worker response continuity'));
            return;
        }
        if (typeof r.ok !== 'boolean' || (r.ok ? ('error' in r) : ('payload' in r))) {
            this.fail(new Error('Invalid response envelope'));
            return;
        }
        if (!r.ok) {
            if (!r.error || !['LIMIT', 'PROTOCOL', 'ENGINE'].includes(r.error.code) || typeof r.error.message !== 'string' || r.error.resyncRequired !== true) {
                this.fail(new Error('Invalid response error'));
                return;
            }
            this.fail(Object.assign(new Error(r.error.message), { code: r.error.code }));
            return;
        }
        try {
            const started = performance.now();
            const pending = this.pending!, payload = r.payload;
            if (pending.expected === 'null') {
                if (payload !== null)
                    throw new Error('Expected null acknowledgement');
            }
            else {
                if (!payload || typeof payload !== 'object' || payload.kind !== pending.expected)
                    throw new Error('Unexpected worker payload');
                if (pending.expected === 'snapshot') {
                    if (payload.kind !== 'snapshot' || !pending.context)
                        throw new Error('Snapshot context required');
                    if (!sameContext(this.adapter, payload.context, pending.context))
                        throw new Error('Incompatible snapshot context');
                    if (pending.fresh) {
                        if (this.sessions.has(payload.sessionId))
                            throw new Error('Fresh session required');
                        const next = adapters[this.adapter].consumer(payload as any);
                        this.consumer = next;
                        this.sessions.add(payload.sessionId);
                    }
                    else {
                        if (!this.consumer || payload.sessionId !== this.consumer.metadata.sessionId)
                            throw new Error('Same session resync required');
                        this.consumer.synchronize(payload);
                    }
                }
                else {
                    if (payload.kind !== 'delta' || !this.consumer)
                        throw new Error('Initial sync required');
                    this.consumer.apply(payload);
                }
            }
            this.lastApplyMs = performance.now() - started;
            const p = this.pending;
            this.pending = undefined;
            clearTimeout(p.timer);
            this.fault = false;
            this.status = 'ready';
            if (pending.expected === 'null')
                this.terminate();
            p.resolve();
        }
        catch (e) {
            this.fail(e instanceof Error ? e : new Error(String(e)));
        }
    };
    request(command: WorkerCommand<A>): Promise<void> {
        if (this.dead)
            return Promise.reject(new Error('Worker terminated'));
        if (this.pending)
            return Promise.reject(new Error('Worker backpressure: request in-flight'));
        if (this.status === 'uninitialized' && !['init', 'reset'].includes(command.kind))
            return Promise.reject(new Error('Initial sync required'));
        if (this.fault && !['init', 'reset', 'resync', 'dispose'].includes(command.kind))
            return Promise.reject(new Error('Worker resync required'));
        const fresh = command.kind === 'init' || command.kind === 'reset';
        const expected = fresh || command.kind === 'resync' ? 'snapshot' : command.kind === 'dispose' ? 'null' : 'delta';
        let prepared: WorkerCommand<A>;
        let context: any;
        // Локальный preflight не меняет identity, счётчики, состояние или consumer.
        try {
            preflightInputLimits(this.adapter,command);
            prepared = structuredClone(command);
            if (('input' in prepared && prepared.input.bars.length > adapterLimits[this.adapter].history) || (prepared.kind === 'append' && prepared.bars.length > adapterLimits[this.adapter].packet))
                throw new Error('LIMIT: pilot input');
            if (prepared.kind === 'init' || prepared.kind === 'reset') {
                validateInput(prepared.input);
                context = contextFor(this.adapter, prepared.input, prepared);
            }
            else
                context = this.consumer?.metadata.context;
        }
        catch (error) {
            return Promise.reject(error instanceof Error ? error : new Error(String(error)));
        }
        if (fresh)
            this.epoch++;
        this.status = 'in-flight';
        const requestId = ++this.seq;
        return new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => { this.fail(new Error('Worker timeout')); this.terminate(); }, this.timeoutMs);
            this.pending = { id: requestId, expected, fresh, context, resolve, reject, timer };
            try {
                this.port.postMessage({ protocol: 1, adapter: this.adapter, engineId: this.id, epoch: this.epoch, requestId, command: prepared } as WorkerRequest);
            }
            catch (e) {
                this.fail(e instanceof Error ? e : new Error(String(e)));
            }
        }).then(() => {
            if (command.kind === 'dispose')
                this.terminate();
        });
    }
    snapshot(): WorkerResult<A> {
        if (this.status !== 'ready' || !this.consumer)
            throw new Error('Initial sync required');
        return this.consumer.snapshot();
    }
    terminate() {
        if (this.dead)
            return;
        this.dead = true;
        this.fail(new Error('Worker terminated'));
        this.port.removeEventListener('message', this.message);
        this.port.removeEventListener('error', this.error);
        this.port.removeEventListener('messageerror', this.error);
        this.consumer = undefined;
        this.sessions.clear();
        this.port.terminate();
    }
}
export class FvgWorkerClient extends SmcWorkerClient<'fvg'> {
    constructor(port: WorkerPort, timeoutMs?: number) { super(port, timeoutMs, 'fvg'); }
}
export class IfvgWorkerClient extends SmcWorkerClient<'ifvg'> {
    constructor(port: WorkerPort, timeoutMs?: number) { super(port, timeoutMs, 'ifvg'); }
}
export class BprWorkerClient extends SmcWorkerClient<'bpr'> {
    constructor(port: WorkerPort, timeoutMs?: number) { super(port, timeoutMs, 'bpr'); }
}
export function createIfvgWorkerClient(timeoutMs?: number) { return new IfvgWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
export function createBprWorkerClient(timeoutMs?: number) { return new BprWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
export function createFvgWorkerClient(timeoutMs?: number) { return new FvgWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
export class DisplacementWorkerClient extends SmcWorkerClient<'displacement'> {
    constructor(port: WorkerPort, timeoutMs?: number) { super(port, timeoutMs, 'displacement'); }
}
export class PivotWorkerClient extends SmcWorkerClient<'pivots'> {
    constructor(port: WorkerPort, timeoutMs?: number) { super(port, timeoutMs, 'pivots'); }
}
export function createDisplacementWorkerClient(timeoutMs?: number) { return new DisplacementWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
export function createPivotWorkerClient(timeoutMs?: number) { return new PivotWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
export class StructureWorkerClient extends SmcWorkerClient<'structure'> {
    constructor(port: WorkerPort, timeoutMs?: number) { super(port, timeoutMs, 'structure'); }
}
export class LiquidityWorkerClient extends SmcWorkerClient<'liquidity'> {
    constructor(port: WorkerPort, timeoutMs?: number) { super(port, timeoutMs, 'liquidity'); }
}
export function createStructureWorkerClient(timeoutMs?: number) { return new StructureWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
export function createLiquidityWorkerClient(timeoutMs?: number) { return new LiquidityWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
export class DealingRangeWorkerClient extends SmcWorkerClient<'dealing-range'> {
    constructor(port: WorkerPort, timeoutMs?: number) { super(port, timeoutMs, 'dealing-range'); }
}
export class OrderBlockWorkerClient extends SmcWorkerClient<'order-block'> {
    constructor(port: WorkerPort, timeoutMs?: number) { super(port, timeoutMs, 'order-block'); }
}
export function createDealingRangeWorkerClient(timeoutMs?: number) { return new DealingRangeWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
export function createOrderBlockWorkerClient(timeoutMs?: number) { return new OrderBlockWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
