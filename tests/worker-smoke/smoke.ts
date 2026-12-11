import { dealingRanges } from '../../src/trading-intelligence/smc/dealing-range';
import { orderBlocks } from '../../src/trading-intelligence/smc/order-block';
import { orderBlockPerformanceInput } from '../fixtures/order-block/performance';
import { prices as drPrices } from '../fixtures/dealing-range/golden';
function equalValue(a: any, b: any): boolean {
    if (Object.is(a, b))
        return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
        return false;
    const ak = Object.keys(a).sort(), bk = Object.keys(b).sort();
    return ak.length === bk.length && ak.every((k, i) => k === bk[i] && equalValue(a[k], b[k]));
}
import { structure } from '../../src/trading-intelligence/smc/structure';
import { liquidity } from '../../src/trading-intelligence/smc/liquidity';
import { performanceInput } from '../fixtures/liquidity/performance';
import { atr } from '../../src/trading-intelligence/math';
import { displacement } from '../../src/trading-intelligence/smc/displacement';
import { pivots } from '../../src/trading-intelligence/smc/pivots';
import { SmcWorkerClient } from '../../src/trading-intelligence/workers/client';
import { adapterLimits } from '../../src/trading-intelligence/workers/adapters';
import { fairValueGaps } from '../../src/trading-intelligence/smc/fvg';
import { inverseFairValueGaps } from '../../src/trading-intelligence/smc/ifvg';
import { balancedPriceRanges } from '../../src/trading-intelligence/smc/bpr';
import { imbalanceInput } from '../fixtures/imbalance/performance';
async function run() {
    const results = [];
    for (const adapter of ['fvg', 'ifvg', 'bpr', 'displacement', 'pivots', 'structure', 'liquidity', 'dealing-range', 'order-block'] as const)
        for (const n of (['bpr', 'structure', 'liquidity', 'dealing-range', 'order-block'].includes(adapter) ? [65, 500, 5000] : [500, 5000])) {
            if (n + 11 > adapterLimits[adapter].history) {
                results.push({ adapter, n, status: 'resource-skip', reason: 'pilot history limit' });
                continue;
            }
            const f = imbalanceInput(n + 11, adapter === 'bpr' ? 'many-bpr' : adapter === 'ifvg' ? 'active-ifvg' : 'long-sources');
            const input = adapter === 'dealing-range' ? drPrices(Array.from({ length: n + 11 }, (_, i) => 100 + (i % 2 ? 10 : -10))) : adapter === 'order-block' ? orderBlockPerformanceInput(n + 11, 'ordinary').input : adapter === 'structure' || adapter === 'liquidity' ? performanceInput(n + 11, 'ordinary').input : (adapter === 'displacement' || adapter === 'pivots') ? { ...f.input, bars: f.input.bars.map((b, i) => { const o = 100 + (i % 2 ? 5 : -5), c = o + (i % 2 ? 2 : -2); return { ...b, open: o, close: c, high: Math.max(o, c) + .1, low: Math.min(o, c) - .1 }; }) } : f.input;
            const options: any = adapter === 'dealing-range' ? { left: 1, right: 1 } : adapter === 'order-block' ? orderBlockPerformanceInput(n + 11, 'ordinary').options : adapter === 'structure' ? { pivot: { left: 1, right: 1, scale: 'swing', equalPolicy: 'reject' }, structure: { changeLevel: 'protected' } } : adapter === 'liquidity' ? performanceInput(n + 11, 'ordinary').options : adapter === 'fvg' ? undefined : adapter === 'displacement' ? { period: 3, bodyRatio: .1, atrMultiple: .1 } : adapter === 'pivots' ? { left: 1, right: 1, scale: 'swing', equalPolicy: 'reject' } : f[adapter];
            const c = new SmcWorkerClient(new Worker(new URL('../../src/trading-intelligence/workers/fvg.worker.ts', import.meta.url), { type: 'module' }), 10000, adapter);
            let maxHeartbeatMs = 0, ticks = 0;
            async function measure(command: any) {
                let last = performance.now();
                const timer = setInterval(() => { const now = performance.now(); maxHeartbeatMs = Math.max(maxHeartbeatMs, now - last); last = now; ticks++; }, 2);
                const t = performance.now();
                try {
                    await c.request(command);
                    const elapsed = performance.now() - t;
                    await new Promise(r => setTimeout(r, 4));
                    return elapsed;
                }
                finally {
                    clearInterval(timer);
                }
            }
            try {
                const initMs = await measure({ kind: 'init', input: { ...input, bars: input.bars.slice(0, n) }, options });
                const updates = [];
                for (const [from, to] of [[n, n + 1], [n + 1, n + 11]]) {
                    const roundTripMs = await measure({ kind: 'append', bars: input.bars.slice(from, to), asOf: input.asOf }), applyMs = c.lastApplyMs;
                    const r: any = c.snapshot(), part = { ...input, bars: input.bars.slice(0, to) }, expected = adapter === 'dealing-range' ? dealingRanges(part, options) : adapter === 'order-block' ? orderBlocks(part, options) : adapter === 'structure' ? structure(part, options.pivot, options.structure) : adapter === 'liquidity' ? liquidity(part, options) : adapter === 'displacement' ? { atr: atr(part.bars, options.period), impulses: displacement(part, options) } : adapter === 'pivots' ? pivots(part, options) : adapter === 'fvg' ? fairValueGaps(part) : adapter === 'ifvg' ? inverseFairValueGaps(part, options) : balancedPriceRanges(part, options);
                    if (!equalValue(r, expected))
                        throw new Error('Batch mismatch ' + adapter + ' ' + n);
                    const zones = adapter === 'dealing-range' ? r.ranges.length : adapter === 'order-block' ? r.candidates.length : adapter === 'structure' ? r.events.length : Array.isArray(r) ? r.length : adapter === 'displacement' ? r.impulses.length : r.zones.length;
                    if (!zones)
                        throw new Error('Empty derived workload');
                    updates.push({ added: to - from, roundTripMs, applyMs, zones, atrPoints: adapter === 'displacement' ? r.atr.length : undefined, preliminary: adapter === 'pivots' ? r.filter((p: any) => p.status === 'preliminary').length : undefined, equal: true });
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
