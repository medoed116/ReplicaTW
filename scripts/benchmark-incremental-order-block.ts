import { isDeepStrictEqual } from 'node:util';
import { IncrementalOrderBlockEngine, orderBlocks } from '../src/trading-intelligence/smc';
import { orderBlockPerformanceInput, type OrderBlockScenario } from '../tests/fixtures/order-block/performance';
if (!Bun.argv[2]) {
    for (const scenario of ['ordinary', 'sticky-contact'])
        for (const count of [500, 5000, 50000]) {
            const child = Bun.spawnSync([process.execPath, import.meta.path, String(count), scenario], { stdout: 'pipe', stderr: 'inherit' });
            if (child.exitCode !== 0)
                throw new Error(`Benchmark child failed ${scenario}/${count}`);
            process.stdout.write(child.stdout);
        }
}
else {
    const count = Number(Bun.argv[2]), scenario = Bun.argv[3] as OrderBlockScenario;
    const { input, options } = orderBlockPerformanceInput(count + 11, scenario);
    let start = performance.now();
    const e = new IncrementalOrderBlockEngine({ ...input, bars: input.bars.slice(0, count) }, options), initializeMs = performance.now() - start, updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        e.append(input.bars.slice(from, to), input.asOf);
        const appendMs = performance.now() - start;
        start = performance.now();
        const result = e.snapshot(), snapshotMs = performance.now() - start;
        start = performance.now();
        const batch = orderBlocks({ ...input, bars: input.bars.slice(0, to) }, options), batchMs = performance.now() - start;
        if (!isDeepStrictEqual(result, batch))
            throw new Error('Full OB mismatch');
        if (!result.zones.length)
            throw new Error('Empty OB workload');
        const living = result.zones.filter(z => !['invalidated', 'expired'].includes(z.history.at(-1)!.state)).length;
        if (scenario === 'sticky-contact' && !living)
            throw new Error('Empty sticky workload');
        updates.push({ added: to - from, appendMs, snapshotMs, batchMs, candidates: result.candidates.length, zones: result.zones.length, breakerCandidates: result.breakerCandidates.length, events: result.events.length, living, equal: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, scenario, initializeMs, updates, scope: 'single cloud sample; isolated scenario process; full batch equality; RAM/phone not measured' }));
}
