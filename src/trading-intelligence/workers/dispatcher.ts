import { IncrementalFvgEngine } from '../smc/incremental-fvg';
import type { FvgDeltaSession } from '../smc/fvg-delta';
import { workerLimits } from './protocol';
import type { WorkerRequest, WorkerResponse } from './protocol';
/** Последовательный dispatcher без DOM, транспорта и альтернативной торговой математики. */
export function createWorkerDispatcher() {
    let engine: IncrementalFvgEngine | undefined, session: FvgDeltaSession | undefined, id = '', epoch = 0, last = 0, count = 0, disposed = false;
    return (r: WorkerRequest): WorkerResponse => {
        const header = { protocol: 1 as const, adapter: 'fvg' as const, engineId: r?.engineId ?? '', epoch: r?.epoch ?? 0, requestId: r?.requestId ?? 0 };
        try {
            if (!r || typeof r !== 'object' || Array.isArray(r) || disposed || r.protocol !== 1 || r.adapter !== 'fvg' || typeof r.engineId !== 'string' || !r.engineId.trim() || !Number.isSafeInteger(r.requestId) || r.requestId <= last || !Number.isSafeInteger(r.epoch) || r.epoch < 1)
                throw new Error('PROTOCOL: invalid request');
            const c = r.command;
            if (!c || typeof c !== 'object' || Array.isArray(c) || !['init', 'reset', 'append', 'updateOpen', 'advance', 'updateSnapshot', 'resync', 'dispose'].includes(c.kind))
                throw new Error('PROTOCOL: unsupported command');
            const fresh = c.kind === 'init' || c.kind === 'reset';
            if (fresh ? (r.epoch <= epoch || id && id !== r.engineId) : (r.engineId !== id || r.epoch !== epoch || !engine))
                throw new Error('PROTOCOL: engine identity');
            last = r.requestId;
            const limit = (n: number, max: number) => {
                if (!Number.isSafeInteger(n) || n < 0 || n > max)
                    throw new Error('LIMIT: pilot capacity exceeded');
            };
            if (fresh) {
                limit(c.input.bars.length, workerLimits.history);
                const next = new IncrementalFvgEngine(c.input, c.minTicks, c.displacement), s = next.openDeltaSession(c.journalCapacity ?? 4096);
                session?.close();
                engine = next;
                session = s;
                count = c.input.bars.length;
                id = r.engineId;
                epoch = r.epoch;
            }
            else if (c.kind === 'append') {
                limit(c.bars.length, workerLimits.packet);
                limit(count + c.bars.length, workerLimits.history);
                engine!.append(c.bars, c.asOf);
                count += c.bars.length;
            }
            else if (c.kind === 'updateOpen')
                engine!.updateOpen(c.index, c.bar, c.asOf);
            else if (c.kind === 'advance')
                engine!.advance(c.asOf);
            else if (c.kind === 'updateSnapshot') {
                limit(c.input.bars.length, workerLimits.history);
                engine!.updateSnapshot(c.input);
                count = c.input.bars.length;
            }
            else if (c.kind === 'dispose') {
                session?.close();
                engine = undefined;
                disposed = true;
                return { ...header, ok: true, payload: null };
            }
            const payload = fresh || c.kind === 'resync' ? session!.synchronize() : session!.read();
            const size = payload.kind === 'snapshot' ? payload.zones.reduce((n, z) => n + 1 + z.transitions.length, 0) : payload.changes.length;
            if (size > workerLimits.payloadItems)
                throw new Error('LIMIT: output requires smaller history');
            return { ...header, ok: true, payload };
        }
        catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            return { ...header, ok: false, error: { code: message.startsWith('LIMIT:') ? 'LIMIT' : message.startsWith('PROTOCOL:') ? 'PROTOCOL' : 'ENGINE', message, resyncRequired: true } };
        }
    };
}
