import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { liquidity, type LiquidityStats, type LiquidityResult } from '../src/trading-intelligence/smc';
import { referenceLiquidity } from '../tests/helpers/liquidity-reference';
import { performanceInput, type Scenario } from '../tests/fixtures/liquidity/performance';
const repeats = Number(process.argv[2] ?? 3);
if (!Number.isSafeInteger(repeats) || repeats < 1)
    throw new RangeError('Invalid repeat count');
const median = (x: number[]) => x.slice().sort((a, b) => a - b)[Math.floor(x.length / 2)];
function digest(result: LiquidityResult): string {
    const hash = createHash('sha256');
    hash.update(JSON.stringify(result.parameters));
    for (const zone of result.zones)
        hash.update(JSON.stringify(zone));
    for (const event of result.events)
        hash.update(JSON.stringify(event));
    return hash.digest('hex');
}
const warm = performanceInput(500, 'ordinary');
liquidity(warm.input, warm.options);
referenceLiquidity(warm.input, warm.options);
console.log(JSON.stringify({ runtime: Bun.version, cpu: cpus()[0]?.model, repeats, warmup: 500, units: 'milliseconds', data: 'synthetic OHLC' }));
for (const scenario of ['ordinary', 'long-lived', 'mass-crossing', 'overlap'] as Scenario[])
    for (const count of [500, 5000, 50000]) {
        const { input, options } = performanceInput(count, scenario), slow: number[] = [], fast: number[] = [];
        const stats: LiquidityStats = { zones: 0, maxWatched: 0, zoneVisits: 0, groupVisits: 0, contactChecks: 0 };
        let eventCount = 0, activationCount = 0;
        for (let repeat = 0; repeat < repeats; repeat++) {
            console.error(`${scenario}/${count}/${repeat + 1}: reference`);
            let t = performance.now();
            const expected = referenceLiquidity(input, options);
            slow.push(performance.now() - t);
            console.error(`${scenario}/${count}/${repeat + 1}: indexed`);
            t = performance.now();
            const actual = liquidity(input, options, stats);
            fast.push(performance.now() - t);
            if (digest(actual) !== digest(expected))
                throw new Error(`Full history mismatch: ${scenario}/${count}/${repeat}`);
            eventCount = actual.events.length;
            activationCount = actual.zones.reduce((sum, z) => sum + z.activations.length, 0);
        }
        console.log(JSON.stringify({ scenario, count, repeats, referenceMedianMs: median(slow), indexedMedianMs: median(fast), ...stats, eventCount, activationCount, equalHistory: true }));
    }
