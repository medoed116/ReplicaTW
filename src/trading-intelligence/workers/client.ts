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
    private readonly id = crypto.randomUUID();
    private pending?: {
        id: number;
        resolve: () => void;
        reject: (e: Error) => void;
        timer: ReturnType<typeof setTimeout>;
    };
    constructor(private port: WorkerPort, private timeoutMs = 10000) { if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
        throw new Error('Invalid timeout'); port.addEventListener('message', this.message); port.addEventListener('error', this.error); port.addEventListener('messageerror', this.error); }
    private fail(e: Error) { this.fault = true; const p = this.pending; this.pending = undefined; if (p) {
        clearTimeout(p.timer);
        p.reject(e);
    } }
    private error: EventListener = () => { this.fail(new Error('Worker transport failure')); this.terminate(); };
    private message: EventListener = (event) => {
        const r = (event as MessageEvent<WorkerResponse>).data;
        if (!r || typeof r !== 'object') {
            this.fail(new Error('Malformed worker response'));
            return;
        }
        if (this.dead || r.engineId !== this.id || r.epoch < this.epoch)
            return;
        if (r.epoch !== this.epoch || r.protocol !== 1 || r.adapter !== 'fvg' || !this.pending || r.requestId !== this.pending.id) {
            this.fail(new Error('Worker response continuity'));
            return;
        }
        if (!r.ok) {
            this.fail(Object.assign(new Error(r.error.message), { code: r.error.code }));
            return;
        }
        try {
            const started = performance.now();
            if (r.payload) {
                if (r.payload.kind === 'snapshot') {
                    if (this.consumer)
                        this.consumer.synchronize(r.payload);
                    else
                        this.consumer = new FvgDeltaConsumer(r.payload);
                }
                else {
                    if (!this.consumer)
                        throw new Error('Initial sync required');
                    this.consumer.apply(r.payload);
                }
            }
            this.lastApplyMs = performance.now() - started;
            const p = this.pending;
            this.pending = undefined;
            clearTimeout(p.timer);
            this.fault = false;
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
        if (this.fault && !['init', 'reset', 'resync', 'dispose'].includes(command.kind))
            return Promise.reject(new Error('Worker resync required'));
        if (('input' in command && command.input.bars.length > 6000) || (command.kind === 'append' && command.bars.length > 512))
            return Promise.reject(new Error('LIMIT: pilot input'));
        if (command.kind === 'init' || command.kind === 'reset')
            this.epoch++;
        const requestId = ++this.seq;
        return new Promise<void>((resolve, reject) => { const timer = setTimeout(() => { this.fail(new Error('Worker timeout')); this.terminate(); }, this.timeoutMs); this.pending = { id: requestId, resolve, reject, timer }; try {
            this.port.postMessage({ protocol: 1, adapter: 'fvg', engineId: this.id, epoch: this.epoch, requestId, command: structuredClone(command) });
        }
        catch (e) {
            this.fail(e instanceof Error ? e : new Error(String(e)));
        } }).then(() => { if (command.kind === 'dispose')
            this.terminate(); });
    }
    snapshot() { if (!this.consumer)
        throw new Error('Initial sync required'); return this.consumer.snapshot(); }
    terminate() { if (this.dead)
        return; this.dead = true; this.fail(new Error('Worker terminated')); this.port.removeEventListener('message', this.message); this.port.removeEventListener('error', this.error); this.port.removeEventListener('messageerror', this.error); this.port.terminate(); }
}
export function createFvgWorkerClient(timeoutMs?: number) { return new FvgWorkerClient(new Worker(new URL('./fvg.worker.ts', import.meta.url), { type: 'module' }), timeoutMs); }
