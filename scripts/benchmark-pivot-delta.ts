import { isDeepStrictEqual } from 'node:util';
import { IncrementalPivotEngine, PivotDeltaConsumer, pivots } from '../src/trading-intelligence/smc';
import { candles } from '../tests/fixtures/ifvg/golden';
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
for (const count of [500, 5000, 50000]) {
    const input = candles(Array.from({ length: count + 11 }, (_, i) => { const p = 100 + (i % 2) * 2; return [p, p + .2, p - .2, p]; })), o = { left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const };
    let start = performance.now();
    const e = new IncrementalPivotEngine({ ...input, bars: input.bars.slice(0, count) }, o), initializeMs = performance.now() - start, s = e.openDeltaSession();
    start = performance.now();
    let initial: ReturnType<typeof s.synchronize> | undefined = s.synchronize();
    const initialSyncMs = performance.now() - start;
    start = performance.now();
    const c = new PivotDeltaConsumer(initial), initialApplyMs = performance.now() - start, initialBytes = bytes(initial);
    initial = undefined;
    Bun.gc(true);
    const updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        e.append(input.bars.slice(from, to), input.asOf);
        const appendMs = performance.now() - start;
        start = performance.now();
        const d = s.read(), deltaExtractMs = performance.now() - start;
        start = performance.now();
        c.apply(d);
        const deltaApplyMs = performance.now() - start;
        start = performance.now();
        const full = e.snapshot(), snapshotMs = performance.now() - start;
        if (!isDeepStrictEqual(c.snapshot(), full) || !isDeepStrictEqual(full, pivots({ ...input, bars: input.bars.slice(0, to) }, o)))
            throw new Error('Full pivot delta mismatch');
        const confirmed = d.changes.filter(c => c.kind === 'confirmed').length, tail = d.changes.filter(c => c.kind === 'preliminary');
        if (!confirmed || !tail.length || !tail.some(c => c.kind === 'preliminary' && c.pivots.length))
            throw new Error('Empty confirmed/preliminary workload');
        updates.push({ added: to - from, appendMs, deltaExtractMs, deltaApplyMs, snapshotMs, deltaBytes: bytes(d), snapshotBytes: bytes(full), confirmed, tailReplacements: tail.length, tailPivots: tail.reduce((n, c) => n + (c.kind === 'preliminary' ? c.pivots.length : 0), 0), equal: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, initializeMs, initialSyncMs, initialApplyMs, initialBytes, updates, scope: 'single cloud sample; alternating high/low; GC after initial payload measurement; cloning in append; RAM/phone not measured' }));
}
