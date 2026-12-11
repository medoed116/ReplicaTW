import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { IncrementalLiquidityEngine, LiquidityDeltaConsumer, liquidity } from '../src/trading-intelligence/smc';
import type { LiquidityResult } from '../src/trading-intelligence/smc';
import { performanceInput } from '../tests/fixtures/liquidity/performance';
import { bars } from '../tests/fixtures/liquidity/golden';
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
function aliases(r: LiquidityResult) { const pivots = new Map(), events = new Map(r.events.map(e => [e.id, e])); for (const z of r.zones) {
    for (const g of z.geometries)
        for (const p of g.addedPivots) {
            if (pivots.has(p.id) && pivots.get(p.id) !== p)
                throw new Error('Pivot alias');
            pivots.set(p.id, p);
        }
    for (const e of z.history)
        if (events.get(e.id) !== e)
            throw new Error('Event alias');
} }
const [worker, countText, scenarioText] = process.argv.slice(2);
if (worker !== '--worker') {
    for (const scenario of ['ordinary', 'long-lived'])
        for (const count of [500, 5000, 50000]) {
            const child = spawnSync(process.execPath, [import.meta.path, '--worker', String(count), scenario], { encoding: 'utf8', timeout: 180000, maxBuffer: 1024 * 1024 });
            if (child.status === 0)
                process.stdout.write(child.stdout);
            else
                console.log(JSON.stringify({ count, scenario, status: 'resource-or-execution-failure', signal: child.signal, error: String(child.error ?? child.stderr).slice(0, 2000) }));
        }
}
else {
    const count = Number(countText), scenario = scenarioText as 'ordinary' | 'long-lived', fixture = performanceInput(count + 11, scenario), options = fixture.options;
    const input = scenario === 'long-lived' ? fixture.input : bars(Array.from({ length: count + 11 }, (_, i) => { const p = 100 + (i % 2 ? 3 : -3) + Math.sin(i * .13); return [p, p + .1, p - .1, p]; }));
    let start = performance.now();
    const e = new IncrementalLiquidityEngine({ ...input, bars: input.bars.slice(0, count) }, options), initializeMs = performance.now() - start, s = e.openDeltaSession();
    start = performance.now();
    let initial: ReturnType<typeof s.synchronize> | undefined = s.synchronize();
    const initialSyncMs = performance.now() - start;
    start = performance.now();
    const c = new LiquidityDeltaConsumer(initial), initialApplyMs = performance.now() - start, initialBytes = bytes(initial);
    initial = undefined;
    Bun.gc(true);
    const updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        e.append(input.bars.slice(from, to), input.asOf);
        const appendMs = performance.now() - start;
        start = performance.now();
        const d = s.read(), extractMs = performance.now() - start;
        start = performance.now();
        c.apply(d);
        const applyMs = performance.now() - start;
        start = performance.now();
        const full = e.snapshot(), snapshotMs = performance.now() - start;
        const result = c.snapshot();
        if (!isDeepStrictEqual(result, full) || !isDeepStrictEqual(full, liquidity({ ...input, bars: input.bars.slice(0, to) }, options)))
            throw new Error('Full delta/batch mismatch');
        aliases(result);
        const changes = Object.fromEntries(['pivot', 'zone', 'geometry', 'activation', 'event'].map(kind => [kind, d.changes.filter(c => c.kind === kind).length]));
        if (!d.changes.length || !changes.pivot || !changes.event)
            throw new Error('Empty workload');
        updates.push({ added: to - from, appendMs, extractMs, applyMs, snapshotMs, deltaBytes: bytes(d), snapshotBytes: bytes(full), changes, zones: full.zones.length, events: full.events.length, equal: true, aliases: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, scenario, initializeMs, initialSyncMs, initialApplyMs, initialBytes, updates, scope: 'single cloud sample; isolated process per size/scenario; ordinary alternating bounded watch, long-lived rising swings; append includes callback detach; full equality outside timing; RAM/phone not measured' }));
}
