import { expect, test } from 'bun:test';
import { classifyDealingRangePrice, dealingRanges } from '../src/trading-intelligence/smc/dealing-range';
import type { DealingRangeOptions } from '../src/trading-intelligence/smc/dealing-range';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
import { ascending, descending, lifecycle, expectedVersions, replacement, prices, candles, mirror } from './fixtures/dealing-range/golden';
const options = { left: 1, right: 1 };
function prefixes(input: SmcInput, p: DealingRangeOptions = options) {
    const full = dealingRanges(input, p);
    for (let n = 0; n <= input.bars.length; n++) {
        const part = dealingRanges({ ...input, bars: input.bars.slice(0, n) }, p);
        expect(part.ranges).toEqual(full.ranges.filter(r => r.index < n).map(r => ({ ...r, history: r.history.filter(e => e.index < n) })));
        expect(part.events).toEqual(full.events.filter(e => e.index < n));
        expect(part.observations).toEqual(full.observations.filter(e => e.index < n));
        expect(part.exclusions).toEqual(full.exclusions.filter(e => e.index < n));
        expect(part.confirmedPivots).toEqual(full.confirmedPivots.filter(p => p.confirmationIndex! < n));
    }
}
test('Независимые численные примеры [100,200], Fibonacci и OTE двух направлений', () => {
    for (const [input, direction, lo, hi, level] of [[ascending, 'ascending', 119, 138, 129.5], [descending, 'descending', 162, 181, 170.5]] as const) {
        const result = dealingRanges(input, options), r = result.ranges[0];
        expect(result.ranges).toHaveLength(1);
        expect({ low: r.low, high: r.high, width: r.width, eq: r.eq, direction: r.direction, ote: r.ote }).toEqual({ low: 100, high: 200, width: 100, eq: 150, direction, ote: { low: lo, high: hi, ratio: .705, level } });
        expect(r.fibonacci).toEqual(direction === 'ascending' ? [{ ratio: 0, price: 200 }, { ratio: .25, price: 175 }, { ratio: .5, price: 150 }, { ratio: .62, price: 138 }, { ratio: .705, price: 129.5 }, { ratio: .81, price: 119 }, { ratio: 1, price: 100 }] : [{ ratio: 0, price: 100 }, { ratio: .25, price: 125 }, { ratio: .5, price: 150 }, { ratio: .62, price: 162 }, { ratio: .705, price: 170.5 }, { ratio: .81, price: 181 }, { ratio: 1, price: 200 }]);
        expect([r.index, r.confirmedAt, r.availableAt, r.startIndex, r.endIndex]).toEqual([4, 300, 300, 1, 3]);
        prefixes(input);
    }
    const custom = dealingRanges(ascending, { ...options, fibonacci: [1, .5, 0, .5], ote: { start: .5, end: .75, level: .625 } }).ranges[0];
    expect(custom.fibonacci).toEqual([{ ratio: 0, price: 200 }, { ratio: .5, price: 150 }, { ratio: 1, price: 100 }]);
    expect(custom.ote).toEqual({ low: 125, high: 150, ratio: .625, level: 137.5 });
});
test('Ручная полная последовательность версий, прекращение действия, ID и времена', () => {
    const result = dealingRanges(lifecycle, options);
    expect(result.ranges.map(r => ({ index: r.index, startIndex: r.startIndex, endIndex: r.endIndex, low: r.low, high: r.high, direction: r.direction, history: r.history.map(e => [e.index, e.kind]) }))).toEqual(expectedVersions.map(x => ({ ...x, history: x.history.map(y => [...y]) })));
    expect(result.observations.map(o => [o.index, o.position, o.inOte])).toEqual([[4, 'premium', false], [5, 'equilibrium', false], [6, 'discount', true], [7, 'discount', true], [8, 'premium', true], [9, 'above-range', false], [10, 'premium', false]]);
    const first = result.ranges[0], source = 'DR-GOLD/1m/9-v1/{"left":1,"right":1,"scale":"swing","equalPolicy":"reject"}/';
    expect(first.startPivotId).toBe(source + 'low/60');
    expect(first.endPivotId).toBe(source + 'high/180');
    const context = 'DR-GOLD/1m/9-v1/{"left":1,"right":1,"scale":"swing","equalPolicy":"reject","fibonacci":[0,0.25,0.5,0.62,0.705,0.81,1],"ote":{"start":0.62,"end":0.81,"level":0.705},"tickSize":0.1}/dealing-range';
    expect(first.id).toBe(`${context}/pair/${JSON.stringify([source + 'low/60', source + 'high/180'])}`);
    expect(first.activationId).toBe(first.id + '/activation/4');
    expect(first.history[0]).toEqual({ id: first.activationId + '/created/4', rangeId: first.id, kind: 'created', index: 4, confirmedAt: 300, availableAt: 300, occurredAt: 240, close: 160, position: 'premium' });
    prefixes(lifecycle);
    prefixes(mirror(lifecycle));
});
test('Последний однотипный high заменяется даже менее высоким; прежняя геометрия неизменна', () => {
    const r = dealingRanges(replacement, options);
    expect(r.ranges.map(r => [r.index, r.low, r.high, r.endIndex])).toEqual([[4, 100, 200, 3], [6, 100, 190, 5]]);
    expect(r.ranges[0].history.map(e => [e.index, e.kind])).toEqual([[4, 'created'], [6, 'superseded']]);
    prefixes(replacement);
    prefixes(mirror(replacement));
});
test('Пробои close, касания границ, цена EQ±epsilon и снаружи', () => {
    const input = prices([150, 100, 160, 200, 160, 99, 98, 97]), r = dealingRanges(input, options);
    expect(r.ranges).toHaveLength(1);
    expect(r.events.map(e => [e.index, e.kind])).toEqual([[4, 'created'], [5, 'broken-down']]);
    expect(r.observations.map(o => o.index)).toEqual([4, 5]);
    prefixes(input);
    prefixes(mirror(input));
    for (const [price, state] of [[99, 'below-range'], [100, 'discount'], [130, 'discount'], [150, 'equilibrium'], [170, 'premium'], [200, 'premium'], [201, 'above-range'], [150 + 5e-11, 'equilibrium'], [150 + 2e-10, 'premium']] as const)
        expect(classifyDealingRangePrice(ascending, 100, 200, price)).toBe(state);
    const touch = prices([150, 100, 160, 200, 160, 100]);
    expect(dealingRanges(touch, options).events.map(e => e.kind)).toEqual(['created']);
});
test('Внешняя свеча с двумя pivot исключена без искусственного порядка', () => {
    const input = candles([[150, 160, 140, 150], [150, 200, 100, 150], [150, 160, 140, 150]]), r = dealingRanges(input, options);
    expect(r.confirmedPivots.map(p => [p.index, p.kind, p.confirmationIndex])).toEqual([[1, 'high', 2], [1, 'low', 2]]);
    expect(r.ranges).toHaveLength(0);
    expect(r.exclusions.map(e => [e.index, e.reason, e.pivotIds.length])).toEqual([[2, 'ambiguous-same-index', 2]]);
    prefixes(input);
});
test('Нулевая/инвертированная геометрия не публикуется; close вне пары на подтверждении', () => {
    // Равные соседние low80 не подтверждаются; новый high заменяет200 на90/100.
    for (const high of [90, 100]) {
        const invalid = prices([150, 100, 160, 200, 160, 80, 80, high, 70]);
        const result = dealingRanges(invalid, options);
        expect(result.exclusions.at(-1)).toMatchObject({ index: 8, reason: 'invalid-geometry' });
        expect(result.ranges).toHaveLength(1);
        prefixes(invalid);
        prefixes(mirror(invalid));
    }
    expect(() => classifyDealingRangePrice(ascending, 100, 100, 100)).toThrow();
    const outside = prices([150, 100, 160, 200, 90]);
    expect(dealingRanges(outside, options).ranges).toHaveLength(0);
    expect(dealingRanges(outside, options).exclusions.at(-1)?.reason).toBe('outside-on-confirmation');
    prefixes(outside);
});
test('Закрытый известный префикс, задержки, пакетные данные, открытая свеча', () => {
    const packet = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 10000 })) };
    prefixes(packet);
    expect(dealingRanges(packet, options).ranges[0]).toMatchObject({ index: 4, confirmedAt: 300, availableAt: 10000 });
    const delayed = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: i === 3 ? 9000 : b.availableAt })) };
    prefixes(delayed);
    expect(dealingRanges(delayed, options).ranges[0].availableAt).toBe(9000);
    expect(dealingRanges({ ...delayed, asOf: 1000 }, options).ranges).toHaveLength(0);
    const opened = { ...lifecycle, bars: lifecycle.bars.map((b, i) => ({ ...b, closed: i !== 4 })) };
    expect(dealingRanges(opened, options).ranges).toHaveLength(0);
    const changed = { ...opened, bars: opened.bars.map((b, i) => i === 4 ? { ...b, high: 1000, low: -1000 } : b) };
    expect(dealingRanges(changed, options)).toEqual(dealingRanges(opened, options));
    prefixes(opened);
});
test('Канонические настройки, tickSize, версии, asOf, зеркала и недостаточная история', () => {
    const base = dealingRanges(lifecycle, options);
    expect(dealingRanges(lifecycle, { right: 1, left: 1 })).toEqual(base);
    expect(dealingRanges(ascending, { ...options, fibonacci: [0, .5, 1] })).toEqual(dealingRanges(ascending, { fibonacci: [1, .5, 0, .5], right: 1, left: 1 }));
    expect(dealingRanges({ ...lifecycle, asOf: 10000 }, options)).toEqual(base);
    const m = dealingRanges(mirror(ascending), options).ranges[0];
    expect([m.low, m.high, m.eq, m.direction, m.ote.low, m.ote.high, m.ote.level]).toEqual([-200, -100, -150, 'descending', -138, -119, -129.5]);
    for (const changed of [{ ...lifecycle, tickSize: .2 }, { ...lifecycle, version: '9-v2' }]) {
        const other = dealingRanges(changed, options);
        expect(other.ranges[0].id).not.toBe(base.ranges[0].id);
        expect(other.events[0].id).not.toBe(base.events[0].id);
        prefixes(changed);
    }
    for (const input of [prices([]), prices([100]), prices([100, 100, 100, 100])])
        expect(dealingRanges(input, options).ranges).toHaveLength(0);
    const asymmetric = prices([170, 150, 100, 160, 200, 150, 130]);
    for (const [left, right, index] of [[2, 1, 5], [1, 2, 6]]) {
        expect(dealingRanges(asymmetric, { left, right }).ranges[0]).toMatchObject({ index, startIndex: 2, endIndex: 4, low: 100, high: 200 });
        prefixes(asymmetric, { left, right });
        prefixes(mirror(asymmetric), { left, right });
    }
});
test('Некорректные параметры и цены отклоняются', () => {
    for (const p of [{ left: 0 }, { right: 1.5 }, { fibonacci: [NaN] }, { fibonacci: Array(2) }, { fibonacci: [1.1] }, { ote: { start: .9, end: .1 } }, { ote: { level: 2 } }])
        expect(() => dealingRanges(ascending, p)).toThrow();
    expect(() => classifyDealingRangePrice(ascending, 100, 200, Infinity)).toThrow();
});
