import { isDeepStrictEqual } from 'node:util';
import { IncrementalStructureEngine, StructureDeltaConsumer, structure } from '../src/trading-intelligence/smc';
import { candles } from '../tests/fixtures/smc-validation/structure';
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
for (const count of [500, 5000, 50000]) {
    const input = candles(Array.from({ length: count + 11 }, (_, i) => 100 + (i % 2 ? 5 : -5) + i * .2)), p = { left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const }, o = { changeLevel: 'protected' as const };
    let start = performance.now();
    const e = new IncrementalStructureEngine({ ...input, bars: input.bars.slice(0, count) }, p, o), initializeMs = performance.now() - start, s = e.openDeltaSession();
    start = performance.now();
    let initial: ReturnType<typeof s.synchronize> | undefined = s.synchronize();
    const initialSyncMs = performance.now() - start;
    start = performance.now();
    const c = new StructureDeltaConsumer(initial), initialApplyMs = performance.now() - start, initialBytes = bytes(initial);
    initial = undefined;
    Bun.gc(true);
    const updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        e.append(input.bars.slice(from, to), input.asOf);
        const appendMs = performance.now() - start;
        start = performance.now();
        const d = s.read(), deltaExtractMs = performance.now() - start;
        start = performance.now();
        c.apply(d);
        const deltaApplyMs = performance.now() - start;
        start = performance.now();
        const full = e.snapshot(), snapshotMs = performance.now() - start;
        const r = c.snapshot();
        if (!isDeepStrictEqual(r, full) || !isDeepStrictEqual(full, structure({ ...input, bars: input.bars.slice(0, to) }, p, o)))
            throw new Error('Full structure delta mismatch');
        const pivotRefs = new Map(), levelRefs = new Map();
        for (const st of r.states) {
            for (const pivot of [st.high, st.low, st.protectedHigh, st.protectedLow]) {
                if (!pivot)
                    continue;
                if (pivotRefs.has(pivot.id) && pivotRefs.get(pivot.id) !== pivot)
                    throw new Error('Pivot alias');
                pivotRefs.set(pivot.id, pivot);
            }
            for (const l of [st.highLevel, st.lowLevel, st.protectedHighLevel, st.protectedLowLevel]) {
                if (!l)
                    continue;
                if (levelRefs.has(l.id) && levelRefs.get(l.id) !== l || pivotRefs.get(l.pivot.id) !== l.pivot)
                    throw new Error('Level alias');
                levelRefs.set(l.id, l);
            }
        }
        if (r.protectedHigh !== r.states.at(-1)?.protectedHigh || r.protectedLow !== r.states.at(-1)?.protectedLow)
            throw new Error('Summary alias');
        const events = d.changes.filter(c => c.kind === 'event').length, states = d.changes.filter(c => c.kind === 'state').length;
        if (!events || !states)
            throw new Error('Empty workload');
        updates.push({ added: to - from, appendMs, deltaExtractMs, deltaApplyMs, snapshotMs, deltaBytes: bytes(d), snapshotBytes: bytes(full), pivots: d.changes.filter(c => c.kind === 'pivot').length, levels: d.changes.filter(c => c.kind === 'level').length, events, states, equal: true, aliases: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, count, initializeMs, initialSyncMs, initialApplyMs, initialBytes, updates, scope: 'single cloud sample; alternating rising swings; GC after initial payload measurement; copying included in append; RAM/phone not measured' }));
}
