import { isDeepStrictEqual } from 'node:util';
import { IncrementalBprEngine, balancedPriceRanges } from '../src/trading-intelligence/smc';
import { imbalanceInput } from '../tests/fixtures/imbalance/performance';
console.log(JSON.stringify({ runtime: Bun.version, scope: 'single cloud sample; no displacement; append versus snapshot separately; RAM not isolated' }));
for (const scenario of ['ordinary', 'many-bpr'] as const)
    for (const count of [500, 5000]) {
        const x = imbalanceInput(count + 11, scenario), input = x.input, base = { ...input, bars: input.bars.slice(0, count) };
        let start = performance.now();
        const e = new IncrementalBprEngine(base, x.bpr), initializeMs = performance.now() - start, updates = [];
        for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
            start = performance.now();
            e.append(input.bars.slice(from, to), input.asOf);
            const coreMs = performance.now() - start;
            start = performance.now();
            const result = e.snapshot(), snapshotMs = performance.now() - start;
            start = performance.now();
            const batch = balancedPriceRanges({ ...input, bars: input.bars.slice(0, to) }, x.bpr), batchMs = performance.now() - start;
            if (!isDeepStrictEqual(result, batch))
                throw new Error('Full BPR mismatch');
            if (scenario === 'many-bpr' && result.zones.length < count * .7)
                throw new Error('Empty stress scenario');
            updates.push({ added: to - from, coreMs, snapshotMs, batchMs, sources: result.sourceFvgs.length, zones: result.zones.length });
        }
        console.log(JSON.stringify({ scenario, count, initializeMs, updates, comparison: 'complete batch result equal; small full batch comparison' }));
    }
