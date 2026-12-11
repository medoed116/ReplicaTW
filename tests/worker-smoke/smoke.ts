import { createFvgWorkerClient } from '../../src/trading-intelligence/workers/client';
import { fairValueGaps } from '../../src/trading-intelligence/smc/fvg';
async function run() { const results = []; for (const n of [500, 5000]) {
    const input = { symbol: 'SMOKE', timeframe: '1m', version: '1', tickSize: .1, asOf: 1e9, bars: Array.from({ length: n + 11 }, (_, i) => ({ time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60, closed: true, volume: 1, open: i * 3 + 1, close: i * 3 + 1, low: i * 3, high: i * 3 + 2 })) };
    const c = createFvgWorkerClient();
    let last = performance.now(), maxHeartbeatMs = 0, ticks = 0;
    const timer = setInterval(() => { const now = performance.now(); maxHeartbeatMs = Math.max(maxHeartbeatMs, now - last); last = now; ticks++; }, 2);
    try {
        let t = performance.now();
        await c.request({ kind: 'init', input: { ...input, bars: input.bars.slice(0, n) } });
        const initMs = performance.now() - t;
        const updates = [];
        for (const [from, to] of [[n, n + 1], [n + 1, n + 11]]) {
            t = performance.now();
            await c.request({ kind: 'append', bars: input.bars.slice(from, to), asOf: input.asOf });
            const roundTripMs = performance.now() - t;
            const equal = JSON.stringify(c.snapshot()) === JSON.stringify(fairValueGaps({ ...input, bars: input.bars.slice(0, to) }));
            if (!equal)
                throw new Error('Batch mismatch');
            if (c.snapshot().length === 0)
                throw new Error('Empty FVG workload');
            updates.push({ zones: c.snapshot().length, added: to - from, roundTripMs, deltaApplyMs: c.lastApplyMs, equal });
        }
        results.push({ n, transport: 'real browser module Worker / structured clone', initMs, updates, maxHeartbeatMs, ticks });
    }
    finally {
        clearInterval(timer);
        c.terminate();
    }
} return results; }
(window as any).smoke = run().then(r => { document.querySelector('#result')!.textContent = JSON.stringify(r); return r; });
