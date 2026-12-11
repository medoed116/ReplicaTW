import { SmcWorkerClient } from '../../src/trading-intelligence/workers/client';
import { adapterLimits } from '../../src/trading-intelligence/workers/adapters';
import { fairValueGaps } from '../../src/trading-intelligence/smc/fvg';
import { inverseFairValueGaps } from '../../src/trading-intelligence/smc/ifvg';
import { balancedPriceRanges } from '../../src/trading-intelligence/smc/bpr';
import { imbalanceInput } from '../fixtures/imbalance/performance';
async function run() {
    const results = [];
    for (const adapter of ['fvg', 'ifvg', 'bpr'] as const)
        for (const n of (adapter === 'bpr' ? [65, 500, 5000] : [500, 5000])) {
            if (n + 11 > adapterLimits[adapter].history) {
                results.push({ adapter, n, status: 'resource-skip', reason: 'pilot history limit' });
                continue;
            }
            const f = imbalanceInput(n + 11, adapter === 'bpr' ? 'many-bpr' : adapter === 'ifvg' ? 'active-ifvg' : 'long-sources'), input = f.input, options = adapter === 'fvg' ? undefined : f[adapter];
            const c = new SmcWorkerClient(new Worker(new URL('../../src/trading-intelligence/workers/fvg.worker.ts', import.meta.url), { type: 'module' }), 10000, adapter);
            let maxHeartbeatMs = 0, ticks = 0;
            async function measure(command: any) { let last = performance.now(); const timer = setInterval(() => { const now = performance.now(); maxHeartbeatMs = Math.max(maxHeartbeatMs, now - last); last = now; ticks++; }, 2); const t = performance.now(); try {
                await c.request(command);
                const elapsed = performance.now() - t;
                await new Promise(r => setTimeout(r, 4));
                return elapsed;
            }
            finally {
                clearInterval(timer);
            } }
            try {
                const initMs = await measure({ kind: 'init', input: { ...input, bars: input.bars.slice(0, n) }, options });
                const updates = [];
                for (const [from, to] of [[n, n + 1], [n + 1, n + 11]]) {
                    const roundTripMs = await measure({ kind: 'append', bars: input.bars.slice(from, to), asOf: input.asOf }), applyMs = c.lastApplyMs;
                    const r: any = c.snapshot(), part = { ...input, bars: input.bars.slice(0, to) }, expected = adapter === 'fvg' ? fairValueGaps(part) : adapter === 'ifvg' ? inverseFairValueGaps(part, options) : balancedPriceRanges(part, options);
                    if (JSON.stringify(r) !== JSON.stringify(expected))
                        throw new Error('Batch mismatch');
                    const zones = Array.isArray(r) ? r.length : r.zones.length;
                    if (!zones)
                        throw new Error('Empty derived workload');
                    updates.push({ added: to - from, roundTripMs, applyMs, zones, equal: true });
                }
                results.push({ adapter, n, initMs, updates, maxHeartbeatMs, ticks, transport: 'real browser structured clone', heartbeatScope: 'request plus settle only; snapshot/batch excluded' });
            }
            catch (e) {
                if (!String(e).includes('LIMIT'))
                    throw e;
                results.push({ adapter, n, status: 'resource-skip', reason: String(e) });
            }
            finally {
                c.terminate();
            }
        }
    return results;
}
(window as any).smoke = run().then(r => { document.querySelector('#result')!.textContent = JSON.stringify(r); return r; });
