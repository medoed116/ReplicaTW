import { cpus } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { createMtfTimeline, synchronizeTimeframes } from '../src/trading-intelligence/smc/multi-timeframe';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
import { referenceMtf } from '../tests/helpers/multi-timeframe-reference';
console.log(JSON.stringify({ runtime: Bun.version, cpu: cpus()[0]?.model, scope: 'synchronizeTimeframes including validation, precomputed HTF timeline', units: 'ms', repeats: 3, limits: 'cloud, no isolated memory, not smartphone' }));
for (const count of [500, 5000, 50000]) {
    const base = { symbol: 'MTF-BENCH', version: '10-v1', tickSize: .01, asOf: count * 60 + 1000 };
    const ltf: SmcInput = { ...base, timeframe: 'LTF', bars: Array.from({ length: count }, (_, i) => ({ time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60 + i % 7 * 5, closed: true, open: 100, high: 102, low: 99, close: 101, volume: 1 })) };
    const htf: SmcInput = { ...base, timeframe: 'HTF', bars: Array.from({ length: Math.ceil(count / 10) }, (_, i) => ({ time: i * 600, closeTime: (i + 1) * 600, availableAt: (i + 1) * 600 + i % 5 * 20, closed: true, open: 200 + i % 11, high: 205 + i % 11, low: 195 + i % 11, close: 202 + i % 11, volume: 2 })) };
    const timeline = createMtfTimeline(htf, { key: 'benchmark-state', calculator: 'manual-HTF-state', parameters: { fixture: 'v1' } }, htf.bars.map((b, index) => ({ id: `state-${index}`, index, confirmedAt: b.closeTime, availableAt: b.availableAt })), e => ({ bias: e.index % 2 ? 'up' : 'down' }));
    const times: number[] = [];
    let known = 0, updates = 0, compared = false;
    for (let repeat = 0; repeat < 3; repeat++) {
        const start = performance.now(), result = synchronizeTimeframes(ltf, htf, timeline);
        times.push(performance.now() - start);
        known = result.decisions.filter(d => d.status === 'known').length;
        updates = result.decisions.reduce((n, d) => n + d.updates.length, 0);
        if (repeat === 0 && count <= 5000) {
            if (!isDeepStrictEqual(result, referenceMtf(ltf, htf, timeline)))
                throw new Error('Full reference mismatch');
            compared = true;
        }
        if (result.decisions.length !== count || updates < timeline.records.length * .8)
            throw new Error('Empty MTF workload');
    }
    console.log(JSON.stringify({ count, htfBars: htf.bars.length, times, medianMs: times.slice().sort((a, b) => a - b)[1], known, updates, reference: compared ? 'full objects equal' : 'not run at 50000 (resource policy)' }));
}
