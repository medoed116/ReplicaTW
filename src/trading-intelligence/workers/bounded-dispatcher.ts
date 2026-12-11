import { adapters, adapterLimits, contextFor, checkPayload } from './adapters';
import type { Adapter } from './adapters';
import { validateInput } from '../smc/contracts';
import { bindDeltaBootstrap } from '../smc/delta-session';
import { boundedDeltaHeader } from '../smc/bounded-sync-views';
import type { BoundedWorkerRequest, BoundedWorkerResponse } from './bounded-protocol';
/** Pull/ACK блокирует mutations; bootstrap не вызывает snapshot/synchronize. */
export function createBoundedWorkerDispatcher() {
    let engine: any, session: any, producer: any, outstanding: any, adapter: Adapter | undefined, id = '', epoch = 0, last = 0, count = 0, disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const closeSync = () => { clearTimeout(timer); timer = undefined; producer?.close(); producer = undefined; outstanding = undefined; };
    const closeSession = () => { session?.close(); session = undefined; };
    const start = () => {
        closeSync();
        closeSession();
        producer = engine.openBoundedSync({chunkNodes:64,chunkEdges:256,chunkBytes:65536,chunkUtf8:32768});
        // Новая bounded lineage не переносит накопленные retired sessions.
        timer = setTimeout(() => { closeSync(); closeSession(); }, producer.budgets.elapsedMs);
        return { kind: 'checkpoint' as const, checkpoint: producer.checkpoint };
    };
    const dispatch = (r: BoundedWorkerRequest): BoundedWorkerResponse => {
        const header = { protocol: 1 as const, transport: 'bounded-v1' as const, adapter: r?.adapter ?? 'fvg', engineId: r?.engineId ?? '', epoch: r?.epoch ?? 0, requestId: r?.requestId ?? 0 };
        try {
            if (!r || typeof r !== 'object' || Array.isArray(r) || disposed || r.protocol !== 1 || r.transport !== 'bounded-v1' || !Object.hasOwn(adapters, r.adapter) || typeof r.engineId !== 'string' || !r.engineId.trim() || !Number.isSafeInteger(r.requestId) || r.requestId <= last || !Number.isSafeInteger(r.epoch) || r.epoch < 1)
                throw new Error('PROTOCOL: request');
            const c = r.command;
            if (!c || typeof c !== 'object' || Array.isArray(c) || !['init', 'reset', 'append', 'advance', 'updateOpen', 'updateSnapshot', 'resync', 'dispose', 'pull', 'ack', 'cancel'].includes(c.kind))
                throw new Error('PROTOCOL: command');
            const fresh = c.kind === 'init' || c.kind === 'reset';
            if (adapter && adapter !== r.adapter || (fresh ? r.epoch <= epoch || id && id !== r.engineId : r.epoch !== epoch || id !== r.engineId || !engine))
                throw new Error('PROTOCOL: identity');
            const limits = adapterLimits[r.adapter], limit = (n: number, m: number) => { if (!Number.isSafeInteger(n) || n < 0 || n > m)
                throw new Error('LIMIT: pilot capacity'); };
            last = r.requestId;
            let payload: any;
            if (fresh) {
                limit(c.input.bars.length, limits.history);
                validateInput(c.input);
                contextFor(r.adapter, c.input, c);
                if (c.journalCapacity !== undefined && (!Number.isSafeInteger(c.journalCapacity) || c.journalCapacity < 1 || c.journalCapacity > 20000))
                    throw new Error('LIMIT: journal capacity');
                const next = adapters[r.adapter].create(c.input, c);
                closeSync();
                closeSession();
                engine = next;
                adapter = r.adapter;
                id = r.engineId;
                epoch = r.epoch;
                count = c.input.bars.length;
                capacity = c.journalCapacity ?? 4096;
                payload = start();
            }
            else if (c.kind === 'resync')
                payload = start();
            else if (c.kind === 'cancel') {
                closeSync();
                closeSession();
                payload = null;
            }
            else if (c.kind === 'dispose') {
                closeSync();
                closeSession();
                engine = undefined;
                disposed = true;
                payload = null;
            }
            else if (c.kind === 'pull') {
                if (!producer || outstanding)
                    throw new Error('PROTOCOL: sync backpressure');
                const chunk = producer.pull();
                outstanding = { sequence: chunk.sequence, integrity: chunk.integrity, final: chunk.final };
                payload = { kind: 'chunk', chunk };
            }
            else if (c.kind === 'ack') {
                if (!producer || !outstanding || c.sequence !== outstanding.sequence || c.integrity !== outstanding.integrity)
                    throw new Error('PROTOCOL: sync ACK');
                const final = outstanding.final, checkpoint = producer.checkpoint;
                producer.acknowledge(c.sequence);
                outstanding = undefined;
                if (final) {
                    session = engine.openDeltaSession(capacity);
                    bindDeltaBootstrap(session, boundedDeltaHeader(checkpoint));
                    payload = { kind: 'committed', header: boundedDeltaHeader(checkpoint) };
                    closeSync();
                }
                else
                    payload = null;
            }
            else {
                if (producer || !session)
                    throw new Error('PROTOCOL: bootstrap required');
                if (c.kind === 'append') {
                    limit(c.bars.length, limits.packet);
                    limit(count + c.bars.length, limits.history);
                    engine.append(c.bars, c.asOf);
                    count += c.bars.length;
                }
                else if (c.kind === 'advance')
                    engine.advance(c.asOf);
                else if (c.kind === 'updateOpen')
                    engine.updateOpen(c.index, c.bar, c.asOf);
                else if (c.kind === 'updateSnapshot') {
                    limit(c.input.bars.length, limits.history);
                    engine.updateSnapshot(c.input);
                    count = c.input.bars.length;
                }
                payload = session.read();
                checkPayload(r.adapter, payload);
            }
            return { ...header, ok: true, payload };
        }
        catch (e) {
            closeSync();
            closeSession();
            const message = e instanceof Error ? e.message : String(e);
            return { ...header, ok: false, error: { code: message.startsWith('LIMIT:') || message.includes('SYNC_BUDGET') ? 'LIMIT' : message.startsWith('PROTOCOL:') ? 'PROTOCOL' : 'ENGINE', message, resyncRequired: true } };
        }
    };
    let capacity = 4096;
    return { dispatch, close() { closeSync(); closeSession(); engine = undefined; disposed = true; }, get diagnostics() { return { engine: !!engine, producer: !!producer, outstanding: !!outstanding, session: !!session, timer: !!timer }; } };
}
