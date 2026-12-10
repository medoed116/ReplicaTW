import type { SmcInput } from '../../../src/trading-intelligence/smc';
/** Полные OHLC и ожидания заданы до реализации Order Block Engine.
 * При отражении p -> -p все события и геометрия зеркальны. */
export function obCandles(rows: readonly (readonly number[])[], version = 'ob-golden-1'): SmcInput {
    return {
        symbol: 'OB-SYNTH', timeframe: '1m', tickSize: 0.1, version, asOf: rows.length * 60,
        bars: rows.map(([open, high, low, close], index) => ({
            time: index * 60, closeTime: (index + 1) * 60, availableAt: (index + 1) * 60,
            closed: true, open, high, low, close, volume: 1,
        })),
    };
}
export const obPivot = { left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const };
export const obImpulse = { period: 1, bodyRatio: 0.5, atrMultiple: 0.3 };
const setupRows = [
    [10, 10, 10, 10], [12, 12, 12, 12], [8, 8, 8, 8],
    [14, 14, 14, 14], [10, 10, 10, 10],
    [13.2, 13.2, 12.8, 13], // Последняя медвежья свеча: full=[12.8,13.2], body=[13,13.2].
    [13, 14.1, 13, 14.1], // TR предыдущего бара=3.2, range=1.1 >= .3*3.2; BOS на 14.
] as const;
export const obLifecycle = obCandles([
    ...setupRows,
    [13.3, 13.4, 13.2, 13.3], // 7: точное касание ближней границы, depth=0.
    [13.3, 13.4, 13.0, 13.3], // 8: 50%.
    [13.3, 13.4, 13.1, 13.3], // 9: 25%, сохранённый максимум 50%.
    [13.3, 13.4, 12.8, 13.3], // 10: полное перекрытие без close-инвалидации.
    [13.5, 13.6, 13.4, 13.5], // 11: отделение.
    [13.5, 13.6, 13.2, 13.5], // 12: повторный контакт после отделения.
    [13.0, 13.2, 12.6, 12.6], // 13: close ниже 12.8; bearish Breaker candidate.
    [12.7, 12.8, 12.5, 12.6], // 14: последующий ретест зоны снизу с удержанием close <=12.8.
    [12.6, 13.0, 12.5, 12.7], // 15: 50% bearish Breaker.
    [12.7, 13.4, 12.7, 13.4], // 16: отмена bearish Breaker; обратная цепочка не создаётся.
]);
// Связанные события зависимых вычислителей: kind, center/source index, confirmation index, price.
export const expectedObStructure = [
    ['HH', 3, 4, 14], ['HL', 4, 5, 10], ['BOS', 3, 6, 14],
    ['EH', 6, 7, 14.1], ['HL', 8, 9, 13], ['LL', 10, 11, 12.8], ['CHoCH', 10, 13, 12.8],
] as const;
export const expectedObImpulses = [[6, 'bullish'], [13, 'bearish'], [16, 'bullish']] as const;
export const expectedObFvgs = [
    [2, 'bearish', 8, 10], [3, 'bullish', 12, 14], [4, 'bullish', 8, 10],
    [5, 'bearish', 13.2, 14], [6, 'bullish', 10, 13],
    [13, 'bearish', 13.2, 13.4], [14, 'bearish', 12.8, 13.2],
] as const;
export const expectedObGeometry = {
    sourceIndex: 5, displacementIndex: 6, structureIndex: 6, confirmedIndex: 6,
    full: { low: 12.8, high: 13.2, midpoint: 13, width: 0.4 },
    body: { low: 13, high: 13.2, midpoint: 13.1, width: 0.2 },
};
export const expectedObLifecycle = [
    [6, 'fresh', 0], [7, 'tested', 0], [8, 'partial', 0.5],
    [10, 'full', 1], [12, 'full', 1], [13, 'invalidated', 1],
] as const;
export const expectedBreakerLifecycle = [[13, 'candidate', 0], [14, 'fresh', 0], [15, 'partial', 0.5], [16, 'invalidated', 1]] as const;
/** Второй setup: SSL12 sweep на 9, BOS+impulse10, связанный FVG с middle=10 подтверждён на11. */
export const obDelayedFilters = obCandles([
    ...setupRows,
    [12, 12, 12, 12], [13, 13, 13, 13],
    [13.3, 13.3, 11.9, 13.2],
    [13.2, 14.3, 13.2, 14.3],
    [14, 14.4, 13.8, 14],
    [14, 14.2, 13.6, 14],
]);
export const expectedFilterSetup = {
    sourceIndex: 9, displacementIndex: 10, structureIndex: 10,
    fvgIndex: 11, fvgLow: 13.3, fvgHigh: 13.8,
    sweepIndex: 9, sweepSourceIndex: 7, sweepLevel: 12,
    confirmedIndex: 11, low: 11.9, high: 13.3,
};
export function obMirror(input: SmcInput): SmcInput {
    return { ...input, bars: input.bars.map(bar => ({ ...bar,
            open: -bar.open, high: -bar.low, low: -bar.high, close: -bar.close,
        })) };
}
export function obNoOpposite(): SmcInput {
    return { ...obLifecycle, bars: obLifecycle.bars.map((bar, index) => index === 5 ? { ...bar, open: 13, close: 13 } : { ...bar }) };
}
export function obNoBreak(): SmcInput {
    const rows = obLifecycle.bars.slice(0, 7);
    rows[6] = { ...rows[6], open: 12.8, high: 13.9, low: 12.8, close: 13.9 };
    return { ...obLifecycle, bars: rows };
}
export function obGap(): SmcInput {
    return obCandles([...setupRows, [12.6, 12.7, 12.5, 12.6]]);
}
export const obSeveralOpposite = obCandles([
    ...setupRows.slice(0, 4),
    [12, 12, 10, 10], // Подходящий более старый opposite4 не должен вытеснять opposite5.
    ...setupRows.slice(5),
]);
export const obSeveralImpulses = obCandles([
    ...setupRows.slice(0, 6),
    [12.8, 13.9, 12.8, 13.9], // 6: displacement, close ещё ниже структурного high14.
    [13.9, 14.2, 13.8, 14.2], // 7: более поздний displacement и BOS14.
]);
export const obSeveralBreaks = obCandles([
    ...setupRows,
    [13.5, 13.5, 13.5, 13.5],
    [14.3, 14.3, 14.3, 14.3], // Новый BOS14.1 на8 связан с тем же impulse6, но отдельным levelId.
]);
export const obViolatedBeforeConfirmation = obCandles([
    ...setupRows.slice(0, 6),
    [12.6, 12.6, 12.6, 12.6], // 6: источник5 нарушен close12.6 <12.8 ещё до подтверждения.
    [12.6, 14.1, 12.6, 14.1], // 7: displacement+BOS13.2, источник5 уже непригоден.
]);
const beforeBreakerRows = obLifecycle.bars.slice(0, 14).map(bar => [bar.open, bar.high, bar.low, bar.close]);
export const obBreakerCancelled = obCandles([...beforeBreakerRows, [12.7, 13.4, 12.5, 13.4]]);
export const obBreakerExpired = obCandles([...beforeBreakerRows,
    [12.6, 12.7, 12.5, 12.6], // Нет ретеста на14.
    [12.7, 12.8, 12.5, 12.6], // Ретест15 опоздал при waitBars=1.
]);
export const obInactiveFvg = obCandles([
    ...setupRows,
    [13.5, 13.5, 13.5, 13.5], // Связанный с impulse6 FVG=[13.2,13.5] появляется7.
    [14.3, 14.3, 13.0, 14.3], // Второй BOS8, но FVG уже filled на этом баре.
]);
export const obWickViolation = obCandles([...setupRows, [13.3, 13.4, 12.7, 13.3]]);
export const obExactInvalidationTick = obCandles([...setupRows, [13.3, 13.4, 12.7, 12.7]]);
