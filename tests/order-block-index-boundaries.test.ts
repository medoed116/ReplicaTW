import { expect, test } from 'bun:test';
import { orderBlocks, prepareOrderBlocks, type OrderBlockOptions, type OrderBlockResult, type SmcInput } from '../src/trading-intelligence/smc';
import { obCandles, obImpulse, obLifecycle, obMirror, obPivot } from './fixtures/order-block/golden';
import { referenceOrderBlocks } from './helpers/order-block-reference';
const sourceRows = obLifecycle.bars.slice(0, 7).map(bar => [bar.open, bar.high, bar.low, bar.close]);
const options: OrderBlockOptions = {
    structures: [{ pivot: obPivot }],
    displacement: obImpulse,
    breaker: { enabled: false },
};
function historicalPart(full: OrderBlockResult, length: number): OrderBlockResult {
    return {
        ...full,
        candidates: full.candidates.filter(candidate => candidate.createdIndex < length).map(candidate => ({
            ...candidate,
            history: candidate.history.filter(event => event.index < length),
        })),
        zones: full.zones.filter(zone => zone.createdIndex < length).map(zone => ({
            ...zone,
            history: zone.history.filter(event => event.index < length),
        })),
        breakerCandidates: full.breakerCandidates.filter(candidate => candidate.createdIndex < length).map(candidate => ({
            ...candidate,
            history: candidate.history.filter(event => event.index < length),
        })),
        events: full.events.filter(event => event.index < length),
    };
}
/** Индекс сравнивается с отдельным линейным вычислителем, затем проверяется
 * неизменность полной истории каждого префикса, включая времена и ссылки ID. */
function checkHistory(input: SmcInput, supplied: OrderBlockOptions): OrderBlockResult {
    const full = orderBlocks(input, supplied);
    expect(full).toEqual(referenceOrderBlocks(prepareOrderBlocks(input, supplied)));
    for (let length = 0; length <= input.bars.length; length++) {
        const prefix = { ...input, bars: input.bars.slice(0, length) };
        const actual = orderBlocks(prefix, supplied);
        expect(actual).toEqual(referenceOrderBlocks(prepareOrderBlocks(prefix, supplied)));
        expect(actual).toEqual(historicalPart(full, length));
    }
    return full;
}
test('Ручной эталон: полный вход в epsilon дальней границы после частичного проникновения', () => {
    // У исходного bullish OB [12.8,13.2] epsilon=1e-10. На баре 7
    // расстояние до far=1.5*epsilon, на 8 — 0.75*epsilon. Второй шаг
    // меньше epsilon, но должен дать full из-за попадания в окно far.
    const original = obCandles([
        ...sourceRows,
        [13.3, 13.4, 12.8 + 1.5e-10, 13.3],
        [13.3, 13.4, 12.8 + .75e-10, 13.3],
    ]);
    for (const input of [original, obMirror(original)]) {
        const result = checkHistory(input, options);
        expect(result.zones[0].history.map(event => [event.index, event.kind, event.state])).toEqual([
            [6, 'confirmed', 'fresh'],
            [7, 'partial', 'partial'],
            [8, 'full', 'full'],
        ]);
        expect(result.zones[0].history.at(-1)!.depth).toBe(1);
        expect(result.zones[0].history.at(-1)!.overlap).toBe(true);
        expect(result.zones[0].history.at(-1)!.gap).toBe(false);
    }
});
test('98 зеркальных комбинаций двух экстремумов около epsilon дальней границы', () => {
    const offsets = [.25, .75, 1, 1.25, 1.5, 2, 3];
    for (const first of offsets)
        for (const second of offsets) {
            const original = obCandles([
                ...sourceRows,
                [13.3, 13.4, 12.8 + first * 1e-10, 13.3],
                [13.3, 13.4, 12.8 + second * 1e-10, 13.3],
            ]);
            for (const input of [original, obMirror(original)])
                checkHistory(input, options);
        }
});
test('288 границ invalidation: close/wick, at-least/beyond, дробные тики и зеркало', () => {
    const epsilonOffsets = [-2, -1.1, -1, -.9, 0, .9, 1, 1.1, 2];
    for (const ticks of [0, .5, 1, 2.5])
        for (const offset of epsilonOffsets) {
            // На баре 7 зона уже имеет depth=1. На 8 может сработать только
            // индекс отмены: глубина больше не растёт и контакт не прерывался.
            const probe = 12.8 - ticks * .1 + offset * 1e-10;
            for (const mode of ['close', 'wick'] as const) {
                const last = mode === 'close'
                    ? [13.3, 13.4, Math.min(probe, 12.8) - .1, probe]
                    : [13.3, 13.4, probe, 13.3];
                const original = obCandles([...sourceRows, [13.3, 13.4, 12.8, 13.3], last]);
                for (const comparison of ['at-least', 'beyond'] as const) {
                    const supplied: OrderBlockOptions = { ...options, invalidation: { mode, ticks, comparison } };
                    for (const input of [original, obMirror(original)]) {
                        const result = checkHistory(input, supplied);
                        // Эти два крайних случая имеют однозначные ручные ожидания,
                        // независимо от пограничной двоичной ошибки на ±epsilon.
                        if (offset === -2) {
                            expect(result.zones[0].history.map(event => [event.index, event.state])).toEqual([
                                [6, 'fresh'], [7, 'full'], [8, 'invalidated'],
                            ]);
                        }
                        if (offset === 2) {
                            expect(result.zones[0].history.map(event => [event.index, event.state])).toEqual([
                                [6, 'fresh'], [7, 'full'],
                            ]);
                        }
                    }
                }
            }
        }
});
