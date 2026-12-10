import { expect, test } from 'bun:test';
import { orderBlocks, prepareOrderBlocks, type OrderBlockOptions, type OrderBlockStats } from '../src/trading-intelligence/smc';
import { obLifecycle, obMirror, obPivot, obImpulse, obCandles } from './fixtures/order-block/golden';
import { referenceOrderBlocks } from './helpers/order-block-reference';
const options: OrderBlockOptions = { structures: [{ pivot: obPivot }], displacement: obImpulse, breaker: { enabled: false } };
for (const mirror of [false, true]) {
    test(`Индекс не пропускает полную mitigation в epsilon дальней границы, mirror=${mirror}`, () => {
        const original = obCandles([...obLifecycle.bars.slice(0, 7).map(b => [b.open, b.high, b.low, b.close]),
            [13.3, 13.4, 12.8 + 1.5e-10, 13.3], [13.3, 13.4, 12.8 + .75e-10, 13.3]]);
        const input = mirror ? obMirror(original) : original;
        const full = orderBlocks(input, options);
        expect(full.zones[0].history.map(e => [e.index, e.state])).toEqual([[6, 'fresh'], [7, 'partial'], [8, 'full']]);
        expect(full.zones[0].history.at(-1)!.depth).toBe(1);
        for (let n = 0; n <= input.bars.length; n++) {
            const prefix = { ...input, bars: input.bars.slice(0, n) }, out = orderBlocks(prefix, options);
            expect(out).toEqual(referenceOrderBlocks(prepareOrderBlocks(prefix, options)));
            expect(out.events).toEqual(full.events.filter(e => e.index < n));
        }
    });
    test(`Полная mitigation с close ровно на дальней границе не отменяется и не сканируется повторно, mirror=${mirror}`, () => {
        const original = obCandles([...obLifecycle.bars.slice(0, 7).map(b => [b.open, b.high, b.low, b.close]),
            ...Array.from({ length: 20 }, () => [12.8, 13.3, 12.8, 12.8])]);
        const input = mirror ? obMirror(original) : original;
        const stats: OrderBlockStats = { candidates: 0, zones: 0, zoneVisits: 0, maxWatched: 0 };
        const result = orderBlocks(input, options, stats);
        expect(result.zones[0].history.map(e => [e.index, e.state])).toEqual([[6, 'fresh'], [7, 'full']]);
        expect(stats.zoneVisits).toBe(1);
        expect(result).toEqual(referenceOrderBlocks(prepareOrderBlocks(input, options)));
    });
}
