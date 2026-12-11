import type { SmcInput } from '../../../src/trading-intelligence/smc/contracts';
import type { OrderBlockOptions } from '../../../src/trading-intelligence/smc/order-block-types';
import { obDelayedFilters, obImpulse, obLifecycle, obPivot } from './golden';
export const orderBlockScenarios = [
    'ordinary', 'many-candidates', 'long-lived', 'overlap', 'mass-invalidation', 'many-structures', 'sticky-contact',
] as const;
export type OrderBlockScenario = typeof orderBlockScenarios[number];
/** Нагрузочные ряды содержат настоящие исходные свечи, импульсы и pivot.
 * Сценарий overlap ограничивает только возраст наблюдения параметром входа,
 * сохраняя всю выходную историю. Long-lived, напротив, не ограничивает возраст. */
export function orderBlockPerformanceInput(count: number, scenario: OrderBlockScenario): {
    input: SmcInput;
    options: OrderBlockOptions;
} {
    if (!Number.isSafeInteger(count) || count < 1)
        throw new RangeError('Invalid candle count');
    const setup = obLifecycle.bars.slice(0, 7);
    const rows = scenario === 'ordinary' ? obDelayedFilters.bars : setup;
    const rising = scenario === 'long-lived' || scenario === 'mass-invalidation';
    // Ограничена только фаза формирования: длинный неподвижный суффикс проверяет
    // стоимость продолжающегося контакта без новых событий. Это не 50 000 живых
    // зон; большой рост числа живых зон отдельно покрывают long-lived/flush.
    const formationBars = Math.min(Math.floor(count / 2), 1000);
    const candles = Array.from({ length: count }, (_, index) => {
        const bar = scenario === 'sticky-contact' && index >= formationBars
            ? { open: 13.1, high: 13.15, low: 13.05, close: 13.1 }
            : rows[index % rows.length];
        const offset = rising ? Math.floor(index / rows.length) * 6 : 0;
        return {
            time: index * 60, closeTime: (index + 1) * 60, availableAt: (index + 1) * 60,
            closed: true, volume: 1,
            open: bar.open + offset, high: bar.high + offset, low: bar.low + offset, close: bar.close + offset,
        };
    });
    if (scenario === 'mass-invalidation' && candles.length > 1) {
        const previous = candles[candles.length - 2];
        candles[candles.length - 1] = {
            ...candles[candles.length - 1], open: previous.close,
            high: previous.high + 1, low: -1, close: -1,
        };
    }
    const options: OrderBlockOptions = {
        structures: [{ pivot: obPivot }], displacement: obImpulse,
        allowChoch: true, breaker: { enabled: true, requireStructure: false, waitBars: 10 },
    };
    if (scenario === 'ordinary') {
        options.fvg = { required: true, minTicks: 1, requireActive: true };
        options.sweep = {
            required: true, options: { pivots: [obPivot], maxAgeBars: 32, maxGroupAgeBars: 32, maxDistanceBars: 8 },
            maxAgeBars: 8, scales: ['swing'], sources: ['single', 'group'],
        };
        options.maxAgeBars = 32;
    }
    if (scenario === 'many-candidates') {
        options.fvg = { required: true, minTicks: 1, requireActive: true };
        options.confirmationWaitBars = 0;
        options.structures = [
            { pivot: obPivot },
            { pivot: { ...obPivot, scale: 'internal' }, structure: { changeLevel: 'protected' } },
            { pivot: { ...obPivot, left: 2 } },
            { pivot: { ...obPivot, right: 2, scale: 'internal' } },
        ];
    }
    if (scenario === 'overlap') {
        options.invalidation = { mode: 'close', ticks: 1000, comparison: 'at-least' };
        options.maxAgeBars = 64;
    }
    if (scenario === 'sticky-contact') {
        options.invalidation = { mode: 'close', ticks: 1000, comparison: 'at-least' };
        options.breaker = { enabled: false };
    }
    if (scenario === 'many-structures') {
        options.structures = [
            { pivot: obPivot },
            { pivot: { ...obPivot, scale: 'internal' }, structure: { changeLevel: 'protected' } },
            { pivot: { ...obPivot, left: 2 } },
            { pivot: { ...obPivot, right: 2, scale: 'internal' }, structure: { changeLevel: 'protected' } },
        ];
        options.maxAgeBars = 32;
    }
    return { input: { symbol: 'OB-PERF', timeframe: '1m', version: 'ob-bench-v1', tickSize: 0.1, asOf: count * 60, bars: candles }, options };
}
