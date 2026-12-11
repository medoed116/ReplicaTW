import { isDeepStrictEqual } from 'node:util';
import { packCompactHistory, restoreCompactHistory } from '../src/trading-intelligence/smc/compact-history';
import { balancedPriceRanges } from '../src/trading-intelligence/smc/bpr';
import { imbalanceInput } from '../tests/fixtures/imbalance/performance';
// Небольшой транспортный замер. RAM/пик математического расчёта здесь не измеряется.
for (const count of [500, 5000]) {
    const x = imbalanceInput(count, 'many-bpr'), original = balancedPriceRanges(x.input, x.bpr);
    const originalBytes = Buffer.byteLength(JSON.stringify(original));
    let start = performance.now();
    const compact = packCompactHistory(original), packMs = performance.now() - start;
    const serialized = JSON.stringify(compact), compactBytes = Buffer.byteLength(serialized), transport = JSON.parse(serialized);
    start = performance.now();
    const restored = restoreCompactHistory(transport), unpackMs = performance.now() - start;
    if (!isDeepStrictEqual(original, restored))
        throw new Error('Round-trip mismatch');
    console.log(JSON.stringify({ runtime: Bun.version, count, scenario: 'many-bpr', zones: original.zones.length, events: original.events.length, ids: compact.ids.length, nodes: compact.nodes.length, originalBytes, compactBytes, ratio: compactBytes / originalBytes, packMs, unpackMs, memory: 'not measured; original/compact/restored coexist; JSON reduction is not proof of RAM reduction or lower calculation peak' }));
}
