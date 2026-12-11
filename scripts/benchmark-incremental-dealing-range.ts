import { isDeepStrictEqual } from 'node:util';
import { IncrementalDealingRangeEngine, dealingRanges } from '../src/trading-intelligence/smc';
import { prices } from '../tests/fixtures/dealing-range/golden';
for (const count of [500, 5000, 50000]) {
    const input = prices(Array.from({ length: count + 11 }, (_, i) => 100 + 10 * Math.sin(i * .6) + 5 * Math.sin(i * .073))), options = { left: 2, right: 3 };
    let start = performance.now();
    const e = new IncrementalDealingRangeEngine({ ...input, bars: input.bars.slice(0, count) }, options), initializeMs = performance.now() - start, updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        e.append(input.bars.slice(from, to), input.asOf);
        const appendMs = performance.now() - start;
        start = performance.now();
        const result = e.snapshot(), snapshotMs = performance.now() - start;
        start = performance.now();
        const batch = dealingRanges({ ...input, bars: input.bars.slice(0, to) }, options), batchMs = performance.now() - start;
        if (!isDeepStrictEqual(result, batch))
            throw new Error('Full dealing range mismatch');
        if (result.ranges.length < count * .05 || !result.observations.length)
            throw new Error('Empty range load');
        updates.push({ added: to - from, appendMs, snapshotMs, batchMs, ranges: result.ranges.length, events: result.events.length, observations: result.observations.length, equal: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, initializeMs, updates, scope: 'single cloud sample; full batch comparison; RAM/phone not measured' }));
}
