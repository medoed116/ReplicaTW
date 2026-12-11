import { validateInput, nonnegative } from '../smc/contracts';
import { displacementParameters } from '../smc/incremental-displacement-core';
import type { FvgDeltaContext } from '../smc/fvg-delta';
import { FvgDeltaConsumer } from '../smc/fvg-delta';
import type { WorkerCommand, WorkerRequest, WorkerResponse } from './protocol';
export interface WorkerPort {
    postMessage(value: WorkerRequest): void;
    terminate(): void;
    addEventListener(type: string, listener: EventListener): void;
    removeEventListener(type: string, listener: EventListener): void;
}
/** Один consumer, один in-flight; очередь отсутствует. Ошибки не запускают batch fallback. */
export class FvgWorkerClient {
    public lastApplyMs = 0;
    private consumer?: FvgDeltaConsumer;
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
        context?: FvgDeltaContext;
        resolve: () => void;
        reject: (e: Error) => void;
        timer: ReturnType<typeof setTimeout>;
    };
    constructor(private port: WorkerPort, private timeoutMs = 10000) {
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
        const r = (event as MessageEvent<WorkerResponse>).data;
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
        if (r.epoch !== this.epoch || r.protocol !== 1 || r.adapter !== 'fvg' || !this.pending || r.requestId !== this.pending.id) {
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
                    const a = payload.context, b = pending.context;
                    if (!a || ['symbol', 'timeframe', 'version', 'tickSize', 'minTicks'].some(k => a[k as keyof FvgDeltaContext] !== b[k as keyof FvgDeltaContext]) || !!a.displacement !== !!b.displacement || a.displacement && b.displacement && ['period', 'bodyRatio', 'atrMultiple'].some(k => a.displacement![k as keyof typeof a.displacement] !== b.displacement![k as keyof typeof b.displacement]))
                        throw new Error('Incompatible snapshot context');
                    if (pending.fresh) {
                        if (this.sessions.has(payload.sessionId))
                            throw new Error('Fresh session required');
                        const next = new FvgDeltaConsumer(payload);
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
    request(command: WorkerCommand): Promise<void> {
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
        let prepared: WorkerCommand;
        let context: FvgDeltaContext | undefined;
        // Локальный preflight не меняет identity, счётчики, состояние или consumer.
        try {
            prepared = structuredClone(command);
            if (('input' in prepared && prepared.input.bars.length > 6000) || (prepared.kind === 'append' && prepared.bars.length > 512))
                throw new Error('LIMIT: pilot input');
            if (prepared.kind === 'init' || prepared.kind === 'reset') {
                validateInput(prepared.input);
                nonnegative(prepared.minTicks ?? 1);
                nonnegative((prepared.minTicks ?? 1) * prepared.input.tickSize);
                const displacement = prepared.displacement ? displacementParameters(prepared.displacement) : null;
                context = { symbol: prepared.input.symbol, timeframe: prepared.input.timeframe, version: prepared.input.version, tickSize: prepared.input.tickSize, minTicks: prepared.minTicks ?? 1, displacement };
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
                this.port.postMessage({ protocol: 1, adapter: 'fvg', engineId: this.id, epoch: this.epoch, requestId, command: prepared });
            }
            catch (e) {
                this.fail(e instanceof Error ? e : new Error(String(e)));
            }
        }).then(() => {
            if (command.kind === 'dispose')
                this.terminate();
        });
    }
    snapshot() {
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
export function createFvgWorkerClient(timeoutMs?: number) { return new FvgWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
