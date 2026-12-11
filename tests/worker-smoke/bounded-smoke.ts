import { BoundedSmcWorkerClient } from '../../src/trading-intelligence/workers/bounded-client';
import { adapters, adapterLimits } from '../../src/trading-intelligence/workers/adapters';
import type { Adapter } from '../../src/trading-intelligence/workers/adapters';
import { workload, allAdapters } from '../../scripts/helpers/memory-workloads';
import { assertGraphEqual } from '../../scripts/helpers/memory-audit';
async function run() {
    const params = new URLSearchParams(location.search), selected = params.get('adapter') as Adapter | null, n = Number(params.get('n') ?? 500), rows = [];
    for (const adapter of selected ? [selected] : allAdapters) {
        if (!Object.hasOwn(adapters, adapter))
            throw new Error('Invalid smoke adapter');
        if (n + 11 > adapterLimits[adapter].history) {
            rows.push({ adapter, n, status: 'resource-skip', reason: 'unchanged pilot history limit' });
            continue;
        }
        const scenario = params.get('scenario') ?? 'ordinary', w = workload(adapter, n + 11, scenario), port = new Worker(new URL('../../src/trading-intelligence/workers/fvg.worker.ts', import.meta.url), { type: 'module' }), c = new BoundedSmcWorkerClient(port, 15000, adapter);
        let maxHeartbeatMs = 0, ticks = 0;
        const measure = async (command: any) => {
            let last = performance.now();
            const timer = setInterval(() => { const now = performance.now(); maxHeartbeatMs = Math.max(maxHeartbeatMs, now - last); last = now; ticks++; }, 2), t = performance.now();
            try {
                await c.request(command);
                const rttMs = performance.now() - t, applyMs = c.lastApplyMs;
                await new Promise(r => setTimeout(r, 4));
                return { rttMs, applyMs };
            }
            finally {
                clearInterval(timer);
            }
        };
        try {
            const init = await measure({ kind: 'init', input: { ...w.input, bars: w.input.bars.slice(0, n) }, ...w.command }), sync = { ...c.lastSync }, updates = [];
            for (const [from, to] of [[n, n + 1], [n + 1, n + 11]]) {
                const row = await measure({ kind: 'append', bars: w.input.bars.slice(from, to), asOf: w.input.asOf });
                // Snapshot/batch/graph verification deliberately outside heartbeat and latency timing.
                const expected = adapters[adapter].create({ ...w.input, bars: w.input.bars.slice(0, to) }, w.command as any).snapshot();
                assertGraphEqual(c.snapshot(), expected);
                updates.push({ added: to - from, ...row, equal: true });
            }
            const resync = await measure({ kind: 'resync' });
            assertGraphEqual(c.snapshot(), adapters[adapter].create(w.input, w.command as any).snapshot());
            // Реальный cancel handshake и восстановление без legacy snapshot.
            const cancelled=c.request({kind:'resync'}).catch(e=>e);
            await c.cancel();
            if(!((await cancelled) instanceof Error))throw new Error('Cancellation did not reject');
            await c.request({kind:'resync'});
            assertGraphEqual(c.snapshot(),adapters[adapter].create(w.input,w.command as any).snapshot());
            await c.request({ kind: 'dispose' });
            rows.push({ adapter, n, scenario, status: 'ok', cancellationRecovery:true, init, sync, updates, resync, maxHeartbeatMs, ticks, transport: 'real Chromium module Worker structured clone', base: '/pricesketch/', heartbeatScope: 'requests and 4ms settle; excludes snapshot/batch verification' });
        }
        catch (e) {
            if (!/LIMIT|SYNC_BUDGET/.test(String(e)))
                throw e;
            rows.push({ adapter, n, scenario, status: 'budget-refusal', reason: String(e), lastSync: c.lastSync });
        }
        finally {
            c.terminate();
        }
    }
    return rows;
}
(window as any).smoke = run().then(rows => { document.querySelector('#result')!.textContent = JSON.stringify(rows); return rows; });
