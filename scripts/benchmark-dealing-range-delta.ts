import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { IncrementalDealingRangeEngine, DealingRangeDeltaConsumer, dealingRanges } from '../src/trading-intelligence/smc';
import type { DealingRangeResult } from '../src/trading-intelligence/smc';
import { prices } from '../tests/fixtures/dealing-range/golden';
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
function aliases(r: DealingRangeResult) { const events = new Map(r.events.map(e => [e.id, e])); for (const range of r.ranges)
    for (const e of range.history)
        if (events.get(e.id) !== e)
            throw new Error('History alias mismatch'); }
if (process.argv[2] !== '--worker') {
    for (const count of [500, 5000, 50000]) {
        const child = spawnSync(process.execPath, [import.meta.path, '--worker', String(count)], { encoding: 'utf8', timeout: 180000, maxBuffer: 1024 * 1024 });
        if (child.status === 0)
            process.stdout.write(child.stdout);
        else
            console.log(JSON.stringify({ count, status: 'resource-or-execution-failure', signal: child.signal, error: String(child.error ?? child.stderr).slice(0, 2000) }));
    }
}
else {
    const count = Number(process.argv[3]), input = prices(Array.from({ length: count + 11 }, (_, i) => 100 + (i % 2 ? 10 : -10))), options = { left: 1, right: 1 };
    let start = performance.now();
    const e = new IncrementalDealingRangeEngine({ ...input, bars: input.bars.slice(0, count) }, options), initializeMs = performance.now() - start, s = e.openDeltaSession();
    start = performance.now();
    let initial: ReturnType<typeof s.synchronize> | undefined = s.synchronize();
    const initialSyncMs = performance.now() - start;
    start = performance.now();
    const c = new DealingRangeDeltaConsumer(initial), initialApplyMs = performance.now() - start, initialBytes = bytes(initial);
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
        const restored = c.snapshot();
        if (!isDeepStrictEqual(restored, full) || !isDeepStrictEqual(full, dealingRanges({ ...input, bars: input.bars.slice(0, to) }, options)))
            throw new Error('Full delta/snapshot/batch mismatch');
        aliases(restored);
        const changes = Object.fromEntries(['pivot', 'range', 'event', 'observation', 'exclusion'].map(kind => [kind, d.changes.filter(c => c.kind === kind).length]));
        if (!changes.pivot || !changes.range || !changes.event || !changes.observation)
            throw new Error('Empty workload');
        updates.push({ added: to - from, appendMs, extractMs, applyMs, snapshotMs, deltaBytes: bytes(d), snapshotBytes: bytes(full), changes, ranges: full.ranges.length, events: full.events.length, observations: full.observations.length, equal: true, aliases: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, initializeMs, initialSyncMs, initialApplyMs, initialBytes, updates, scope: 'single cloud sample; isolated process per size; alternating swings 90/110; full equality outside timing; callback detach included in append; initial payload released before steady state; RAM/phone not measured' }));
}
