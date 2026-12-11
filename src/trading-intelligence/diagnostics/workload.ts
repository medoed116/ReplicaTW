import type { Adapter } from '../workers/adapters';
import type { SmcInput } from '../smc/contracts';
/** Только синтетические OHLC для диагностики; не источник котировок и не стратегия. */
export function diagnosticWorkload(adapter: Adapter, count: number) {
    if (!Number.isSafeInteger(count) || count < 0 || count > 6011)
        throw new Error('Diagnostic input limit');
    const cycle = [10, 12, 8, 14, 10, 13, 14.1, 9.9, 14.2, 9, 15, 8, 16, 10, 17, 9];
    const bars = Array.from({ length: count }, (_, i) => {
        const close = 100 + cycle[i % cycle.length] + Math.sin(i * .13), open = i ? 100 + cycle[(i - 1) % cycle.length] + Math.sin((i - 1) * .13) : close - .2;
        return { time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60, closed: true, volume: 100, open, high: Math.max(open, close) + .1, low: Math.min(open, close) - .1, close };
    });
    const input: SmcInput = { symbol: 'DIAGNOSTIC-SYNTHETIC', timeframe: '1m', version: 'diagnostic-v1', tickSize: .1, bars, asOf: (count + 1) * 60 };
    const pivot = { left: 1, right: 1, scale: 'swing', equalPolicy: 'reject' }, displacement = { period: 3, bodyRatio: .2, atrMultiple: .2 };
    const command: any = adapter === 'fvg' ? { minTicks: 1 } : adapter === 'pivots' ? { options: pivot } : adapter === 'structure' ? { options: { pivot, structure: { changeLevel: 'protected' } } } : adapter === 'displacement' ? { options: displacement } : adapter === 'dealing-range' ? { options: { left: 1, right: 1 } } : adapter === 'order-block' ? { options: { structures: [{ pivot }], displacement, allowChoch: true } } : adapter === 'liquidity' ? { options: { pivots: [pivot] } } : { options: {} };
    return { input, command };
}
