import { isDeepStrictEqual } from 'node:util';
import { IncrementalStructureEngine, structure } from '../src/trading-intelligence/smc';
import { imbalanceInput } from '../tests/fixtures/imbalance/performance';
const pivots = { left: 2, right: 3, scale: 'swing' as const, equalPolicy: 'reject' as const };
for (const count of [500, 5000, 50000]) {
    const raw = imbalanceInput(count + 11, 'ordinary').input;
    const input = { ...raw, bars: raw.bars.map((b, i) => { const price = 100 + 10 * Math.sin(i * .6) + 5 * Math.sin(i * .073); return { ...b, open: price, high: price, low: price, close: price }; }) }, options = { changeLevel: 'protected' as const };
    let start = performance.now();
    const e = new IncrementalStructureEngine({ ...input, bars: input.bars.slice(0, count) }, pivots, options), initializeMs = performance.now() - start, updates = [];
    for (const [from, to] of [[count, count + 1], [count + 1, count + 11]]) {
        start = performance.now();
        e.append(input.bars.slice(from, to), input.asOf);
        const appendMs = performance.now() - start;
        start = performance.now();
        const result = e.snapshot(), snapshotMs = performance.now() - start;
        start = performance.now();
        const batch = structure({ ...input, bars: input.bars.slice(0, to) }, pivots, options), batchMs = performance.now() - start;
        if (!result.events.length)
            throw new Error('Empty event workload');
        if (!isDeepStrictEqual(result, batch))
            throw new Error('Full structure mismatch');
        updates.push({ added: to - from, appendMs, snapshotMs, batchMs, states: result.states.length, events: result.events.length, equal: true });
    }
    console.log(JSON.stringify({ runtime: Bun.version, scenario: 'ordinary', count, initializeMs, updates, scope: 'single cloud sample; full result equality; RAM/phone not measured' }));
}
