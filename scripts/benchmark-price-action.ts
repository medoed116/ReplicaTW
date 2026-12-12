import { priceAction, patternKinds } from '../src/trading-intelligence/price-action/patterns';
import { calculatePriceAction } from '../src/trading-intelligence/price-action/transport';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
// Воспроизводимый обычный ряд; пороги здесь только тестовые, не defaults интерфейса.
for (const size of [500, 5000]) {
    const input: SmcInput = { symbol: 'PA-BENCH', timeframe: '1', version: '1', tickSize: .01, asOf: size * 60, bars: Array.from({ length: size }, (_, i) => {
            const open = 100 + Math.sin(i * .31) * 4, close = 100 + Math.sin((i + 1) * .31) * 4;
            return { time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60, closed: true, open, high: Math.max(open, close) + (i % 7 + 1) * .15, low: Math.min(open, close) - (i % 5 + 1) * .2, close, volume: 0 };
        }) };
    const options = { patterns: [...patternKinds], pin: { minTailBody: 2, maxNoseFraction: .1, bodyZoneFraction: .25 }, railroad: { minBodyFraction: .7, endpointTicks: 1 } };
    const start = performance.now(), result = priceAction(input, options), coreMs = performance.now() - start;
    const begin = performance.now(), bounded = calculatePriceAction({ requestId: 1, input, jobs: patternKinds.map(kind => ({ kind, options, direction: 'all' })) });
    console.log(JSON.stringify({ size, coreMs, signals: result.signals.length, boundedMs: performance.now() - begin, boundedOk: bounded.ok, ...(bounded.ok ? { transportedSignals: bounded.signals.length } : { refusal: bounded.error }), scope: 'cloud batch core; not Worker RTT or phone RAM' }));
}
