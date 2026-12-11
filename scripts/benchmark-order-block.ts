import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { orderBlocks, prepareOrderBlocks, replayOrderBlocks } from '../src/trading-intelligence/smc';
import type { OrderBlockResult, OrderBlockStats } from '../src/trading-intelligence/smc/order-block-types';
import { referenceOrderBlocks } from '../tests/helpers/order-block-reference';
import { orderBlockPerformanceInput, orderBlockScenarios, type OrderBlockScenario } from '../tests/fixtures/order-block/performance';
// bun scripts/benchmark-order-block.ts 3 [500,5000,50000] [ordinary,long-lived,...]
const repeats = Number(process.argv[2] ?? 3);
if (!Number.isSafeInteger(repeats) || repeats < 1)
    throw new RangeError('Invalid repeat count');
const sizes = (process.argv[3] ?? '500,5000,50000').split(',').map(Number);
if (!sizes.length || sizes.some(n => !Number.isSafeInteger(n) || n < 1))
    throw new RangeError('Invalid sizes');
const scenarios = (process.argv[4]?.split(',') ?? [...orderBlockScenarios]) as OrderBlockScenario[];
if (!scenarios.length || scenarios.some(s => !orderBlockScenarios.includes(s)))
    throw new RangeError('Invalid scenarios');
const median = (values: number[]) => {
    const sorted = values.slice().sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
/** Полные метаданные и все истории, без огромной общей JSON-строки. */
function digest(result: OrderBlockResult): string {
    const hash = createHash('sha256');
    hash.update(JSON.stringify({ symbol: result.symbol, timeframe: result.timeframe, version: result.version,
        tickSize: result.tickSize, parameters: result.parameters }));
    for (const name of ['candidates', 'zones', 'breakerCandidates', 'events'] as const) {
        hash.update(name);
        for (const item of result[name]) {
            hash.update(JSON.stringify(item));
            hash.update('\n');
        }
    }
    return hash.digest('hex');
}
const warm = orderBlockPerformanceInput(500, 'ordinary');
const preparedWarm = prepareOrderBlocks(warm.input, warm.options);
replayOrderBlocks(preparedWarm);
referenceOrderBlocks(preparedWarm);
orderBlocks(warm.input, warm.options);
console.log(JSON.stringify({ runtime: Bun.version, cpu: cpus()[0]?.model, repeats, warmup: 500,
    units: 'milliseconds', data: 'synthetic OHLC', sizes, scenarios,
    memoryLimit: 'Sampled process RSS/heap include dependencies, input, results, reference and GC; not isolated engine peak or smartphone memory.' }));
for (const scenario of scenarios)
    for (const count of sizes) {
        const { input, options } = orderBlockPerformanceInput(count, scenario);
        const dependencies: number[] = [], own: number[] = [], total: number[] = [], reference: number[] = [], heapOwnDelta: number[] = [];
        let rssObservedMaxBytes = 0, heapUsedObservedMaxBytes = 0;
        const sampleMemory = () => {
            const sample = process.memoryUsage();
            rssObservedMaxBytes = Math.max(rssObservedMaxBytes, sample.rss);
            heapUsedObservedMaxBytes = Math.max(heapUsedObservedMaxBytes, sample.heapUsed);
            return sample;
        };
        const stats: OrderBlockStats = { candidates: 0, zones: 0, zoneVisits: 0, maxWatched: 0 };
        let candidates = 0, zones = 0, breakerCandidates = 0, events = 0;
        let structureEvents = 0, impulses = 0, fvgs = 0, sweeps = 0;
        for (let repeat = 0; repeat < repeats; repeat++) {
            console.error(`${scenario}/${count}/${repeat + 1}: prepare`);
            sampleMemory();
            let start = performance.now();
            const prepared = prepareOrderBlocks(input, options);
            dependencies.push(performance.now() - start);
            const beforeOwn = sampleMemory();
            start = performance.now();
            const actual = replayOrderBlocks(prepared, stats);
            own.push(performance.now() - start);
            const afterOwn = sampleMemory();
            heapOwnDelta.push(afterOwn.heapUsed - beforeOwn.heapUsed);
            console.error(`${scenario}/${count}/${repeat + 1}: reference`);
            start = performance.now();
            const expected = referenceOrderBlocks(prepared);
            reference.push(performance.now() - start);
            sampleMemory();
            const expectedHash = digest(expected);
            if (digest(actual) !== expectedHash)
                throw new Error(`Full history mismatch: ${scenario}/${count}/${repeat}`);
            console.error(`${scenario}/${count}/${repeat + 1}: end-to-end`);
            start = performance.now();
            const endToEnd = orderBlocks(input, options);
            total.push(performance.now() - start);
            sampleMemory();
            if (digest(endToEnd) !== expectedHash)
                throw new Error(`End-to-end mismatch: ${scenario}/${count}/${repeat}`);
            candidates = actual.candidates.length;
            zones = actual.zones.length;
            breakerCandidates = actual.breakerCandidates.length;
            events = actual.events.length;
            structureEvents = prepared.structures.length;
            impulses = prepared.impulses.length;
            fvgs = prepared.fvgs.length;
            sweeps = prepared.sweeps.length;
        }
        console.log(JSON.stringify({ scenario, count, repeats,
            dependenciesMedianMs: median(dependencies), ownMedianMs: median(own), endToEndMedianMs: median(total), referenceMedianMs: median(reference),
            structureEvents, impulses, fvgs, sweeps, candidates, zones, breakerCandidates, events,
            zoneVisits: stats.zoneVisits, maxWatched: stats.maxWatched,
            rssObservedMaxBytes, heapUsedObservedMaxBytes, heapOwnDeltaMedianBytes: median(heapOwnDelta), equalHistory: true }));
    }
