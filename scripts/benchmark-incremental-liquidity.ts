import { isDeepStrictEqual } from 'node:util';
import { IncrementalLiquidityEngine, liquidity } from '../src/trading-intelligence/smc';
import { performanceInput, type Scenario } from '../tests/fixtures/liquidity/performance';
if (!Bun.argv[2]) {
    for (const scenario of ['ordinary', 'long-lived'])
        for (const count of [500, 5000, 50000]) {
            const child = Bun.spawnSync([process.execPath, import.meta.path, String(count), scenario], { stdout: 'pipe', stderr: 'inherit' });
            if (child.exitCode !== 0)
                throw new Error(`Benchmark child failed ${scenario}/${count}`);
            process.stdout.write(child.stdout);
        }
}
else {
    const count = Number(Bun.argv[2]), scenario = Bun.argv[3] as Scenario;
    const { input, options } = performanceInput(count + 11, scenario);
    let start = performance.now();
    const e = new IncrementalLiquidityEngine({ ...input, bars: input.bars.slice(0, count) }, options), initializeMs = performance.now() - start, updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        e.append(input.bars.slice(from, to), input.asOf);
        const appendMs = performance.now() - start;
        start = performance.now();
        const result = e.snapshot(), snapshotMs = performance.now() - start;
        start = performance.now();
        const batch = liquidity({ ...input, bars: input.bars.slice(0, to) }, options), batchMs = performance.now() - start;
        if (!isDeepStrictEqual(result, batch))
            throw new Error('Full liquidity mismatch');
        if (result.zones.length < count * .2)
            throw new Error('Insufficient pivot load');
        const living = result.zones.filter(z => !['expired', 'invalidated'].includes(z.history.at(-1)!.state)).length;
        if (scenario === 'long-lived' && living < count * .2)
            throw new Error('Insufficient long-lived load');
        updates.push({ added: to - from, appendMs, snapshotMs, batchMs, zones: result.zones.length, events: result.events.length, living, equal: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, scenario, count, initializeMs, updates, scope: 'single cloud sample; isolated scenario process; full batch equality; RAM/phone not measured' }));
}
