import { isDeepStrictEqual } from 'node:util';
import { IncrementalBprEngine, BprDeltaConsumer, balancedPriceRanges } from '../src/trading-intelligence/smc';
import { imbalanceInput } from '../tests/fixtures/imbalance/performance';
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
if (!Bun.argv[2]) {
    for (const scenario of ['ordinary', 'many-bpr'])
        for (const count of scenario === 'ordinary' ? [500, 5000, 50000] : [500, 5000]) {
            const child = Bun.spawnSync([process.execPath, import.meta.path, String(count), scenario], { stdout: 'pipe', stderr: 'inherit' });
            if (child.exitCode !== 0) {
                console.log(JSON.stringify({ count, scenario, status: 'failed', exitCode: child.exitCode, signal: child.signalCode, scope: 'Child failed; no equality or timing claim' }));
                continue;
            }
            process.stdout.write(child.stdout);
        }
}
else {
    const count = Number(Bun.argv[2]), scenario = Bun.argv[3] as 'ordinary' | 'many-bpr', x = imbalanceInput(count + 11, scenario), input = x.input;
    let start = performance.now();
    const e = new IncrementalBprEngine({ ...input, bars: input.bars.slice(0, count) }, x.bpr), initializeMs = performance.now() - start, session = e.openDeltaSession();
    start = performance.now();
    let initial: ReturnType<typeof session.synchronize> | undefined = session.synchronize();
    const initialSyncMs = performance.now() - start;
    start = performance.now();
    const c = new BprDeltaConsumer(initial), initialApplyMs = performance.now() - start, initialBytes = bytes(initial);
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
        const restored = c.snapshot();
        if (!isDeepStrictEqual(restored, full) || !isDeepStrictEqual(full, balancedPriceRanges({ ...input, bars: input.bars.slice(0, to) }, x.bpr)))
            throw new Error('Full BPR delta mismatch');
        const events = new Map(restored.events.map(e => [e.id, e]));
        for (const z of restored.zones)
            for (const e of z.history)
                if (events.get(e.id) !== e)
                    throw new Error('Alias mismatch');
        if (scenario === 'many-bpr' && full.zones.length < count * .7)
            throw new Error('Empty pair workload');
        updates.push({ added: to - from, appendMs, deltaExtractMs, deltaApplyMs, snapshotMs, deltaBytes: bytes(delta), snapshotBytes: bytes(full), changes: delta.changes.length, eventsSent: delta.changes.filter(c => c.kind === 'event').length, zones: full.zones.length, events: full.events.length, equal: true, aliases: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, scenario, status: 'success', initializeMs, initialSyncMs, initialApplyMs, initialBytes, updates, scope: 'single cloud sample; isolated process; GC after initial payload measurement; callback copy in append; RAM/phone not measured' }));
}
