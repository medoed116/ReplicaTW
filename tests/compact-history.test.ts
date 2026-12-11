import { expect, test } from 'bun:test';
import { packCompactHistory, restoreCompactHistory } from '../src/trading-intelligence/smc/compact-history';
import { fairValueGaps, inverseFairValueGaps, balancedPriceRanges, liquidity, orderBlocks, dealingRanges } from '../src/trading-intelligence/smc';
import { imbalanceInput } from './fixtures/imbalance/performance';
import { lifecycle as rangeLifecycle } from './fixtures/dealing-range/golden';
import { obLifecycle, obPivot, obImpulse } from './fixtures/order-block/golden';
function round<T>(original: T): T { const packed = packCompactHistory(original); expect(packCompactHistory(original)).toEqual(packed); const restored = restoreCompactHistory<T>(JSON.parse(JSON.stringify(packed))); expect(restored).toEqual(original); return restored; }
test('Полные production результаты FVG/IFVG/BPR/Liquidity/OB/Dealing Range и пустые результаты', () => {
    const x = imbalanceInput(80, 'many-bpr'), input = x.input;
    const results = [fairValueGaps(input), inverseFairValueGaps(input, x.ifvg), balancedPriceRanges(input, x.bpr), liquidity(input), orderBlocks(obLifecycle, { structures: [{ pivot: obPivot }], displacement: obImpulse }), dealingRanges(rangeLifecycle, { left: 1, right: 1 })];
    for (const result of results)
        round(result);
    const bpr = balancedPriceRanges(input, x.bpr), restored = round(bpr);
    expect(restored.zones.length).toBeGreaterThan(0);
    expect(restored.zones[0].history[0]).toBe(restored.events.find(e => e.id === bpr.zones[0].history[0].id));
    const empty = { ...input, bars: [] };
    for (const result of [fairValueGaps(empty), inverseFairValueGaps(empty), balancedPriceRanges(empty), liquidity(empty), orderBlocks(empty), dealingRanges(empty)])
        round(result);
});
test('Alias, cycles, holes, optional/undefined, null prototypes и специальные числа', () => {
    const shared = { id: 'ID/A', absent: undefined }, array = Array(3);
    array[1] = undefined;
    array[2] = shared;
    const original: any = { a: shared, b: shared, array, present: undefined, numbers: [-0, NaN, Infinity, -Infinity], nullObject: Object.create(null) };
    original.self = original;
    const restored = round(original);
    expect(restored.a).toBe(restored.b);
    expect(restored.array[2]).toBe(restored.a);
    expect(restored.self).toBe(restored);
    expect(0 in restored.array).toBe(false);
    expect(1 in restored.array).toBe(true);
    expect(Object.hasOwn(restored, 'present')).toBe(true);
    expect(Object.hasOwn(restored, 'missing')).toBe(false);
    expect(Object.getPrototypeOf(restored.nullObject)).toBeNull();
    expect(Object.is(restored.numbers[0], -0)).toBe(true);
});
test('Только явно объявленные ID-поля: текст и пользовательские массивы не превращаются в ссылки', () => {
    const original = { id: 'a', zoneId: 'a', nested: { id: 'b', sourceFvgId: 'a' }, pivotIds: ['a', 'b'], message: 'a', description: 'id/b', text: ['a', 'b'], value: 0, tuple: ['i', 0] };
    const packed = packCompactHistory(original);
    expect(packed.ids).toEqual(['a', 'b']);
    expect(JSON.stringify(packed)).toContain('["message","a"]');
    expect(JSON.stringify(packed)).toContain('["description","id/b"]');
    round(original);
    const a = packCompactHistory({ id: 'ab', otherId: 'a', ownerId: 'a' });
    expect(a.ids).toEqual(['ab', 'a']);
    expect(a.ids[0]).not.toBe(a.ids[1]);
});
test('Некорректный формат, ссылки, коллизии, теги и неподдержанные значения отвергаются', () => {
    const valid = packCompactHistory({ id: 'x' });
    for (const bad of [{ ...valid, version: 2 }, { ...valid, ids: Array(1) }, { ...valid, ids: ['x', 'x'] }, { ...valid, root: ['r', 999] }, { ...valid, root: ['i', -1] }, { ...valid, root: ['u', 0] }, { ...valid, root: ['n', 'bad'] }, { ...valid, nodes: [[0, [['x', 1], ['x', 2]]]] }, { ...valid, nodes: [[1, 1, [['2', 1]]]] }, { ...valid, nodes: [[1, 1, [['length', 1]]]] }, { ...valid, root: Infinity }])
        expect(() => restoreCompactHistory(bad)).toThrow();
    for (const bad of [new Date(), new Map(), () => 0, Symbol('x'), Object.defineProperty({}, 'x', { get: () => 1, enumerable: true }), Object.freeze({ x: 1 })])
        expect(() => packCompactHistory(bad)).toThrow();
    const object = JSON.parse('{"__proto__":{"id":"safe"}}'), r = round(object);
    expect(Object.getPrototypeOf(r)).toBe(Object.prototype);
    expect(Object.hasOwn(r, '__proto__')).toBe(true);
});
