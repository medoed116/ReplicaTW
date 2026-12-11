import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { IncrementalOrderBlockEngine, OrderBlockDeltaConsumer, orderBlocks } from '../src/trading-intelligence/smc';
import { orderBlockPerformanceInput } from '../tests/fixtures/order-block/performance';
const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
if (process.argv[2] !== '--worker') {
    for (const scenario of ['ordinary', 'sticky-contact'])
        for (const n of [500, 5000, 50000]) {
            const r = spawnSync(process.execPath, [import.meta.path, '--worker', String(n), scenario], { encoding: 'utf8', timeout: 180000, maxBuffer: 1024 * 1024 });
            console.log(r.status === 0 ? r.stdout.trim() : JSON.stringify({ n, scenario, status: 'resource-or-execution-failure', signal: r.signal, error: String(r.error ?? r.stderr).slice(0, 1200) }));
        }
}
else {
    const n = Number(process.argv[3]), scenario = process.argv[4] as 'ordinary' | 'sticky-contact', { input, options } = orderBlockPerformanceInput(n + 11, scenario);
    let start = performance.now();
    const e = new IncrementalOrderBlockEngine({ ...input, bars: input.bars.slice(0, n) }, options), initializeMs = performance.now() - start, s = e.openDeltaSession();
    start = performance.now();
    let initial: any = s.synchronize();
    const initialSyncMs = performance.now() - start;
    start = performance.now();
    const c = new OrderBlockDeltaConsumer(initial), initialApplyMs = performance.now() - start, initialBytes = bytes(initial);
    initial = undefined;
    Bun.gc(true);
    // Отдельная непустая formation-проба: sticky суффикс закономерно не публикует события.
    const formation=orderBlockPerformanceInput(80,scenario),probe=new IncrementalOrderBlockEngine({...formation.input,bars:formation.input.bars.slice(0,10)},formation.options),ps=probe.openDeltaSession(),pc=new OrderBlockDeltaConsumer(ps.synchronize());
    probe.append(formation.input.bars.slice(10,30),formation.input.asOf);const pd=ps.read();pc.apply(pd);if(!pd.changes.length||!isDeepStrictEqual(pc.snapshot(),probe.snapshot()))throw new Error('Empty formation probe');
    const nonemptyFormationChanges=pd.changes.length;
    const updates = [];
    for (const [from, to] of [[n, n + 1], [n + 1, n + 11]]) {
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
        if (!isDeepStrictEqual(c.snapshot(), full) || !isDeepStrictEqual(full, orderBlocks({ ...input, bars: input.bars.slice(0, to) }, options)))
            throw new Error('Full delta/batch mismatch');
        updates.push({ added: to - from, appendMs, extractMs, applyMs, snapshotMs, changes: d.changes.length, deltaBytes: bytes(d), snapshotBytes: bytes(full), equal: true });
    }
    console.log(JSON.stringify({ n, scenario, runtime: Bun.version, initializeMs, initialSyncMs, initialApplyMs, initialBytes, nonemptyFormationChanges, updates, scope: 'single cloud sample; isolated process; sticky steady state may be empty by design; RAM/phone not measured' }));
}
