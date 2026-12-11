import { isDeepStrictEqual } from 'node:util';
import { IncrementalFvgEngine, FvgDeltaConsumer, fairValueGaps } from '../src/trading-intelligence/smc';
import { imbalanceInput } from '../tests/fixtures/imbalance/performance';
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
for (const count of [500, 5000, 50000]) {
    const input = imbalanceInput(count + 11, 'ordinary').input;
    let start = performance.now();
    const e = new IncrementalFvgEngine({ ...input, bars: input.bars.slice(0, count) }), initializeMs = performance.now() - start;
    const session = e.openDeltaSession();
    start = performance.now();
    const initial = session.synchronize(), initialSyncMs = performance.now() - start;
    start = performance.now();
    const c = new FvgDeltaConsumer(initial), initialApplyMs = performance.now() - start;
    const initialBytes = bytes(initial), updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        e.append(input.bars.slice(from, to), input.asOf);
        const appendMs = performance.now() - start;
        start = performance.now();
        const delta = session.read(), deltaExtractMs = performance.now() - start;
        start = performance.now();
        c.apply(delta);
        const deltaApplyMs = performance.now() - start;
        start = performance.now();
        const full = e.snapshot(), snapshotMs = performance.now() - start;
        const restored = c.snapshot();
        if (!isDeepStrictEqual(restored, full) || !isDeepStrictEqual(restored, fairValueGaps({ ...input, bars: input.bars.slice(0, to) })))
            throw new Error('Full delta mismatch');
        updates.push({ added: to - from, appendMs, deltaExtractMs, deltaApplyMs, snapshotMs, deltaBytes: bytes(delta), snapshotBytes: bytes(full), changes: delta.changes.length, zones: full.length, equal: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, initializeMs, initialSyncMs, initialApplyMs, initialBytes, updates, scope: 'single cloud sample; callback capture/copy included in append; initial vs steady-state separated; RAM/phone not measured' }));
}
