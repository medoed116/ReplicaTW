import { test, expect } from 'bun:test';
import { liquidity, type LiquidityOptions, type SmcInput } from '../src/trading-intelligence/smc';
import { LiquidityIndex } from '../src/trading-intelligence/smc/liquidity-index';
import { bars, highSeed, expansion, lifecycle, reflected } from './fixtures/liquidity/golden';
import { referenceLiquidity } from './helpers/liquidity-reference';
const pivot = { left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const }, base = { pivots: [pivot] };
test('AVL выборка и удаления сверены с простым независимым списком', () => {
    const index = new LiquidityIndex<number>(), list = new Map<string, {
        low: number;
        high: number;
        value: number;
    }>();
    for (let i = 0; i < 300; i++) {
        const low = (i * 73) % 101, high = low + i % 7;
        list.set(String(i), { low, high, value: i });
        index.set(String(i), low, high, i);
    }
    for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < 120; i++) {
            const low = i - 10, high = low + 3;
            expect(index.query(low, high).sort((a, b) => a - b)).toEqual([...list.values()].filter(x => x.low <= high && x.high >= low).map(x => x.value).sort((a, b) => a - b));
        }
        for (let i = pass; i < 300; i += 3) {
            index.delete(String(i));
            list.delete(String(i));
        }
    }
    expect(index.size).toBe(0);
    index.set('a', -Infinity, 10, 1);
    index.set('b', 10, Infinity, 2);
    expect(index.query(10, 10).sort()).toEqual([1, 2]);
});
test('Пакетная/задержанная загрузка, asOf, открытая свеча, ревизия и отсутствие будущих pivot', () => {
    const original = liquidity(lifecycle, base);
    const packet = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 10000 })) };
    const received = liquidity(packet, base);
    expect(received.events.map(e => [e.kind, e.index, e.confirmedAt])).toEqual(original.events.map(e => [e.kind, e.index, e.confirmedAt]));
    expect(received.events.every(e => e.availableAt === 10000)).toBe(true);
    for (let n = 0; n <= lifecycle.bars.length; n++) {
        const prefix = { ...packet, bars: packet.bars.slice(0, n) };
        expect(liquidity(prefix, base)).toEqual(referenceLiquidity(prefix, base));
        expect(liquidity(prefix, base).events).toEqual(received.events.filter(e => e.index < n));
        expect(liquidity({ ...lifecycle, asOf: n * 60 }, base).events).toEqual(original.events.filter(e => e.index < n));
    }
    const open = structuredClone(lifecycle);
    open.bars[3].closed = false;
    expect(liquidity(open, base)).toEqual(liquidity({ ...open, bars: open.bars.slice(0, 3) }, base));
    open.bars[3] = { ...open.bars[3], high: 100, low: -100, close: 50 };
    expect(liquidity(open, base).events).toEqual(original.events.filter(e => e.index < 3));
    const delayed = structuredClone(lifecycle);
    delayed.bars[3].availableAt = 5000;
    expect(liquidity({ ...delayed, asOf: 1000 }, base).events).toEqual(original.events.filter(e => e.index < 3));
    expect(liquidity({ ...delayed, asOf: 6000 }, base).events.filter(e => e.index >= 3).every(e => e.availableAt >= 5000)).toBe(true);
    const revision = structuredClone(lifecycle);
    revision.version = 'rev-2';
    revision.bars[1].high = 10.05;
    expect(liquidity(revision, base).zones[0].id).not.toBe(original.zones[0].id);
    expect(liquidity(revision, base).zones[0].geometries[0].high).toBe(10.05);
    expect(liquidity(structuredClone(lifecycle), base)).toEqual(original);
    expect(liquidity(bars(highSeed.slice(0, 2)), base).events).toEqual([]);
});
test('Пороги и tick/percent при малых, больших и отрицательных ценах', () => {
    for (const [factor, offset] of [[1, 0], [1, -100], [1e-8, 0], [100, 1e9]]) {
        const input: SmcInput = { ...lifecycle, tickSize: lifecycle.tickSize * factor, bars: lifecycle.bars.map(b => ({ ...b, open: b.open * factor + offset, high: b.high * factor + offset, low: b.low * factor + offset, close: b.close * factor + offset })) };
        expect(liquidity(input, base).zones.find(z => z.source === 'single' && z.originIndex === 1)!.history.map(e => [e.kind, e.index])).toEqual([
            ['created', 2], ['activated', 2], ['touch', 3], ['sweep', 4], ['run', 5], ['retest', 6], ['invalidated', 7]
        ]);
        expect(liquidity(input, base)).toEqual(referenceLiquidity(input, base));
    }
    const negative = reflected(expansion), opt = { ...base, tolerance: { mode: 'percent' as const, value: 2 } };
    expect(liquidity(negative, opt).zones.find(z => z.source === 'group' && z.side === 'SSL')!.geometries.at(-1)!.memberCount).toBe(3);
    const exact = structuredClone(expansion);
    exact.bars[3].high = 10;
    exact.bars[5].high = 10;
    expect(liquidity(exact, { ...base, tolerance: { mode: 'atr', value: 0, atrPeriod: 1 } }).zones.find(z => z.source === 'group' && z.side === 'BSL')!.geometries.at(-1)!.classification).toBe('EQH');
});
test('Предварительный ценовой индекс не отбрасывает допустимую численную границу ширины', () => {
    const input = { ...bars([[0, 1, -1, 0], [0, 1e9, -1, 0], [-2, -1, -3, -2], [-1, 0, -2, -1], [-2, -1, -3, -2]]), tickSize: 1 };
    const options = { ...base, tolerance: { mode: 'ticks' as const, value: 1e9 - 1e-7 } };
    // Ширина 1e9 отличается от cap на один ULP; epsilon группы ~8.88e-7.
    // Допуск предварительной выборки не должен быть уже итогового сравнения.
    for (const source of [input, reflected(input)]) {
        const zone = liquidity(source, options).zones.find(z => z.source === 'group' && z.originIndex === 1);
        expect(zone?.geometries[0].memberCount).toBe(2);
        expect(zone?.geometries[0].addedPivots.map(p => p.index)).toEqual([1, 3]);
        expect(liquidity(source, options)).toEqual(referenceLiquidity(source, options));
    }
});
test('Недопустимые параметры и входные данные отклоняются', () => {
    for (const option of [{ minMembers: 1 }, { minDistanceBars: 0 }, { maxDistanceBars: 1 }, { maxAgeBars: 0 }, { penetrationTicks: -1 }, { runTicks: Infinity },
        { tolerance: { mode: 'atr', value: 1, atrPeriod: 0 } }, { tolerance: { mode: 'percent', value: -1 } }, { reactivateAfterSweepBars: 0 }, { pivots: [] }, { pivots: [pivot, pivot] }] as LiquidityOptions[]) {
        expect(() => liquidity(lifecycle, option)).toThrow();
    }
    const bad = structuredClone(lifecycle);
    bad.bars[2].availableAt = NaN;
    expect(() => liquidity(bad, base)).toThrow();
    const inverted = structuredClone(lifecycle);
    inverted.bars[2].high = 0;
    expect(() => liquidity(inverted, base)).toThrow();
});
test('Границы сроков, immutable история расширений и настройки в ID', () => {
    const options = { ...base, tolerance: { mode: 'ticks' as const, value: 2 }, maxAgeBars: 2 };
    const out = liquidity(expansion, options);
    expect(out.zones.find(z => z.source === 'single' && z.originIndex === 1)!.history.at(-1)!.index).toBe(5);
    const group = out.zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(group.geometries).toHaveLength(2); // Возраст 2 разрешён, расширение на индексе 6 ещё допустимо.
    expect(out).toEqual(referenceLiquidity(expansion, options));
    const a = liquidity(lifecycle, base), b = liquidity(lifecycle, { ...base, runTicks: 2 });
    expect(a.zones[0].id).not.toBe(b.zones[0].id);
    expect(liquidity(lifecycle, { pivots: [{ scale: 'swing', right: 1, equalPolicy: 'reject', left: 1 }] })).toEqual(a);
});
test('Горизонт группы явно завершает расширение, сохраняя наблюдение зоны', () => {
    const options = { ...base, tolerance: { mode: 'ticks' as const, value: 2 }, maxGroupAgeBars: 2 };
    const out = liquidity(expansion, options), group = out.zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(group.history.map(e => [e.kind, e.index, e.state])).toEqual([
        ['created', 4, 'active'], ['activated', 4, 'active'], ['sealed', 5, 'active'], ['touch', 5, 'touched']
    ]);
    expect(group.geometries).toHaveLength(1);
    expect(group.activations).toHaveLength(1);
    expect(out).toEqual(referenceLiquidity(expansion, options));
});
test('Повторный touch требует отделения; gap ниже порога run не означает sweep', () => {
    for (const mirror of [false, true]) {
        const source = bars([...highSeed, [9, 10, 8, 9], [9, 10, 8, 9], [8, 9, 7, 8], [9, 10, 8, 9], [10.2, 10.3, 10.2, 10.2], [10.2, 10.3, 10.2, 10.2]]);
        const input = mirror ? reflected(source) : source, options = { ...base, runTicks: 10 };
        const out = liquidity(input, options), zone = out.zones.find(z => z.source === 'single' && z.originIndex === 1 && z.side === (mirror ? 'SSL' : 'BSL'))!;
        expect(zone.history.map(e => [e.kind, e.index])).toEqual([['created', 2], ['activated', 2], ['touch', 3], ['touch', 6], ['gap', 7]]);
        expect(zone.history.at(-1)!.gap).toBe(true);
        expect(out).toEqual(referenceLiquidity(input, options));
    }
});
test('Асимметричные окна, несколько масштабов и пакетная история на каждом префиксе', () => {
    const stream = [{ ...pivot, left: 2 }, { ...pivot, right: 2, scale: 'internal' as const }];
    for (const source of [lifecycle, expansion, reflected(expansion)]) {
        const input = { ...source, asOf: 10000, bars: source.bars.map(b => ({ ...b, availableAt: 10000 })) };
        const options = { pivots: stream, tolerance: { mode: 'ticks' as const, value: 2 }, maxDistanceBars: 3 };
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
});
test('Нулевой доступный ATR допускает только точное равенство; свеча подтверждения не тестирует новый уровень', () => {
    const input = bars([[8, 8, 8, 8], [8, 10, 7, 8], [8, 8, 8, 8], [8, 8, 8, 8], [8, 8, 8, 8], [8, 10, 7, 8], [8, 8, 8, 8], [8, 8, 8, 8]]);
    const options = { ...base, pivots: [{ ...pivot, right: 2 }], tolerance: { mode: 'atr' as const, value: 1, atrPeriod: 1 } };
    const out = liquidity(input, options), group = out.zones.find(z => z.source === 'group' && z.side === 'BSL')!;
    expect(group.createdIndex).toBe(7);
    expect(group.geometries[0].toleranceUsed).toBe(0);
    expect(group.geometries[0].classification).toBe('EQH');
    expect(group.history.map(e => e.kind)).toEqual(['created', 'activated']);
    expect(out).toEqual(referenceLiquidity(input, options));
    const unequal = structuredClone(input);
    unequal.bars[5].high = 10.01;
    expect(liquidity(unequal, options).zones.filter(z => z.source === 'group' && z.side === 'BSL')).toEqual([]);
    // Уровень подтверждён на баре 2, первый ценовой sweep разрешён на баре 3.
    const wide = bars([...highSeed, [9, 10.1, 8, 9]]);
    const first = liquidity(wide, base).zones.find(z => z.source === 'single' && z.originIndex === 1 && z.side === 'BSL')!;
    expect(first.history.map(e => [e.kind, e.index])).toEqual([['created', 2], ['activated', 2], ['sweep', 3]]);
});
test('Каждый префикс граничных конфигураций сохраняет полные зоны, времена, активации и события', () => {
    const options: LiquidityOptions[] = [base, { ...base, minMembers: 3 }, { ...base, minDistanceBars: 3 },
        { ...base, maxDistanceBars: 2 }, { ...base, maxGroupAgeBars: 2 }, { ...base, maxAgeBars: 2 },
        { ...base, reactivateAfterSweepBars: 1 }, { ...base, reactivateAfterSweepBars: 2, maxAgeBars: 4 },
        { ...base, penetrationTicks: 0, runTicks: 0 }, { ...base, penetrationTicks: 2, sweepReturnTicks: 1 },
        { ...base, runComparison: 'beyond' }, { ...base, invalidationTicks: 2 },
        { ...base, tolerance: { mode: 'ticks', value: 2 } }, { ...base, tolerance: { mode: 'percent', value: 2 } },
        { ...base, tolerance: { mode: 'atr', value: .1, atrPeriod: 1 } }, { ...base, tolerance: { mode: 'atr', value: 0, atrPeriod: 1 } },
        { ...base, tolerance: { mode: 'atr', value: 1, atrPeriod: 50 } }];
    const reset = bars([...highSeed, [9, 10.1, 8, 9], [9, 10.1, 8, 9], [8, 9, 7, 8], [9, 10.1, 8, 9]]);
    for (const original of [lifecycle, expansion, reset])
        for (const input of [original, reflected(original)])
            for (const setting of options) {
                const full = liquidity(input, setting);
                for (let n = 0; n <= input.bars.length; n++) {
                    const prefix = { ...input, bars: input.bars.slice(0, n) }, out = liquidity(prefix, setting);
                    expect(out).toEqual(referenceLiquidity(prefix, setting));
                    expect(out.events).toEqual(full.events.filter(e => e.index < n));
                    expect(out.zones).toEqual(full.zones.filter(z => z.createdIndex < n).map(z => ({ ...z,
                        geometries: z.geometries.filter(g => g.index < n), activations: z.activations.filter(a => a.index < n), history: z.history.filter(e => e.index < n) })));
                }
            }
});
test('Дифференциальная проверка полных историй на воспроизводимых рядах, зеркалах и префиксах', () => {
    let seed = 891;
    for (let run = 0; run < 8; run++) {
        let close = 100;
        const rows = Array.from({ length: 45 }, () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const open = close + (seed % 17 - 8) / 10;
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            close = open + (seed % 23 - 11) / 10;
            return [open, Math.max(open, close) + .3, Math.min(open, close) - .3, close];
        });
        const original = bars(rows);
        for (const input of [original, reflected(original)])
            for (const mode of ['ticks', 'percent', 'atr'] as const) {
                const options: LiquidityOptions = { ...base, tolerance: { mode, value: mode === 'ticks' ? 3 : .3, atrPeriod: 3 }, maxAgeBars: 12, maxGroupAgeBars: 20, maxDistanceBars: 8, reactivateAfterSweepBars: 2 };
                const full = liquidity(input, options);
                expect(full).toEqual(referenceLiquidity(input, options));
                expect(new Set(full.events.map(e => e.id)).size).toBe(full.events.length);
                for (let n = 0; n <= input.bars.length; n++) {
                    const prefix = { ...input, bars: input.bars.slice(0, n) };
                    expect(liquidity(prefix, options)).toEqual(referenceLiquidity(prefix, options));
                    expect(liquidity(prefix, options).events).toEqual(full.events.filter(e => e.index < n));
                }
            }
    }
});
