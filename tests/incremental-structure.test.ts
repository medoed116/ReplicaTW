import { expect, test } from 'bun:test';
import { IncrementalStructureEngine, structure } from '../src/trading-intelligence/smc';
import type { SmcInput, PivotOptions, StructureOptions } from '../src/trading-intelligence/smc/contracts';
import { referenceStructure } from './helpers/structure-reference';
import { candles, prices, pivotOptions, structureEvents, protectedEvents } from './fixtures/smc-validation/structure';
import { candles as ohlc, mirror } from './fixtures/ifvg/golden';
function prefixes(input: SmcInput, p: PivotOptions, options: StructureOptions | number = {}) {
    const e = new IncrementalStructureEngine({ ...input, bars: [] }, p, options), saved: {
        value: ReturnType<typeof structure>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        const part = { ...input, bars: input.bars.slice(0, n) }, value = e.snapshot();
        expect(value).toEqual(structure(part, p, options));
        expect(value).toEqual(referenceStructure(part, p, options));
        for (const s of saved)
            expect(JSON.stringify(s.value)).toBe(s.json);
        saved.push({ value, json: JSON.stringify(value) });
        for (const state of value.states)
            if (state.highLevel)
                expect(state.highLevel.pivot).toBe(state.high);
    }
    return e.snapshot();
}
test('Полные prefixes/original oracle: last/protected, beyond/at-least, legacy, dual/EH/EL/mirrors', () => {
    const dual = ohlc([[10, 11, 9, 10], [10, 15, 5, 10], [10, 12, 8, 10], [10, 12, 8, 10], [10, 17, 4, 10], [10, 13, 7, 10], [10, 14, 6, 10]]);
    for (const input of [candles(prices), dual])
        for (const data of [input, mirror(input)])
            for (const [left, right] of [[1, 1], [1, 3], [3, 1]])
                for (const scale of ['swing', 'internal'] as const)
                    for (const options of [0, 1, {}, { changeLevel: 'protected' as const }, { breakTicks: 0, breakComparison: 'beyond' as const }])
                        prefixes(data, { ...pivotOptions, left, right, scale }, options);
    const input = candles(prices);
    for (const changeLevel of ['last', 'protected'] as const) {
        const r = prefixes(input, pivotOptions, { changeLevel });
        expect(r.events.map(e => [e.kind, input.bars.findIndex(b => b.time === e.pivotTime), e.index, e.price, e.direction])).toEqual(changeLevel === 'last' ? structureEvents : protectedEvents);
    }
});
test('Реактивация ранее пробитого high=14 и циклы, численные границы', () => {
    const input = ohlc([...prices.slice(0, 7).map(p => [p, p, p, p]), [14.1, 15, 9.9, 9.9], [14.2, 15, 14.2, 14.2]]);
    for (const data of [input, mirror(input)]) {
        const r = prefixes(data, pivotOptions, { changeLevel: 'protected' });
        expect(r.events.filter(e => e.kind === 'CHoCH').map(e => e.index)).toEqual([7, 8]);
    }
    for (const close of [14, 14.05, 14.1, 14.2])
        prefixes(candles([...prices.slice(0, 6), close]), pivotOptions);
    for (const scale of [1e-6, 1e6]) {
        const data = { ...input, tickSize: input.tickSize * scale, bars: input.bars.map(b => ({ ...b, open: b.open * scale, high: b.high * scale, low: b.low * scale, close: b.close * scale })) };
        prefixes(data, pivotOptions, { changeLevel: 'protected' });
    }
});
test('Open/delayed/packet/asOf, reset/options/context/revision, snapshots', () => {
    const original = candles(prices);
    for (const packet of [false, true]) {
        const input = { ...original, asOf: 10000, bars: original.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) };
        const e = new IncrementalStructureEngine({ ...input, bars: [], asOf: 0 }, pivotOptions, { changeLevel: 'protected' });
        e.append(input.bars.slice(0, 4), 200);
        e.append(input.bars.slice(4), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            expect(e.snapshot()).toEqual(referenceStructure({ ...input, asOf }, pivotOptions, { changeLevel: 'protected' }));
        }
    }
    const open = { ...original, bars: original.bars.map((b, i) => i === 5 ? { ...b, closed: false } : b) };
    const e = new IncrementalStructureEngine(open, pivotOptions), old = e.snapshot(), json = JSON.stringify(old);
    e.updateOpen(5, { ...open.bars[5], high: 100 }, open.asOf);
    expect(e.snapshot()).toEqual(structure(open, pivotOptions));
    e.updateOpen(5, original.bars[5], open.asOf);
    expect(e.snapshot()).toEqual(referenceStructure(original, pivotOptions));
    expect(JSON.stringify(old)).toBe(json);
    const changed = { ...original, bars: original.bars.map((b, i) => i === 0 ? { ...b, high: 99 } : b) };
    expect(() => e.updateSnapshot(changed)).toThrow();
    expect(() => e.updateSnapshot({ ...original, tickSize: .2 })).toThrow();
    for (const options of [1, { changeLevel: 'protected' as const }]) {
        e.reset({ ...changed, version: 'v2' }, { ...pivotOptions, right: 2 }, options);
        expect(e.snapshot()).toEqual(referenceStructure({ ...changed, version: 'v2' }, { ...pivotOptions, right: 2 }, options));
    }
    const s = new IncrementalStructureEngine({ ...original, bars: [], asOf: 0 }, pivotOptions);
    for (const asOf of [180, 400, original.asOf]) {
        s.updateSnapshot({ ...original, asOf });
        expect(s.snapshot()).toEqual(referenceStructure({ ...original, asOf }, pivotOptions));
    }
});
