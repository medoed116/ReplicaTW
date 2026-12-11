import { expect, test } from 'bun:test';
import { IncrementalLiquidityEngine, liquidity } from '../src/trading-intelligence/smc';
import type { SmcInput, LiquidityOptions, LiquidityStats } from '../src/trading-intelligence/smc';
import { referenceLiquidity } from './helpers/liquidity-reference';
import { bars, lifecycle, expansion, reflected, highSeed, tickIdentity, expectedLifecycle, expectedGroup } from './fixtures/liquidity/golden';
import { performanceInput } from './fixtures/liquidity/performance';
const pivot = { left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const };
const base = { pivots: [pivot] };
function prefixes(input: SmcInput, options: LiquidityOptions = {}) {
    const stats = {} as LiquidityStats, e = new IncrementalLiquidityEngine({ ...input, bars: [] }, options, stats), old: {
        value: ReturnType<typeof liquidity>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        const part = { ...input, bars: input.bars.slice(0, n) }, value = e.snapshot(), batchStats = {} as LiquidityStats;
        expect(value).toEqual(liquidity(part, options, batchStats));
        expect(stats).toEqual(batchStats);
        expect(value).toEqual(referenceLiquidity(part, options));
        for (const x of old)
            expect(JSON.stringify(x.value)).toBe(x.json);
        old.push({ value, json: JSON.stringify(value) });
        for (const z of value.zones)
            for (const event of z.history)
                expect(event).toBe(value.events.find(e => e.id === event.id));
    }
    return e.snapshot();
}
test('Полные prefixes/reference, multi-stream, tolerance ticks/percent/ATR и зеркала', () => {
    for (const input of [lifecycle, expansion, performanceInput(35, 'ordinary').input])
        for (const data of [input, reflected(input)])
            for (const tolerance of [{ mode: 'ticks' as const, value: 1 }, { mode: 'percent' as const, value: 2 }, ...([1, 3, 14].map(atrPeriod => ({ mode: 'atr' as const, value: .1, atrPeriod })))])
                for (const pivots of [[pivot], [pivot, { ...pivot, scale: 'internal' as const, left: 2, right: 1 }]])
                    prefixes(data, { pivots, tolerance });
    const out = prefixes(lifecycle, base), z = out.zones.find(z => z.originIndex === 1 && z.side === 'BSL')!;
    expect(z.history.map(e => [e.kind, e.index, e.state, e.overlap, e.gap])).toEqual(expectedLifecycle);
    const grouped = prefixes(expansion, { ...base, penetrationTicks: 100, runTicks: 100 }).zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(grouped.geometries.map(g => ({ index: g.index, low: g.low, high: g.high, mean: g.referencePrice, count: g.memberCount, added: g.addedPivots.map(p => p.index) }))).toEqual(expectedGroup);
});
test('Sealing, expansion, reset, expiry, epsilon, точное равенство и tickSize', () => {
    const reset = bars([...highSeed, [9, 10.1, 8, 9], [9, 10.1, 8, 9], [8, 9, 7, 8], [9, 10.1, 8, 9]]);
    const exact = structuredClone(expansion);
    exact.bars[3].high = 10;
    exact.bars[5].high = 10;
    for (const input of [reset, exact, expansion, tickIdentity])
        for (const data of [input, reflected(input)])
            for (const options of [{ ...base, reactivateAfterSweepBars: 1 }, { ...base, reactivateAfterSweepBars: 1, maxAgeBars: 2 },
                { ...base, maxGroupAgeBars: 2, maxDistanceBars: 2, tolerance: { mode: 'ticks' as const, value: 2 } },
                { ...base, runComparison: 'beyond' as const, penetrationTicks: 100, runTicks: 100 }])
                prefixes(data, options);
    for (const tickSize of [.1, .2, 1e-8])
        prefixes({ ...tickIdentity, tickSize }, base);
    const edge = structuredClone(expansion);
    edge.bars[5].high = 10.1 + 5e-11;
    prefixes(edge, base);
    prefixes(bars(Array(18).fill([10, 10, 10, 10])), { ...base, tolerance: { mode: 'atr', value: 1, atrPeriod: 3 } });
});
test('Open/delayed/packet/asOf, reset/options/revisions и сохранность aliases/snapshots', () => {
    const options = { ...base, tolerance: { mode: 'atr' as const, value: .1, atrPeriod: 3 } };
    for (const packet of [false, true]) {
        const input = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) };
        const e = new IncrementalLiquidityEngine({ ...input, bars: [], asOf: 0 }, options);
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            expect(e.snapshot()).toEqual(referenceLiquidity({ ...input, asOf }, options));
        }
    }
    const open = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) }, e = new IncrementalLiquidityEngine(open, base), old = e.snapshot(), json = JSON.stringify(old);
    e.updateOpen(3, { ...open.bars[3], high: 100 }, open.asOf);
    expect(e.snapshot()).toEqual(referenceLiquidity(open, base));
    e.updateOpen(3, lifecycle.bars[3], open.asOf);
    expect(e.snapshot()).toEqual(referenceLiquidity(lifecycle, base));
    expect(JSON.stringify(old)).toBe(json);
    const revised = { ...lifecycle, version: 'v2', bars: lifecycle.bars.map((b, i) => i === 0 ? { ...b, high: 99 } : b) };
    expect(() => e.updateSnapshot(revised)).toThrow();
    expect(() => e.updateSnapshot({ ...revised, version: lifecycle.version })).toThrow();
    expect(() => e.updateSnapshot({ ...lifecycle, tickSize: .2 })).toThrow();
    expect(() => e.advance(0)).toThrow();
    for (const opts of [options, { ...base, runComparison: 'beyond' as const }, {}]) {
        e.reset(revised, opts);
        expect(e.snapshot()).toEqual(referenceLiquidity(revised, opts));
    }
    const s = new IncrementalLiquidityEngine({ ...lifecycle, bars: [], asOf: 0 }, options);
    for (const asOf of [180, 300, lifecycle.asOf]) {
        s.updateSnapshot({ ...lifecycle, asOf });
        expect(s.snapshot()).toEqual(referenceLiquidity({ ...lifecycle, asOf }, options));
    }
});
