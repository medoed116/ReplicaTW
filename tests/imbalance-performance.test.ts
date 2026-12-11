import { expect, test } from 'bun:test';
import { inverseFairValueGaps } from '../src/trading-intelligence/smc/ifvg';
import { balancedPriceRanges } from '../src/trading-intelligence/smc/bpr';
import { fairValueGaps } from '../src/trading-intelligence/smc/fvg';
import { referenceIfvg } from './helpers/ifvg-reference';
import { imbalanceInput, imbalanceScenarios } from './fixtures/imbalance/performance';
import { mirror } from './fixtures/ifvg/golden';
test('Стрессовые генераторы действительно создают живые источники, массовые инверсии, контакты и пары', () => {
    for (const scenario of imbalanceScenarios) {
        const data = imbalanceInput(500, scenario), r = inverseFairValueGaps(data.input, data.ifvg);
        if (scenario === 'long-sources')
            expect(fairValueGaps(data.input).filter(z => !['filled', 'invalidated'].includes(z.transitions.at(-1)!.state)).length).toBeGreaterThan(450);
        if (scenario === 'constant-contact' || scenario === 'active-ifvg')
            expect(r.zones.filter(z => !['invalidated', 'expired'].includes(z.history.at(-1)!.state)).length).toBeGreaterThan(150);
        if (scenario === 'constant-contact') {
            expect(r.zones.filter(z => z.history.at(-1)!.state === 'full').length).toBeGreaterThan(150);
            expect(r.zones.every(z => z.history.length === 2)).toBe(true); // fresh, затем full; не по событию на каждый постоянный контакт.
        }
        if (scenario === 'mass-inversion') {
            expect(r.zones.length).toBeGreaterThan(250);
            const simultaneous = new Map<number, number>();
            for (const c of r.candidates)
                simultaneous.set(c.createdIndex, (simultaneous.get(c.createdIndex) ?? 0) + 1);
            expect(Math.max(...simultaneous.values())).toBeGreaterThanOrEqual(20);
        }
        if (scenario === 'many-bpr')
            expect(balancedPriceRanges(data.input, data.bpr).zones.length).toBeGreaterThan(350);
    }
});
test('Раздельные фронты IFVG сохраняют полную историю постоянного контакта и зеркала', () => {
    const data = imbalanceInput(500, 'constant-contact');
    for (const input of [data.input, mirror(data.input)])
        expect(inverseFairValueGaps(input, data.ifvg)).toEqual(referenceIfvg(input, data.ifvg));
});
test('Каждый префикс: full, окончание контакта, повторный вход, отмена, expiry', () => {
    const data = imbalanceInput(60, 'constant-contact');
    const rows = [[90, 90.1, 89, 90], [90, 125, 89, 90], [130, 131, 130, 131], [90, 125, 89, 90]];
    const input = { ...data.input, asOf: 10000, bars: [...data.input.bars, ...rows.map(([open, high, low, close], k) => ({ open, high, low, close, volume: 1, time: (60 + k) * 60, closeTime: (61 + k) * 60, availableAt: (61 + k) * 60, closed: true }))] };
    for (const original of [input, mirror(input)])
        for (const options of [data.ifvg, { ...data.ifvg, maxAgeBars: 25 }]) {
            const full = inverseFairValueGaps(original, options);
            for (let count = 0; count <= original.bars.length; count++) {
                const prefix = { ...original, bars: original.bars.slice(0, count) }, actual = inverseFairValueGaps(prefix, options);
                expect(actual).toEqual(referenceIfvg(prefix, options));
                expect(actual.zones).toEqual(full.zones.filter(z => z.createdIndex < count).map(z => ({ ...z, history: z.history.filter(e => e.index < count) })));
            }
        }
});
test('Фронт глубины не пропускает full при приросте меньше epsilon', () => {
    const e = 1e-10;
    const rows = [[9, 10, 8, 9], [11, 13, 11, 12], [14, 15, 14, 14.5], [14, 15, 10, 14], [9.5, 10, 9, 9], [9.5, 10, 9, 9.5], [9.5, 14 - 1.5 * e, 9, 9.5], [9.5, 14 - .75 * e, 9, 9.5]];
    const input = imbalanceInput(rows.length, 'ordinary').input;
    input.bars = rows.map(([open, high, low, close], i) => ({ ...input.bars[i], open, high, low, close }));
    input.tickSize = .1;
    for (const original of [input, mirror(input)]) {
        const full = inverseFairValueGaps(original);
        expect(full.zones[0].history.map(t => [t.index, t.state])).toEqual([[5, 'fresh'], [6, 'partial'], [7, 'full']]);
        for (let n = 0; n <= rows.length; n++) {
            const prefix = { ...original, bars: original.bars.slice(0, n) };
            expect(inverseFairValueGaps(prefix)).toEqual(referenceIfvg(prefix));
        }
    }
});
