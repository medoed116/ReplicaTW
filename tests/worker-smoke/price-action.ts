import { createChart, CandlestickSeries } from 'lightweight-charts';
import { mountPriceAction } from '../../src/chart/price-action-integration';
import { smcChartInput } from '../../src/chart/smc-view';
import { priceAction, patternKinds } from '../../src/trading-intelligence/price-action/patterns';
import type { PatternKind } from '../../src/trading-intelligence/price-action/patterns';
import { input, manual, falseBreak, geometry } from '../fixtures/price-action/manual';
import '../../src/ui/drawings.css';
import '../../src/ui/theme.css';
import '../../src/ui/indicator-menu.css';
const root = document.createElement('div');
root.id = 'indicator-group-price-action';
document.body.append(root);
const el = document.createElement('div');
el.style.cssText = 'height:360px;width:100%';
document.body.append(el);
const chart = createChart(el, { autoSize: true }), series = chart.addSeries(CandlestickSeries), ui = mountPriceAction(chart, series);
function bars(kind: PatternKind) {
    const s = input(kind === 'false-breakout' ? falseBreak : manual.find(f => f.kind === kind)!.rows), last = s.bars.at(-1)!;
    return [...s.bars, { ...last, time: last.time + 60, closeTime: last.closeTime + 60, availableAt: last.availableAt + 60 }];
}
function use(kind: PatternKind, symbol = 'PA-' + kind) { const b = bars(kind); series.setData(b as any); ui.setData(b, symbol, '1', .1); chart.timeScale().fitContent(); }
function equal(a: any, b: any): boolean {
    if (Object.is(a, b))
        return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object')
        return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && equal(a[k], b[k]));
}
(window as any).paTest = {
    use,
    rapid: () => { use('engulfing', 'OLD'); use('inside', 'NEW'); },
    large: () => ui.setData(Array.from({ length: 5002 }, (_, i) => ({ ...bars('pin')[0], time: i * 60 })), 'LARGE', '1', .1),
    async verify() {
        const b = bars('false-breakout'), source = smcChartInput(b, 'SMOKE', '1', .1, 1, 10000);
        const jobs = patternKinds.map(kind => ({ kind, options: geometry, direction: 'all' }));
        const worker = new Worker(new URL('../../src/trading-intelligence/price-action/worker.ts', import.meta.url), { type: 'module' });
        try {
            const response: any = await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('Smoke timeout')), 10000);
                worker.onmessage = e => { clearTimeout(timeout); resolve(e.data); };
                worker.onerror = e => { clearTimeout(timeout); reject(e); };
                worker.postMessage({ requestId: 99, input: source, jobs });
            });
            if (!response.ok)
                throw new Error(response.error);
            const expected = jobs.flatMap(j => priceAction(source, { ...geometry, patterns: [j.kind] }).signals).sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind) || a.direction.localeCompare(b.direction));
            if (!equal(response.signals, expected))
                throw new Error('Worker/batch mismatch');
            if (!response.signals.every((s: any) => Object.hasOwn(s.context, 'structureEvent')))
                throw new Error('Lost own undefined');
            const grouped = response.signals.filter((s: any) => s.index === 3);
            // Внутри одного вычислителя совпадающие паттерны одного бара разделяют immutable context.
            return { exactBatch: true, structuredClone: true, signals: response.signals.length, contexts: grouped.length };
        }
        finally {
            worker.terminate();
        }
    }
};
use('inside');
