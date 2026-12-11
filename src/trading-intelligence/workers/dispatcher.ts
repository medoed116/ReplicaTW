import { adapters, adapterLimits, checkPayload } from './adapters';
import type { Adapter } from './adapters';
import { IncrementalFvgEngine } from '../smc/incremental-fvg';
import type { FvgDeltaSession } from '../smc/fvg-delta';
import { workerLimits } from './protocol';
import type { WorkerRequest, WorkerResponse } from './protocol';
/** Последовательный dispatcher без DOM, транспорта и альтернативной торговой математики. */
export function createWorkerDispatcher() {
    let engine: any, session: any, id = '', epoch = 0, last = 0, count = 0, disposed = false, adapter: Adapter | undefined;
    return (r: WorkerRequest<Adapter>): WorkerResponse<Adapter> => {
        const header = { protocol: 1 as const, adapter: r?.adapter ?? 'fvg', engineId: r?.engineId ?? '', epoch: r?.epoch ?? 0, requestId: r?.requestId ?? 0 };
        try {
            if (!r || typeof r !== 'object' || Array.isArray(r) || disposed || r.protocol !== 1 || !['fvg', 'ifvg', 'bpr'].includes(r.adapter) || typeof r.engineId !== 'string' || !r.engineId.trim() || !Number.isSafeInteger(r.requestId) || r.requestId <= last || !Number.isSafeInteger(r.epoch) || r.epoch < 1)
                throw new Error('PROTOCOL: invalid request');
            const c = r.command;
            if (!c || typeof c !== 'object' || Array.isArray(c) || !['init', 'reset', 'append', 'updateOpen', 'advance', 'updateSnapshot', 'resync', 'dispose'].includes(c.kind))
                throw new Error('PROTOCOL: unsupported command');
            const fresh = c.kind === 'init' || c.kind === 'reset';
            if (fresh ? (r.epoch <= epoch || id && id !== r.engineId) : (r.engineId !== id || r.epoch !== epoch || !engine))
                throw new Error('PROTOCOL: engine identity');
            if (adapter && adapter !== r.adapter)
                throw new Error('PROTOCOL: cross-adapter request');
            const limits = adapterLimits[r.adapter];
            last = r.requestId;
            const limit = (n: number, max: number) => {
                if (!Number.isSafeInteger(n) || n < 0 || n > max)
                    throw new Error('LIMIT: pilot capacity exceeded');
            };
            if (fresh) {
                limit(c.input.bars.length, limits.history);
                const next = adapters[r.adapter].create(c.input, c), s = next.openDeltaSession(c.journalCapacity ?? 4096);
                session?.close();
                engine = next;
                adapter = r.adapter;
                session = s;
                count = c.input.bars.length;
                id = r.engineId;
                epoch = r.epoch;
            }
            else if (c.kind === 'append') {
                limit(c.bars.length, limits.packet);
                limit(count + c.bars.length, limits.history);
                engine!.append(c.bars, c.asOf);
                count += c.bars.length;
            }
            else if (c.kind === 'updateOpen')
                engine!.updateOpen(c.index, c.bar, c.asOf);
            else if (c.kind === 'advance')
                engine!.advance(c.asOf);
            else if (c.kind === 'updateSnapshot') {
                limit(c.input.bars.length, limits.history);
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
            checkPayload(r.adapter, payload);
            return { ...header, ok: true, payload };
        }
        catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            return { ...header, ok: false, error: { code: message.startsWith('LIMIT:') ? 'LIMIT' : message.startsWith('PROTOCOL:') ? 'PROTOCOL' : 'ENGINE', message, resyncRequired: true } };
        }
    };
}
