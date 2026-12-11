import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fairValueGaps } from '../src/trading-intelligence/smc/fvg';
import { inverseFairValueGaps } from '../src/trading-intelligence/smc/ifvg';
import { balancedPriceRanges } from '../src/trading-intelligence/smc/bpr';
import { imbalanceInput, imbalanceScenarios, type ImbalanceScenario } from '../tests/fixtures/imbalance/performance';
// bun scripts/benchmark-imbalance.ts [sizes] [scenarios] [repeats=1] [referenceMax=5000]
// Каждый engine/repeat/reference — отдельный процесс; stdout является JSONL.
function digest(value: unknown): string {
    const hash = createHash('sha256');
    function walk(v: any): void {
        if (Array.isArray(v)) {
            hash.update('[');
            for (let i = 0; i < v.length; i++) {
                if (i)
                    hash.update(',');
                walk(v[i]);
            }
            hash.update(']');
        }
        else if (v !== null && typeof v === 'object') {
            hash.update('{');
            let comma = false;
            for (const k of Object.keys(v).sort())
                if (v[k] !== undefined) {
                    if (comma)
                        hash.update(',');
                    comma = true;
                    hash.update(JSON.stringify(k) + ':');
                    walk(v[k]);
                }
            hash.update('}');
        }
        else
            hash.update(JSON.stringify(v) ?? 'null');
    }
    walk(value);
    return hash.digest('hex');
}
function inventory(value: unknown) {
    const seen = new WeakSet<object>();
    let objects = 0, arrays = 0, idOccurrences = 0, idUtf8Bytes = 0;
    function walk(v: any): void { if (v === null || typeof v !== 'object' || seen.has(v))
        return; seen.add(v); objects++; if (Array.isArray(v)) {
        arrays++;
        for (const x of v)
            walk(x);
    }
    else
        for (const [key, x] of Object.entries(v)) {
            if (/id$/i.test(key) && typeof x === 'string') {
                idOccurrences++;
                idUtf8Bytes += Buffer.byteLength(x);
            }
            walk(x);
        } }
    walk(value);
    return { objects, arrays, idOccurrences, idUtf8Bytes, idBytesMeaning: 'UTF-8 logical ID field occurrences across unique objects; not physical JS string allocation or deduplicated string storage' };
}
function counts(result: any, engine: string) {
    const f = engine === 'fvg' ? result : result.sourceFvgs;
    const fvgevents = f.reduce((n: number, z: any) => n + z.transitions.length, 0);
    return { sourceFvgs: f.length, candidates: result.candidates?.length ?? 0, ifvgZones: engine === 'ifvg' ? result.zones.length : 0, bprZones: engine === 'bpr' ? result.zones.length : 0,
        events: engine === 'fvg' ? fvgevents : engine === 'bpr' ? result.events.length : [...result.observations, ...result.candidates, ...result.zones].reduce((n: number, z: any) => n + z.history.length, 0), sourceEvents: fvgevents,
        liveSourcesAtEnd: f.filter((z: any) => !['filled', 'invalidated'].includes(z.transitions.at(-1).state)).length,
        liveIfvgAtEnd: engine === 'ifvg' ? result.zones.filter((z: any) => !['invalidated', 'expired'].includes(z.history.at(-1).state)).length : 0,
        fullIfvgAtEnd: engine === 'ifvg' ? result.zones.filter((z: any) => z.history.at(-1).state === 'full').length : 0 };
}
if (process.argv[2] === '--child') {
    const [, , , engine, mode, scenario, countText] = process.argv;
    const count = Number(countText);
    Bun.gc(true);
    const baseline = process.memoryUsage();
    const data = imbalanceInput(count, scenario as ImbalanceScenario);
    Bun.gc(true);
    const afterInput = process.memoryUsage();
    let calculate: () => unknown;
    if (mode === 'reference') {
        if (engine === 'fvg') {
            const { referenceFvg } = await import('../tests/helpers/fvg-reference');
            calculate = () => referenceFvg(data.input);
        }
        else if (engine === 'ifvg') {
            const { referenceIfvg } = await import('../tests/helpers/ifvg-reference');
            calculate = () => referenceIfvg(data.input, data.ifvg);
        }
        else {
            const { referenceBpr } = await import('../tests/helpers/bpr-reference');
            calculate = () => referenceBpr(data.input, data.bpr);
        }
    }
    else
        calculate = engine === 'fvg' ? () => fairValueGaps(data.input) : engine === 'ifvg' ? () => inverseFairValueGaps(data.input, data.ifvg) : () => balancedPriceRanges(data.input, data.bpr);
    const start = performance.now(), result = calculate(), elapsedMs = performance.now() - start;
    const afterCalculation = process.memoryUsage();
    Bun.gc(true);
    const retained = process.memoryUsage();
    const quantities = counts(result, engine);
    console.error(`calculation complete ${scenario}/${count}/${engine}: ${elapsedMs.toFixed(2)}ms, ${quantities.events} events; inventory/hash next`);
    const output = inventory(result), hash = digest(result);
    console.log(JSON.stringify({ type: 'sample', runtime: Bun.version, cpu: cpus()[0]?.model, engine, mode, scenario, count, elapsedMs, counts: quantities, memory: { baseline, afterInput, afterCalculation, retained, afterHash: process.memoryUsage(), processPeakRssBytes: process.resourceUsage().maxRSS * 1024 }, output, hash, parameters: engine === 'ifvg' ? data.ifvg : engine === 'bpr' ? data.bpr : { minTicks: 1 }, timingScope: engine === 'fvg' ? 'source FVG only' : 'complete derived calculation INCLUDING source FVG; not own-core time', memoryScope: 'one result / one calculation / separate process; endpoint RSS is sampled, process maxRSS includes hashing and inventory; GC is runtime-dependent' }));
}
else {
    const engines = (process.env.IMBALANCE_ENGINES ?? 'fvg,ifvg,bpr').split(',');
    if (engines.some(e => !['fvg', 'ifvg', 'bpr'].includes(e))) throw new Error('Invalid engines');
    const sizes = (process.argv[2] ?? '500,5000,50000').split(',').map(Number), scenarios = (process.argv[3]?.split(',') ?? [...imbalanceScenarios]) as ImbalanceScenario[], repeats = Number(process.argv[4] ?? 1), referenceMax = Number(process.argv[5] ?? 5000);
    if (sizes.some(n => !Number.isSafeInteger(n) || n < 30) || scenarios.some(s => !imbalanceScenarios.includes(s)) || !Number.isSafeInteger(repeats) || repeats < 1)
        throw new Error('Invalid benchmark arguments');
    for (const scenario of scenarios)
        for (const count of sizes)
            for (const engine of engines) {
                let productionHash = '', productionCounts: any;
                const times: number[] = [];
                for (let repeat = 0; repeat < repeats; repeat++) {
                    console.error(`${scenario}/${count}/${engine}/${repeat + 1}`);
                    const child = spawnSync(process.execPath, [import.meta.path, '--child', engine, 'production', scenario, String(count)], { encoding: 'utf8', timeout: Number(process.env.IMBALANCE_TIMEOUT_MS ?? 180000), maxBuffer: 2 ** 20 });
                    if (child.status !== 0)
                        throw new Error(`Production failed: ${child.error ?? child.stderr}`);
                    const sample = JSON.parse(child.stdout);
                    if (repeat && sample.hash !== productionHash)
                        throw new Error('Non-deterministic output');
                    productionHash = sample.hash;
                    productionCounts = sample.counts;
                    times.push(sample.elapsedMs);
                    console.log(JSON.stringify({ ...sample, repeat }));
                }
                // Честная проверка нагрузки по выходам: генератор обязан создавать нужные структуры.
                const c = productionCounts;
                if (scenario === 'long-sources' && c.liveSourcesAtEnd < count * .9)
                    throw new Error('Long-lived source stress is empty');
                if (engine === 'ifvg' && (scenario === 'active-ifvg' || scenario === 'constant-contact') && (c.liveIfvgAtEnd < count * .3 || (scenario === 'constant-contact' && c.fullIfvgAtEnd < count * .3)))
                    throw new Error('Live/contact IFVG stress is empty');
                if (engine === 'ifvg' && scenario === 'mass-inversion' && (c.candidates < count * .5 || c.ifvgZones < count * .5))
                    throw new Error('Mass inversion stress is empty');
                if (engine === 'bpr' && scenario === 'many-bpr' && c.bprZones < count * .7)
                    throw new Error('BPR pairing stress is empty');
                const sorted = times.slice().sort((a, b) => a - b);
                console.log(JSON.stringify({ type: 'timing-summary', scenario, count, engine, repeats, medianMs: sorted.length % 2 ? sorted[Math.floor(sorted.length / 2)] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2, times, ownCoreTime: 'not isolated; no subtraction of independent medians' }));
                const feasible = count <= referenceMax || (count === 50000 && engine === 'fvg' && ['ordinary', 'mass-inversion'].includes(scenario));
                if (feasible) {
                    const child = spawnSync(process.execPath, [import.meta.path, '--child', engine, 'reference', scenario, String(count)], { encoding: 'utf8', timeout: Number(process.env.IMBALANCE_TIMEOUT_MS ?? 180000), maxBuffer: 2 ** 20 });
                    if (child.status !== 0) {
                        console.log(JSON.stringify({ type: 'comparison', engine, scenario, count, status: 'not-completed', reason: String(child.error ?? child.stderr) }));
                        continue;
                    }
                    const sample = JSON.parse(child.stdout);
                    console.log(JSON.stringify(sample));
                    const same = sample.hash === productionHash;
                    console.log(JSON.stringify({ type: 'comparison', engine, scenario, count, status: same ? 'equal' : 'MISMATCH', productionHash, referenceHash: sample.hash }));
                    if (!same)
                        throw new Error('Full history differential mismatch');
                }
                else
                    console.log(JSON.stringify({ type: 'comparison', engine, scenario, count, status: 'not-run', reason: 'Explicit resource policy: linear references at <=5000; 50000 only FVG ordinary/mass-inversion. Not a successful comparison.' }));
            }
}
