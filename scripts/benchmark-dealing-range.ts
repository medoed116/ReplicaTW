import { cpus } from 'node:os';
import { dealingRanges } from '../src/trading-intelligence/smc/dealing-range';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
// Простой детерминированный сквозной замер; Pivot Engine включён в таймер.
console.log(JSON.stringify({ runtime: Bun.version, cpu: cpus()[0]?.model, scope: 'full dealingRanges including pivots', repeats: 3, units: 'ms', limit: 'cloud process, not smartphone performance or isolated memory' }));
for (const count of [500, 5000, 50000]) {
    let seed = 91, price = 150;
    const input: SmcInput = { symbol: 'DR-BENCH', timeframe: '1m', version: '9-v1', tickSize: .01, asOf: count * 60, bars: Array.from({ length: count }, (_, i) => {
            const open = price;
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            price += (seed % 101 - 50) / 20;
            return { open, close: price, high: Math.max(open, price) + .11 + (i % 17) * .013, low: Math.min(open, price) - .17 - (i % 13) * .017, volume: 1, time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60, closed: true };
        }) };
    const times: number[] = [];
    let quantities = { pivots: 0, ranges: 0, events: 0, observations: 0 };
    for (let repeat = 0; repeat < 3; repeat++) {
        const start = performance.now(), result = dealingRanges(input);
        times.push(performance.now() - start);
        quantities = { pivots: result.confirmedPivots.length, ranges: result.ranges.length, events: result.events.length, observations: result.observations.length };
    }
    if (quantities.ranges < count * .01) throw new Error('Empty dealing-range benchmark workload');
    console.log(JSON.stringify({ count, times, medianMs: times.slice().sort((a, b) => a - b)[1], ...quantities }));
}
