import { adapters } from '../../src/trading-intelligence/workers/adapters';
import type { Adapter } from '../../src/trading-intelligence/workers/adapters';
import { imbalanceInput } from '../../tests/fixtures/imbalance/performance';
import { orderBlockPerformanceInput } from '../../tests/fixtures/order-block/performance';
import { performanceInput } from '../../tests/fixtures/liquidity/performance';
import { prices } from '../../tests/fixtures/dealing-range/golden';
const pivot = { left: 1, right: 1, equalPolicy: 'reject', scale: 'swing' };
export const allAdapters = Object.keys(adapters) as Adapter[];
export function workload(adapter: Adapter, n: number, scenario: string) {
    if (adapter === 'order-block') {
        const x = orderBlockPerformanceInput(n, scenario === 'sticky' ? 'sticky-contact' : scenario === 'formation' ? 'many-candidates' : 'ordinary');
        return { input: x.input, command: { options: x.options } };
    }
    if (adapter === 'liquidity') {
        const x = performanceInput(n, scenario === 'ordinary' ? 'ordinary' : scenario === 'sticky' ? 'overlap' : 'long-lived');
        return { input: x.input, command: { options: x.options } };
    }
    if (adapter === 'dealing-range' || adapter === 'structure' || adapter === 'pivots') {
        const input = prices(Array.from({ length: n }, (_, i) => 100 + (i % 2 ? 10 : -10) + Math.sin(i * .13)));
        return { input, command: { options: adapter === 'structure' ? { pivot, structure: { changeLevel: 'protected' } } : adapter === 'pivots' ? pivot : { left: 1, right: 1 } } };
    }
    const x = imbalanceInput(n, scenario === 'sticky' ? 'constant-contact' : scenario === 'formation' ? 'many-bpr' : 'ordinary');
    return { input: x.input, command: adapter === 'fvg' ? { minTicks: 1 } : { options: adapter === 'ifvg' ? x.ifvg : adapter === 'bpr' ? x.bpr : { period: 3, bodyRatio: .2, atrMultiple: .2 } } };
}
