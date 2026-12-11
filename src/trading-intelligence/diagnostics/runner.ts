import { createBoundedWorkerClient } from '../workers/bounded-client';
import { adapterLimits } from '../workers/adapters';
import type { Adapter } from '../workers/adapters';
import { diagnosticWorkload } from './workload';
const all: Adapter[] = ['fvg', 'ifvg', 'bpr', 'displacement', 'pivots', 'structure', 'liquidity', 'dealing-range', 'order-block'];
export async function runMobileDiagnostics(selected: string, count: number, signal: AbortSignal, onRow: (r: unknown) => void) {
    if (selected !== 'all' && !all.includes(selected as Adapter) || ![65, 500, 5000].includes(count))
        throw new Error('Invalid diagnostic selection');
    for (const adapter of selected === 'all' ? all : [selected as Adapter]) {
        if (signal.aborted)
            break;
        if (count + 11 > adapterLimits[adapter].history) {
            onRow({ adapter, count, status: 'refusal', reason: 'unchanged history limit', limit: adapterLimits[adapter].history });
            continue;
        }
        const { input, command } = diagnosticWorkload(adapter, count + 11), client = createBoundedWorkerClient(adapter, 15000);
        const abort = () => client.terminate();
        signal.addEventListener('abort', abort, { once: true });
        let heartbeatMaxMs = 0, ticks = 0;
        const measure = async (command: any) => {
            let last = performance.now();
            const timer = setInterval(() => { const now = performance.now(); heartbeatMaxMs = Math.max(heartbeatMaxMs, now - last); last = now; ticks++; }, 4), start = performance.now();
            try {
                await client.request(command);
                return { rttMs: performance.now() - start, applyMs: client.lastApplyMs };
            }
            finally {
                clearInterval(timer);
            }
        };
        try {
            const init = await measure({ kind: 'init', input: { ...input, bars: input.bars.slice(0, count) }, ...command }), initial = { ...client.lastSync };
            const append1 = await measure({ kind: 'append', bars: input.bars.slice(count, count + 1), asOf: input.asOf });
            const append10 = await measure({ kind: 'append', bars: input.bars.slice(count + 1), asOf: input.asOf });
            const resync = await measure({ kind: 'resync' });
            await client.request({ kind: 'dispose' });
            onRow({ adapter, count, status: 'ok', init, initial, append1, append10, resync, heartbeatMaxMs, ticks, cleanup: client.diagnostics, memoryNote: 'Worker RAM unavailable; no mobile certification' });
        }
        catch (e) {
            onRow({ adapter, count, status: signal.aborted ? 'cancelled' : /LIMIT|BUDGET/.test(String(e)) ? 'refusal' : 'error', reason: String(e) });
        }
        finally {
            signal.removeEventListener('abort', abort);
            client.terminate();
        }
        await new Promise(r => setTimeout(r, 0));
    }
}
