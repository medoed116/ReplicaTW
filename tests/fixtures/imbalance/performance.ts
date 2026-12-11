import type { SmcInput } from '../../../src/trading-intelligence/smc/contracts';
import type { IfvgOptions } from '../../../src/trading-intelligence/smc/ifvg';
import type { BprOptions } from '../../../src/trading-intelligence/smc/bpr';
export const imbalanceScenarios = ['ordinary', 'long-sources', 'mass-inversion', 'active-ifvg', 'constant-contact', 'many-bpr'] as const;
export type ImbalanceScenario = typeof imbalanceScenarios[number];
// Полные OHLC: нагрузка создаётся ценами, не подставными событиями зависимостей.
export function imbalanceInput(count: number, scenario: ImbalanceScenario): {
    input: SmcInput;
    ifvg: IfvgOptions;
    bpr: BprOptions;
} {
    const rows: number[][] = [];
    const add = (open: number, high = open + .1, low = open - .1, close = open) => rows.push([open, high, low, close]);
    if (scenario === 'ordinary') {
        let seed = 17, price = 100;
        while (rows.length < count) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const next = price + (seed % 101 - 50) / 20;
            rows.push([price, Math.max(price, next) + .2, Math.min(price, next) - .2, next]);
            price = next;
        }
    }
    else if (scenario === 'long-sources') {
        while (rows.length < count)
            add(100 + rows.length);
    }
    else if (scenario === 'active-ifvg' || scenario === 'constant-contact') {
        const build = Math.max(4, Math.floor(count / 3));
        for (let i = 0; i < build; i++)
            add(100 + i);
        add(90, 90.1, 89, 90); // Одновременная инвалидация всех bullish-источников.
        add(90, 100 + build, 89, 90); // Отдельный последующий ретест подтверждает bearish IFVG.
        while (rows.length < count)
            scenario === 'constant-contact' ? add(90, 100 + build, 89, 90) : add(90, 90.1, 89, 90);
    }
    else if (scenario === 'mass-inversion') {
        while (rows.length < count) {
            for (let i = 0; i < 24; i++)
                add(100 + i);
            add(90, 90.1, 89, 90);
            add(90, 125, 89, 90);
            add(126, 127, 126, 127);
        }
    }
    else {
        // Восемь вложенных bullish-источников. Возвраты не достигают их far.
        // Каждый новый bearish пересекает несколько живых bullish. Reset завершает родителей.
        while (rows.length < count) {
            for (let i = 0; i < 8; i++) {
                add(10 + i * .2, 10 + i * .2, 10 + i * .2);
                add(100, 100, 100);
                add(100, 100, 100);
            }
            for (let i = 0; i < 32; i++)
                add(50, 60, 40, 50);
            add(0, 0, 0);
        }
    }
    rows.length = count;
    return { input: { symbol: 'IMBALANCE-BENCH', timeframe: '1m', version: '8.4-v1', tickSize: .01, asOf: count * 60, bars: rows.map(([open, high, low, close], i) => ({ open, high, low, close, volume: 1, time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60, closed: true })) }, ifvg: { candidateWaitBars: 10 }, bpr: { maxAgeBars: 32, maxFormationDistanceBars: 24 } };
}
