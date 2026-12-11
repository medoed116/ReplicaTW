import { isDeepStrictEqual } from 'node:util';
import { IncrementalDisplacementEngine, DisplacementDeltaConsumer, displacement } from '../src/trading-intelligence/smc';
import { atr } from '../src/trading-intelligence/math';
import { imbalanceInput } from '../tests/fixtures/imbalance/performance';
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
for (const count of [500, 5000, 50000]) {
    const raw = imbalanceInput(count + 11, 'ordinary').input, input = { ...raw, bars: raw.bars.map((b, i) => { const open = 100 + Math.sin(i * .1) * 5, close = open + (i % 2 ? 2 : -2); return { ...b, open, high: Math.max(open, close) + .25, low: Math.min(open, close) - .25, close }; }) }, p = { period: 14, bodyRatio: .7, atrMultiple: .3 };
    let start = performance.now();
    const e = new IncrementalDisplacementEngine({ ...input, bars: input.bars.slice(0, count) }, p), initializeMs = performance.now() - start, s = e.openDeltaSession();
    start = performance.now();
    let initial: ReturnType<typeof s.synchronize> | undefined = s.synchronize();
    const initialSyncMs = performance.now() - start;
    start = performance.now();
    const c = new DisplacementDeltaConsumer(initial), initialApplyMs = performance.now() - start, initialBytes = bytes(initial);
    initial = undefined;
    Bun.gc(true);
    const updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        e.append(input.bars.slice(from, to), input.asOf);
        const appendMs = performance.now() - start;
        start = performance.now();
        const delta = s.read(), deltaExtractMs = performance.now() - start;
        start = performance.now();
        c.apply(delta);
        const deltaApplyMs = performance.now() - start;
        start = performance.now();
        const full = e.snapshot(), snapshotMs = performance.now() - start;
        const part = { ...input, bars: input.bars.slice(0, to) };
        if (!isDeepStrictEqual(c.snapshot(), full) || !isDeepStrictEqual(full, { atr: atr(part.bars, p.period), impulses: displacement(part, p) }))
            throw new Error('Full displacement delta mismatch');
        const atrPoints = delta.changes.filter(c => c.kind === 'atr').length, impulses = delta.changes.filter(c => c.kind === 'impulse').length;
        if (!atrPoints || !impulses)
            throw new Error('Empty workload');
        updates.push({ added: to - from, appendMs, deltaExtractMs, deltaApplyMs, snapshotMs, deltaBytes: bytes(delta), snapshotBytes: bytes(full), atrPoints, impulses, equal: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, initializeMs, initialSyncMs, initialApplyMs, initialBytes, updates, scope: 'single cloud sample; period14; GC after initial payload measurement; cloning included in append; RAM/phone not measured' }));
}
