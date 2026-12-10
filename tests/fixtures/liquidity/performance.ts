import { bars } from './golden';
import type { LiquidityOptions } from '../../../src/trading-intelligence/smc';
export type Scenario = 'ordinary' | 'long-lived' | 'mass-crossing' | 'overlap';
export function performanceInput(count: number, scenario: Scenario) {
    const rows: number[][] = [];
    for (let i = 0; i < count; i++) {
        if (scenario === 'overlap') {
            rows.push(i % 2 ? [100, 102, 99.5, 101] : [100, 101, 98, 99]);
            continue;
        }
        if (scenario === 'ordinary') {
            const open = 100 + Math.sin(i * .61) * 3, close = open;
            rows.push([open, Math.max(open, close) + .1, Math.min(open, close) - .1, close]);
            continue;
        }
        const price = 100 + 3 * Math.floor(i / 2) + (i % 2 ? 4 : 0);
        rows.push([price, price + .25, price - .25, price]);
    }
    if (scenario === 'mass-crossing' && rows.length)
        rows[count - 1] = [rows[count - 1][0], rows[count - 1][1] + 1, 0, 1];
    const options: LiquidityOptions = { pivots: [{ left: 1, right: 1, scale: 'swing', equalPolicy: 'reject' }] };
    if (scenario === 'ordinary' || scenario === 'overlap') {
        options.maxAgeBars = scenario === 'overlap' ? 8 : 16;
        options.maxGroupAgeBars = 32;
        options.maxDistanceBars = 10;
    }
    return { input: bars(rows), options };
}
