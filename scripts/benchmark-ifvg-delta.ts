import { isDeepStrictEqual } from 'node:util';
import { IncrementalIfvgEngine, IfvgDeltaConsumer, inverseFairValueGaps } from '../src/trading-intelligence/smc';
import { imbalanceInput } from '../tests/fixtures/imbalance/performance';
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
if (!Bun.argv[2]) {
    for (const scenario of ['ordinary', 'constant-contact'])
        for (const count of [500, 5000, 50000]) {
            const child = Bun.spawnSync([process.execPath, import.meta.path, String(count), scenario], { stdout: 'pipe', stderr: 'inherit' });
            if (child.exitCode !== 0)
                throw new Error(`Benchmark failed ${scenario}/${count}`);
            process.stdout.write(child.stdout);
        }
}
else {
    const count = Number(Bun.argv[2]), scenario = Bun.argv[3] as 'ordinary' | 'constant-contact', x = imbalanceInput(count + 11, scenario), input = x.input;
    let start = performance.now();
    const e = new IncrementalIfvgEngine({ ...input, bars: input.bars.slice(0, count) }, x.ifvg), initializeMs = performance.now() - start, session = e.openDeltaSession();
    start = performance.now();
    let initial: ReturnType<typeof session.synchronize> | undefined = session.synchronize();
    const initialSyncMs = performance.now() - start;
    start = performance.now();
    const c = new IfvgDeltaConsumer(initial), initialApplyMs = performance.now() - start, initialBytes = bytes(initial);
    initial = undefined;
    Bun.gc(true);
    const updates = [];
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
        if (!isDeepStrictEqual(c.snapshot(), full) || !isDeepStrictEqual(full, inverseFairValueGaps({ ...input, bars: input.bars.slice(0, to) }, x.ifvg)))
            throw new Error('Full IFVG delta mismatch');
        if (scenario === 'constant-contact' && full.zones.length < count * .3)
            throw new Error('Empty contact workload');
        updates.push({ added: to - from, appendMs, deltaExtractMs, deltaApplyMs, snapshotMs, deltaBytes: bytes(delta), snapshotBytes: bytes(full), changes: delta.changes.length, sources: full.sourceFvgs.length, candidates: full.candidates.length, zones: full.zones.length, equal: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, scenario, initializeMs, initialSyncMs, initialApplyMs, initialBytes, updates, scope: 'single cloud sample; isolated scenario process; GC after initial payload measurement; callback cloning included in append; RAM/phone not measured' }));
}
