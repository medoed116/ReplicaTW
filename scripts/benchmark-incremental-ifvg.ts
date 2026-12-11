import { isDeepStrictEqual } from 'node:util';
import { IncrementalIfvgEngine, inverseFairValueGaps } from '../src/trading-intelligence/smc';
import { imbalanceInput } from '../tests/fixtures/imbalance/performance';
console.log(JSON.stringify({ runtime: Bun.version, scope: 'single cloud sample; no displacement; append versus snapshot separately; RAM not isolated' }));
for (const scenario of ['ordinary', 'constant-contact', 'many-bpr'] as const)
    for (const count of scenario === 'many-bpr' ? [5000] : [500, 5000, 50000]) {
        const x = imbalanceInput(count + 11, scenario), input = x.input, base = { ...input, bars: input.bars.slice(0, count) };
        let start = performance.now();
        const e = new IncrementalIfvgEngine(base), initializeMs = performance.now() - start, updates = [];
        for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
            start = performance.now();
            e.append(input.bars.slice(from, to), input.asOf);
            const coreMs = performance.now() - start;
            start = performance.now();
            const result = e.snapshot(), snapshotMs = performance.now() - start;
            start = performance.now();
            const batch = inverseFairValueGaps({ ...input, bars: input.bars.slice(0, to) }), batchMs = performance.now() - start;
            if (!isDeepStrictEqual(result, batch))
                throw new Error('Full IFVG mismatch');
            if (scenario === 'constant-contact' && result.zones.length < count * .3)
                throw new Error('Empty stress scenario');
            updates.push({ added: to - from, coreMs, snapshotMs, batchMs, sources: result.sourceFvgs.length, candidates: result.candidates.length, zones: result.zones.length });
        }
        console.log(JSON.stringify({ scenario, count, initializeMs, updates, comparison: 'complete batch result equal; reference not rerun on 50000' }));
    }
