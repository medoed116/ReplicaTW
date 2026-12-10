import { expect, test } from 'bun:test';
import { liquidity, type LiquidityOptions, type LiquidityResult, type SmcInput } from '../src/trading-intelligence/smc';
import { lifecycle, expectedLifecycle, expansion, expectedGroup, highSeed, bars, reflected, tickIdentity, expectedTickHistories } from './fixtures/liquidity/golden';
import { referenceLiquidity } from './helpers/liquidity-reference';
const pivot = { left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const };
const base: LiquidityOptions = { pivots: [pivot] };
const expectedParameters = { pivots: [pivot], tolerance: { mode: 'ticks', value: 1, atrPeriod: 14 }, minMembers: 2, minDistanceBars: 2,
    maxDistanceBars: undefined, maxGroupAgeBars: undefined, maxAgeBars: undefined, penetrationTicks: 1, sweepReturnTicks: 0, runTicks: 1, runComparison: 'at-least', invalidationTicks: 0, reactivateAfterSweepBars: undefined };
const singleton = (r: LiquidityResult, index = 1, side = 'BSL') => r.zones.find(z => z.source === 'single' && z.originIndex === index && z.side === side)!;
function checkPrefixes(input: SmcInput, options: LiquidityOptions) {
    const full = liquidity(input, options);
    expect(full).toEqual(referenceLiquidity(input, options));
    for (let n = 0; n <= input.bars.length; n++) {
        const prefix = { ...input, bars: input.bars.slice(0, n) }, out = liquidity(prefix, options);
        expect(out).toEqual(referenceLiquidity(prefix, options));
        expect(out.events).toEqual(full.events.filter(e => e.index < n));
        expect(out.zones).toEqual(full.zones.filter(z => z.createdIndex < n).map(z => ({ ...z,
            geometries: z.geometries.filter(g => g.index < n), activations: z.activations.filter(a => a.index < n), history: z.history.filter(e => e.index < n) })));
    }
}
for (const mirror of [false, true]) {
    test(`Разные tickSize разделяют контексты ID и порог sweep, mirror=${mirror}`, () => {
        const source = mirror ? reflected(tickIdentity) : tickIdentity;
        const fineInput = { ...source, tickSize: 0.1 }, coarseInput = { ...source, tickSize: 0.2 };
        const options = { ...base, penetrationTicks: 1 };
        const fine = liquidity(fineInput, options), coarse = liquidity(coarseInput, options);
        const side = mirror ? 'SSL' : 'BSL', a = singleton(fine, 1, side), b = singleton(coarse, 1, side);
        expect(a.history.map(e => [e.kind, e.index, e.state])).toEqual(expectedTickHistories.fine);
        expect(b.history.map(e => [e.kind, e.index, e.state])).toEqual(expectedTickHistories.coarse);
        expect(a.id).not.toBe(b.id);
        expect(a.geometries[0].id).not.toBe(b.geometries[0].id);
        expect(a.activations[0].id).not.toBe(b.activations[0].id);
        expect(a.geometries[0].addedPivots[0].id).toBe(b.geometries[0].addedPivots[0].id);

        for (const [input, result, zone, expected] of [
            [fineInput, fine, a, expectedTickHistories.fine],
            [coarseInput, coarse, b, expectedTickHistories.coarse],
        ] as const) {
            expect(result.tickSize).toBe(input.tickSize);
            expect(result.parameters).toEqual(expectedParameters);
            // Контекст и ожидания заданы вручную, без production identity/options helper.
            const scope = `SYNTH/1m/gold-1/${JSON.stringify({ ...expectedParameters, tickSize: input.tickSize })}/liquidity`;
            const pivotId = `SYNTH/1m/gold-1/${JSON.stringify(pivot)}/${mirror ? 'low' : 'high'}/60`;
            const zoneId = `${scope}/single/${pivotId}`, geometryId = `${zoneId}/geometry/2`, levelId = `${zoneId}/activation/2/0`;
            expect(zone.id).toBe(zoneId);
            expect(zone.geometries[0].id).toBe(geometryId);
            expect(zone.activations[0].id).toBe(levelId);
            expect(zone.history).toEqual(expected.map(([kind, index, state]) => ({
                id: `${levelId}/${kind}/${index}`, zoneId, levelId, geometryId, sourceIndex: 1,
                occurredAt: index * 60, index, confirmedAt: (index + 1) * 60, availableAt: (index + 1) * 60,
                side, state, kind, overlap: index === 3, gap: false, simultaneousId: `${scope}/bar/${index}`, intrabarOrder: 'unknown',
            })));
            expect(liquidity(structuredClone(input), { penetrationTicks: 1, pivots: [{ scale: 'swing', right: 1, equalPolicy: 'reject', left: 1 }] })).toEqual(result);
            checkPrefixes(input, options);
        }

        // Все виды ID, включая одинаковые created/activated, изолированы между расчётами.
        const contextIds = (result: LiquidityResult) => result.zones.flatMap(z => [z.id,
            ...z.geometries.map(g => g.id), ...z.activations.map(a => a.id),
            ...z.history.flatMap(e => [e.id, e.zoneId, e.geometryId, e.levelId, e.simultaneousId])]);
        const otherIds = new Set(contextIds(coarse));
        expect(contextIds(fine).some(id => otherIds.has(id))).toBe(false);
    });
    test(`Независимая полная история single sweep/run/retest/invalidation, mirror=${mirror}`, () => {
        const input = mirror ? reflected(lifecycle) : lifecycle, out = liquidity(input, base), z = singleton(out, 1, mirror ? 'SSL' : 'BSL');
        expect(z.history.map(e => [e.kind, e.index, e.state, e.overlap, e.gap])).toEqual(expectedLifecycle);
        const parameters = expectedParameters;
        expect(out.parameters).toEqual(parameters);
        const scope = `SYNTH/1m/gold-1/${JSON.stringify({ ...parameters, tickSize: 0.1 })}/liquidity`;
        const pivotId = `SYNTH/1m/gold-1/${JSON.stringify(pivot)}/${mirror ? 'low' : 'high'}/60`, zoneId = `${scope}/single/${pivotId}`;
        const geometryId = `${zoneId}/geometry/2`, levelId = `${zoneId}/activation/2/0`, price = mirror ? -10 : 10;
        expect(z.id).toBe(zoneId);
        expect(z.originTime).toBe(60);
        expect(z.geometries).toEqual([{ id: geometryId, revision: 0, index: 2, confirmedAt: 180, availableAt: 180, low: price, high: price, referencePrice: price, memberCount: 1,
                classification: 'single', toleranceUsed: 0, addedPivots: [{ id: pivotId, kind: mirror ? 'low' : 'high', price, index: 1, time: 60, confirmationIndex: 2, confirmedAt: 180, availableAt: 180, status: 'confirmed', options: pivot }] }]);
        expect(z.activations).toEqual([{ id: levelId, zoneId, geometryId, previousId: undefined, reason: 'created', index: 2, confirmedAt: 180, availableAt: 180 }]);
        expect(z.history).toEqual(expectedLifecycle.map(([kind, index, state, overlap, gap]) => ({ id: `${levelId}/${kind}/${index}`, zoneId, levelId, geometryId, sourceIndex: 1, occurredAt: index * 60, index,
            confirmedAt: (index + 1) * 60, availableAt: (index + 1) * 60, side: mirror ? 'SSL' : 'BSL', state, kind, overlap, gap, simultaneousId: `${scope}/bar/${index}`, intrabarOrder: 'unknown' })));
        checkPrefixes(input, base);
    });
    test(`Группа 3 pivot хранит старые границы и дельты состава, mirror=${mirror}`, () => {
        const input = mirror ? reflected(expansion) : expansion, options = { ...base, tolerance: { mode: 'ticks' as const, value: 2 } };
        const out = liquidity(input, options), z = out.zones.find(z => z.source === 'group' && z.side === (mirror ? 'SSL' : 'BSL'))!;
        expect(z.geometries.map(g => ({ index: g.index, low: g.low, high: g.high, mean: g.referencePrice, count: g.memberCount, added: g.addedPivots.map(p => p.index) }))).toEqual(expectedGroup.map(g => ({ ...g, low: mirror ? -g.high : g.low, high: mirror ? -g.low : g.high, mean: mirror ? -g.mean : g.mean })));
        expect(z.geometries.map(g => g.classification)).toEqual([mirror ? 'RELATIVE_EQL' : 'RELATIVE_EQH', mirror ? 'RELATIVE_EQL' : 'RELATIVE_EQH']);
        expect(z.history.map(e => [e.kind, e.index])).toEqual([['created', 4], ['activated', 4], ['touch', 5], ['expanded', 6], ['activated', 6]]);
        expect(z.activations[1].previousId).toBe(z.activations[0].id);
        expect(z.activations[1].id).not.toBe(z.activations[0].id);
        checkPrefixes(input, options);
    });
}
test('Полная ширина блокирует цепочку; exact EQH и независимые single/internal', () => {
    const input = structuredClone(expansion);
    input.bars[5].high = 10.2;
    const options = { ...base, penetrationTicks: 100, runTicks: 100 };
    const groups = liquidity(input, options).zones.filter(z => z.source === 'group' && z.side === 'BSL');
    expect(groups.map(z => z.geometries.at(-1)!.memberCount)).toEqual([2]);
    expect(groups[0].geometries[0].addedPivots.map(p => p.price)).toEqual([10, 10.1]);
    const exact = structuredClone(expansion);
    exact.bars[3].high = 10;
    exact.bars[5].high = 10;
    const out = liquidity(exact, { ...base, pivots: [pivot, { ...pivot, scale: 'internal' }] });
    expect(out.zones.filter(z => z.source === 'group' && z.side === 'BSL').map(z => [z.scale, z.geometries.at(-1)!.classification, z.geometries.at(-1)!.memberCount])).toEqual([['internal', 'EQH', 3], ['swing', 'EQH', 3]]);
    expect(out.zones.filter(z => z.source === 'single' && z.side === 'BSL')).toHaveLength(6);
    checkPrefixes(input, options);
});
test('Межпивотная дистанция, возраст, минимум 3 участника и завершение после sweep', () => {
    const spaced = liquidity(expansion, { ...base, minDistanceBars: 3 }).zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(spaced.geometries[0].addedPivots.map(p => p.index)).toEqual([1, 5]);
    expect(liquidity(expansion, { ...base, minDistanceBars: 5 }).zones.filter(z => z.source === 'group' && z.side === 'BSL')).toEqual([]);
    expect(liquidity(expansion, { ...base, maxDistanceBars: 2, maxGroupAgeBars: 2, tolerance: { mode: 'ticks', value: 2 } }).zones.find(z => z.source === 'group' && z.side === 'BSL')!.geometries).toHaveLength(1);
    const minimum = liquidity(expansion, { ...base, minMembers: 3, tolerance: { mode: 'ticks', value: 2 } }).zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(minimum.createdIndex).toBe(6);
    expect(minimum.geometries[0].addedPivots.map(p => p.index)).toEqual([1, 3, 5]);
    const swept = structuredClone(expansion);
    swept.bars[5].high = 10.2;
    const group = liquidity(swept, { ...base, tolerance: { mode: 'ticks', value: 5 } }).zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(group.history.some(e => e.kind === 'sweep' && e.index === 5)).toBe(true);
    expect(group.geometries).toHaveLength(1);
});
test('Процент, ATR только предыдущего закрытого бара, недостаточный и нулевой ATR', () => {
    const percent = { ...base, tolerance: { mode: 'percent' as const, value: 2 } };
    expect(liquidity(expansion, percent).zones.find(z => z.source === 'group' && z.side === 'BSL')!.geometries.at(-1)!.memberCount).toBe(3);
    const atrOptions = { ...base, tolerance: { mode: 'atr' as const, value: .1, atrPeriod: 1 } };
    const group = liquidity(expansion, atrOptions).zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(group.geometries[0].toleranceUsed).toBeCloseTo(.2, 12); // TR seed-центра high10/low8 = 2.
    const cold = { ...base, tolerance: { mode: 'atr' as const, value: 1, atrPeriod: 50 } };
    expect(liquidity(expansion, cold).zones.every(z => z.source === 'single')).toBe(true);
    expect(liquidity(bars(Array(20).fill([10, 10, 10, 10])), atrOptions).events).toEqual([]);
    checkPrefixes(expansion, atrOptions);
    checkPrefixes(reflected(expansion), percent);
});
test('Внутри зоны — wick, частичное касание и отдельный строгий порог run', () => {
    const input = structuredClone(expansion);
    input.bars[5] = { ...input.bars[5], open: 10, high: 10.3, low: 9, close: 10.05 };
    const z = liquidity(input, { ...base, tolerance: { mode: 'ticks', value: 2 } }).zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(z.history.filter(e => e.index === 5).map(e => e.kind)).toEqual(['wick']);
    const one = bars([...highSeed, [10, 11, 9, 10.1], [10, 11, 9, 10.1]]);
    expect(singleton(liquidity(one, base)).history.filter(e => e.kind === 'run').map(e => e.index)).toEqual([3]);
    expect(singleton(liquidity(one, { ...base, runComparison: 'beyond' })).history.filter(e => e.kind === 'run')).toEqual([]);
    expect(singleton(liquidity(bars([...highSeed, [9, 10.1, 9, 10]]), { ...base, sweepReturnTicks: 1 })).history.at(-1)!.kind).toBe('wick');
    const partial = structuredClone(expansion);
    partial.bars[5] = { ...partial.bars[5], high: 10.05, low: 10.02, open: 10.03, close: 10.04 };
    expect(liquidity(partial, { ...base, tolerance: { mode: 'ticks', value: 2 } }).zones.find(z => z.source === 'group' && z.side === 'BSL')!.history.find(e => e.index === 5)!.kind).toBe('touch');
});
test('Swept reset получает новый levelId, повторные sweeps одного назначения отсутствуют', () => {
    const input = bars([...highSeed, [9, 10.1, 8, 9], [9, 10.1, 8, 9], [8, 9, 7, 8], [9, 10.1, 8, 9]]);
    const options = { ...base, reactivateAfterSweepBars: 1 };
    const zone = singleton(liquidity(input, options));
    expect(zone.history.map(e => [e.kind, e.index])).toEqual([['created', 2], ['activated', 2], ['sweep', 3], ['wick', 4], ['activated', 5], ['sweep', 6]]);
    expect(zone.activations.map(a => a.reason)).toEqual(['created', 'reset']);
    const sweeps = zone.history.filter(e => e.kind === 'sweep');
    expect(new Set(sweeps.map(e => e.levelId)).size).toBe(2);
    expect(zone.activations[1].previousId).toBe(zone.activations[0].id);
    checkPrefixes(input, options);
    const expiring = singleton(liquidity(input, { ...options, maxAgeBars: 2 }));
    expect(expiring.history.at(-1)!.kind).toBe('expired');
    expect(expiring.history.at(-1)!.index).toBe(5);
    expect(expiring.activations).toHaveLength(1);
});
test('BSL и SSL одновременно: порядку внутри свечи присвоено unknown', () => {
    const input = bars([...highSeed, [8, 9, 8, 8], [8, 10.1, 6.9, 8]]), out = liquidity(input, base);
    const sweeps = out.events.filter(e => e.index === 4 && e.kind === 'sweep');
    expect(new Set(sweeps.map(e => e.side))).toEqual(new Set(['BSL', 'SSL']));
    expect(new Set(sweeps.map(e => e.simultaneousId)).size).toBe(1);
    expect(sweeps.every(e => e.intrabarOrder === 'unknown')).toBe(true);
    checkPrefixes(input, base);
});
