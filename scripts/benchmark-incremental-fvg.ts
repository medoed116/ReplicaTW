import { isDeepStrictEqual } from 'node:util';
import { IncrementalFvgEngine, fairValueGaps } from '../src/trading-intelligence/smc';
import { imbalanceInput } from '../tests/fixtures/imbalance/performance';
console.log(JSON.stringify({ runtime: Bun.version, scope: 'single cloud sample, no displacement, core update separate from snapshot; no isolated RAM' }));
for (const count of [500, 5000, 50000]) {
    const input = imbalanceInput(count + 11, 'ordinary').input, base = { ...input, bars: input.bars.slice(0, count) };
    let start = performance.now();
    const engine = new IncrementalFvgEngine(base);
    const initializeMs = performance.now() - start;
    const updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        engine.append(input.bars.slice(from, to), input.asOf);
        const coreMs = performance.now() - start;
        start = performance.now();
        const snapshot = engine.snapshot(), snapshotMs = performance.now() - start;
        start = performance.now();
        const batch = fairValueGaps({ ...input, bars: input.bars.slice(0, to) }), batchMs = performance.now() - start;
        if (!isDeepStrictEqual(snapshot, batch))
            throw new Error('Incremental mismatch');
        updates.push({ added: to - from, coreMs, snapshotMs, batchMs, zones: snapshot.length });
    }
    console.log(JSON.stringify({ count, initializeMs, updates, comparison: 'full batch objects equal; no reference rerun at50000' }));
}
