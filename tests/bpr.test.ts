import { describe, expect, test } from 'bun:test';
import { balancedPriceRanges, fairValueGaps } from '../src/trading-intelligence/smc';
import type { BprOptions, SmcInput } from '../src/trading-intelligence/smc';
import { referenceBpr } from './helpers/bpr-reference';
import { candles, expected, lifecycle, mirror, setup } from './fixtures/bpr/golden';
const basic = (last: number[] = [12, 12, 11.5, 12], middle: number[] = [16, 17, 16, 16]) => candles([[9, 10, 8, 9], middle, [14, 15, 14, 14.5], last]);
function prefixes(input: SmcInput, options: BprOptions = {}) {
    const full = balancedPriceRanges(input, options);
    for (let n = 0; n <= input.bars.length; n++) {
        const data = { ...input, bars: input.bars.slice(0, n) };
        const actual = balancedPriceRanges(data, options);
        expect(actual).toEqual(referenceBpr(data, options));
        expect(actual.events).toEqual(full.events.filter(e => e.index < n));
        expect(actual.zones).toEqual(full.zones.filter(z => z.index < n).map(z => ({ ...z, history: z.history.filter(e => e.index < n) })));
    }
}
describe('BPR — независимые OHLC эталоны', () => {
    test('ручная геометрия, времена, ID родителей и отдельные пространства идентичности', () => {
        const input = basic(), r = balancedPriceRanges(input), z = r.zones[0];
        expect(r.zones).toHaveLength(1);
        expect([z.low, z.high, z.width, z.ce]).toEqual([12, 14, 2, 13]);
        expect([z.index, z.confirmationIndex, z.confirmedAt, z.availableAt, z.createdAt]).toEqual([3, 3, 240, 240, 180]);
        expect([z.direction, z.lastParentDirection, z.parentConfirmationIndices]).toEqual(['neutral', 'bearish', [2, 3]]);
        expect(z.bullishFvgId).toBe(r.sourceFvgs[0].id);
        expect(z.bearishFvgId).toBe(r.sourceFvgs[1].id);
        const context = 'BPR-SYNTH/1m/bpr-gold-1/{"minFvgTicks":1,"fvgDisplacement":null,"minWidthTicks":1,"membershipMode":"simultaneously-active","parentPolicy":"independent","tickSize":0.1}/bpr';
        expect(z.pairId).toBe(`${context}/pair/${JSON.stringify([r.sourceFvgs[0].id, r.sourceFvgs[1].id])}`);
        expect(z.id).toBe(`${z.pairId}/zone`);
        expect(z.activationId).toBe(`${z.id}/activation/3`);
        expect(z.history[0].id).toBe(`${z.activationId}/created/3`);
        expect(z.history).toHaveLength(1);
        prefixes(input);
        prefixes(mirror(input));
    });
    test('вложение допустимо; равные зоны и охватывающий новый родитель исключены текущим filled/invalidated', () => {
        const nested = basic([11, 11, 10.9, 11], [13, 17, 13, 16]);
        expect(balancedPriceRanges(nested).zones.map(z => [z.low, z.high])).toEqual([[11, 13]]);
        for (const input of [basic([10, 10, 10, 10], [14, 17, 14, 16]), basic([9, 9, 8, 9]), basic([10, 10, 10, 10]), basic([14, 14, 13.9, 14]), basic([15, 15, 14.9, 15])]) {
            expect(balancedPriceRanges(input).zones).toHaveLength(0);
            prefixes(input);
            prefixes(mirror(input));
        }
        prefixes(nested);
        prefixes(mirror(nested));
    });
    test('все пары, положительная минимальная ширина, включительная дистанция', () => {
        const input = candles([...setup, [13.5, 13.5, 13.4, 13.5]]);
        expect(balancedPriceRanges(input).zones.map(z => [z.low, z.high])).toEqual([[13.5, 14], [13.5, 16]]);
        expect(balancedPriceRanges(input, { minWidthTicks: 5 }).zones).toHaveLength(2);
        expect(balancedPriceRanges(input, { minWidthTicks: 6 }).zones).toHaveLength(1);
        expect(balancedPriceRanges(input, { minWidthTicks: 26 }).zones).toHaveLength(0);
        expect(balancedPriceRanges(input, { maxFormationDistanceBars: 2 }).zones.map(z => z.parentConfirmationIndices)).toEqual([[3, 5]]);
        expect(balancedPriceRanges(input, { maxFormationDistanceBars: 0 }).zones).toHaveLength(0);
        for (const options of [{}, { minWidthTicks: 6 }, { maxFormationDistanceBars: 2 }, { maxAgeBars: 1 }]) {
            prefixes(input, options);
            prefixes(mirror(input), options);
        }
    });
    test('нейтральная история обеих сторон, самостоятельность от родителей, gap и неизвестный порядок', () => {
        const r = balancedPriceRanges(lifecycle), z = r.zones.find(z => z.parentConfirmationIndices.join() === '2,5')!;
        expect(z.history.map(e => [e.index, e.state, e.kind])).toEqual(expected.map(e => [...e]));
        expect(z.history.find(e => e.index === 9)).toMatchObject({ overlap: true, coversRange: true, touchesLow: true, touchesHigh: true, intrabarOrder: 'unknown' });
        expect(z.history.find(e => e.index === 8)).toMatchObject({ overlap: false, gap: true });
        expect(new Set(r.zones.map(z => z.pairId)).size).toBe(r.zones.length);
        expect(r.sourceFvgs[0].transitions.at(-1)!.state).toBe('filled');
        prefixes(lifecycle);
        prefixes(mirror(lifecycle));
        prefixes(lifecycle, { maxAgeBars: 2 });
        expect(balancedPriceRanges(lifecycle, { maxAgeBars: 2 }).zones[0].history.at(-1)).toMatchObject({ index: 8, state: 'expired', kind: 'expired' });
    });
    test('точные касания, повторный контакт и отсутствие дубликатов', () => {
        const input = candles([...basic().bars.map(b => [b.open, b.high, b.low, b.close]), [14, 14, 14, 14], [14, 14, 14, 14], [13, 13.5, 12.5, 13], [12, 12, 12, 12]]);
        const h = balancedPriceRanges(input).zones[0].history;
        expect(h.map(e => [e.index, e.kind])).toEqual([[3, 'created'], [4, 'touch'], [6, 'enter'], [7, 'touch']]);
        prefixes(input);
        prefixes(mirror(input));
    });
    test('пакетные, задержанные, открытые данные, asOf и каждый префикс', () => {
        const batch = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 10000 })) };
        prefixes(batch);
        const delayed = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: i === 4 ? 5000 : b.availableAt })) };
        prefixes(delayed);
        const notYet = { ...delayed, asOf: 1000 };
        expect(balancedPriceRanges(notYet).zones).toHaveLength(0);
        const opened = { ...lifecycle, bars: lifecycle.bars.map((b, i) => ({ ...b, closed: i !== 7 })) };
        expect(balancedPriceRanges(opened)).toEqual(balancedPriceRanges({ ...opened, bars: opened.bars.slice(0, 7) }));
        const changed = { ...opened, bars: opened.bars.map((b, i) => i === 7 ? { ...b, high: 100, low: 0 } : b) };
        expect(balancedPriceRanges(changed)).toEqual(balancedPriceRanges(opened));
        prefixes(opened);
    });
    test('tickSize, каноничность, версии и идемпотентность', () => {
        const input = basic([12.5, 12.5, 12.4, 12.5]), p = { minWidthTicks: 10, maxAgeBars: 3 };
        const fine = balancedPriceRanges(input, p), coarse = balancedPriceRanges({ ...input, tickSize: .2 }, p);
        expect(fine.zones).toHaveLength(1);
        expect(coarse.zones).toHaveLength(0);
        const other = balancedPriceRanges({ ...input, tickSize: .2 });
        for (const field of ['id', 'pairId', 'activationId'] as const)
            expect(other.zones[0][field]).not.toBe(balancedPriceRanges(input).zones[0][field]);
        expect(other.events[0].id).not.toBe(balancedPriceRanges(input).events[0].id);
        expect(fine).toEqual(balancedPriceRanges(input, { maxAgeBars: 3, minWidthTicks: 10 }));
        expect(fine).toEqual(balancedPriceRanges(input, p));
        expect(balancedPriceRanges({ ...input, version: 'revision-2' }, p).zones[0].id).not.toBe(fine.zones[0].id);
        prefixes(input, p);
        prefixes({ ...input, tickSize: .2 }, p);
    });
    test('масштабы цен, отрицательные цены, численные границы', () => {
        for (const scale of [1e-8, 1, 1e8])
            for (const sign of [1, -1]) {
                const base = sign < 0 ? mirror(lifecycle) : lifecycle;
                const scaled = { ...base, tickSize: base.tickSize * scale, bars: base.bars.map(b => ({ ...b, open: b.open * scale, high: b.high * scale, low: b.low * scale, close: b.close * scale })) };
                prefixes(scaled);
            }
        expect(balancedPriceRanges(basic(), { minWidthTicks: 20 }).zones).toHaveLength(1);
        expect(balancedPriceRanges(basic(), { minWidthTicks: 20.001 }).zones).toHaveLength(0);
    });
    test('дифференциальная проверка полных случайных историй и зеркал', () => {
        let seed = 43;
        const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32);
        for (let k = 0; k < 8; k++) {
            let price = 10;
            const rows = [];
            for (let i = 0; i < 35; i++) {
                const open = price;
                price += Math.floor(rand() * 11) - 5;
                rows.push([open, Math.max(open, price) + rand(), Math.min(open, price) - rand(), price]);
            }
            const input = candles(rows);
            for (const p of [{}, { maxFormationDistanceBars: 8, maxAgeBars: 5 }, { minWidthTicks: 0 }]) {
                prefixes(input, p);
                prefixes(mirror(input), p);
            }
        }
    });
    test('независимые родители, одновременность и канонические параметры зависимости', () => {
        const input = candles([...setup, [13.5, 13.5, 13.4, 13.5], [14, 15, 13, 14]]);
        const result = balancedPriceRanges(input);
        expect(result.sourceFvgs).toEqual(fairValueGaps(input));
        const created = result.events.filter(e => e.kind === 'created');
        expect(created).toHaveLength(2);
        expect(created[0].simultaneousId).toBe(created[1].simultaneousId);
        expect(created[0].zoneId).not.toBe(created[1].zoneId);
        const a = { fvgDisplacement: { period: 1, bodyRatio: .1, atrMultiple: .1 }, minWidthTicks: 0 };
        const b = { minWidthTicks: 0, fvgDisplacement: { atrMultiple: .1, bodyRatio: .1, period: 1 } };
        expect(balancedPriceRanges(input, a)).toEqual(balancedPriceRanges(input, b));
        prefixes(input, a);
        const received = { ...basic(), asOf: 1000, bars: basic().bars.map((b, i) => ({ ...b, availableAt: i === 2 ? 900 : b.availableAt })) };
        expect(balancedPriceRanges(received).zones[0]).toMatchObject({ confirmedAt: 240, availableAt: 900, index: 3 });
        expect(balancedPriceRanges({ ...received, asOf: 2000 })).toEqual(balancedPriceRanges(received));
    });
    test('неверные параметры отвергаются', () => {
        for (const p of [{ minWidthTicks: -1 }, { maxAgeBars: 0 }, { maxFormationDistanceBars: 1.5 }, { minWidthTicks: Infinity }, { membershipMode: 'historical' }])
            expect(() => balancedPriceRanges(basic(), p as BprOptions)).toThrow();
    });
});
