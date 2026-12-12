import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import { isHidden, onLayerChange } from '../drawings/visibility';
import { smcChartInput } from './smc-view';
import { patternKinds, priceActionParameters } from '../trading-intelligence/price-action/patterns';
import type { PatternKind, PriceActionSignal } from '../trading-intelligence/price-action/patterns';
import { preflightPriceAction, priceActionLimits } from '../trading-intelligence/price-action/transport';
import type { PaJob, PaResponse } from '../trading-intelligence/price-action/transport';
import { defaultPaConfig, paSettingsFields, priceActionNames, restorePaConfig } from './price-action-settings';
import type { PaConfig } from './price-action-settings';
export function mountPriceAction(chart: IChartApi, series: ISeriesApi<'Candlestick'>) {
    const root = document.getElementById('indicator-group-price-action')!;
    const states = new Map<PatternKind, {
        config: PaConfig;
        status: HTMLOutputElement;
    }>();
    let data: MoexCandle[] = [], symbol = '', frame = '', tick = 0, revision = 0, generation = 0;
    let signals: PriceActionSignal[] = [], worker: Worker | undefined, timer: ReturnType<typeof setTimeout> | undefined, refresh = () => { }, disposed = false;
    const stop = () => { generation++; if (timer)
        clearTimeout(timer); timer = undefined; if (worker) {
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
    } worker = undefined; };
    const run = () => {
        stop();
        signals = [];
        refresh();
        if (disposed)
            return;
        const jobs: PaJob[] = [];
        for (const [kind, s] of states) {
            s.status.textContent = '';
            if (!s.config.enabled)
                continue;
            try {
                priceActionParameters({ ...s.config.options, patterns: [kind] }, tick || 1);
                jobs.push({ kind, options: s.config.options, direction: s.config.direction });
            }
            catch (e) {
                s.status.textContent = 'Настройте: ' + String(e);
            }
        }
        if (!jobs.length)
            return;
        const status = (text: string) => { for (const job of jobs)
            states.get(job.kind)!.status.textContent = text; };
        if (!symbol || !tick || data.length < 2) {
            status('Нет подтверждённых данных или шага цены');
            return;
        }
        // Проверка размера до slice/map и structuredClone.
        if (data.length - 1 > priceActionLimits.bars) {
            status(`Отказ: лимит ${priceActionLimits.bars} свечей; уменьшите историю`);
            return;
        }
        const requestId = generation;
        try {
            const input = smcChartInput(data, symbol, frame, tick, revision, Date.now() / 1000);
            preflightPriceAction(input, jobs);
            worker = new Worker(new URL('../trading-intelligence/price-action/worker.ts', import.meta.url), { type: 'module' });
            status('Расчёт Price Action…');
            const fail = (text: string) => { if (generation !== requestId)
                return; stop(); signals = []; status(text); refresh(); };
            worker.onmessage = (event: MessageEvent<PaResponse>) => {
                if (generation !== requestId)
                    return;
                const r = event.data;
                if (!r || r.requestId !== requestId || typeof r.ok !== 'boolean') {
                    fail('Отказ: неверный ответ Worker');
                    return;
                }
                if (!r.ok) {
                    fail('Отказ: ' + r.error);
                    return;
                }
                if (!Array.isArray(r.signals) || r.signals.length > priceActionLimits.signals || !Number.isSafeInteger(r.processedBars)) {
                    fail('Отказ: неверный результат Worker');
                    return;
                }
                signals = r.signals;
                for (const j of jobs)
                    states.get(j.kind)!.status.textContent = `${signals.filter(s => s.kind === j.kind).length} форм · последний бар исключён`;
                stop();
                refresh();
            };
            worker.onerror = () => fail('Ошибка Worker; результат очищен');
            worker.onmessageerror = () => fail('Ошибка structured clone; результат очищен');
            timer = setTimeout(() => fail('Отказ: превышено время расчёта'), priceActionLimits.timeoutMs);
            worker.postMessage({ requestId, input, jobs });
        }
        catch (e) {
            stop();
            status('Отказ: ' + String(e));
        }
    };
    series.attachPrimitive({ attached(p) { refresh = p.requestUpdate; }, paneViews: () => [{ zOrder: () => 'top', renderer: () => ({ draw(target) {
                        if (isHidden('indicators'))
                            return;
                        target.useMediaCoordinateSpace(({ context: g, mediaSize: size }) => {
                            const occupied = new Map<number, number>();
                            for (const signal of signals) {
                                const config = states.get(signal.kind)!.config;
                                if (!config.enabled || (!config.history && signal.index !== data.length - 2))
                                    continue;
                                const x = chart.timeScale().timeToCoordinate(signal.time as UTCTimestamp), y = series.priceToCoordinate(signal.price);
                                if (x === null || y === null || x < 0 || x > size.width || y < 0 || y > size.height)
                                    continue;
                                const up = signal.direction === 'bullish', key = Math.round(x), offset = occupied.get(key) ?? 0;
                                occupied.set(key, offset + 1);
                                const yy = y + (up ? 1 : -1) * (9 + offset * 12);
                                g.save();
                                g.fillStyle = config[signal.direction];
                                g.strokeStyle = config[signal.direction];
                                g.beginPath();
                                g.moveTo(x, yy + (up ? -4 : 4));
                                g.lineTo(x - 4, yy + (up ? 3 : -3));
                                g.lineTo(x + 4, yy + (up ? 3 : -3));
                                g.closePath();
                                g.fill();
                                if (config.labels && offset < 3) {
                                    const short = { pin: 'Pin', inside: 'IB', outside: 'Out', railroad: 'Рельсы', reversal: 'Rev', engulfing: 'Eng', 'false-breakout': 'FB' }[signal.kind];
                                    const trend = signal.context.trend === 'bullish' ? '↑' : signal.context.trend === 'bearish' ? '↓' : '?';
                                    g.font = '10px system-ui';
                                    g.fillText(`${short} ${trend}${signal.levelId ? ' S/R' : ''}`, Math.max(2, Math.min(x + 6, size.width - 65)), yy + 3);
                                }
                                g.restore();
                            }
                        });
                    } }) }] });
    for (const kind of patternKinds) {
        let config = defaultPaConfig();
        try {
            config = restorePaConfig(JSON.parse(localStorage.getItem('pricesketch.price-action.v1.' + kind) ?? 'null'));
        }
        catch { }
        const row = document.createElement('div');
        row.className = 'indicator-row';
        row.dataset.priceAction = kind;
        row.innerHTML = `<label class="indicator-choice"><input type="checkbox"><span>${priceActionNames[kind]}</span></label><button type="button" class="indicator-gear" aria-label="Параметры: ${priceActionNames[kind]}" aria-haspopup="dialog">⚙</button><output class="smc-status" role="status"></output>`;
        const state = { config, status: row.querySelector('output')! };
        states.set(kind, state);
        const save = () => { try {
            localStorage.setItem('pricesketch.price-action.v1.' + kind, JSON.stringify(state.config));
        }
        catch {
            state.status.textContent = 'Не удалось сохранить настройки';
        } };
        const enabled = row.querySelector('input')!;
        enabled.checked = config.enabled;
        enabled.onchange = () => { state.config.enabled = enabled.checked; save(); run(); };
        const dialog = document.createElement('dialog');
        dialog.id = 'pa-settings-' + kind;
        dialog.className = 'drawing-style menu-sheet indicator-options';
        dialog.setAttribute('aria-label', priceActionNames[kind]);
        dialog.innerHTML = `<header class="debug-heading"><h2>${priceActionNames[kind]}</h2><form method="dialog"><button class="debug-close" aria-label="Закрыть параметры">×</button></form></header><div class="settings-fields"><div class="pa-fields"></div><button type="button" class="method-open">Применить</button><output role="status"></output></div>`;
        let read = () => state.config;
        row.querySelector('button')!.setAttribute('aria-controls', dialog.id);
        row.querySelector('button')!.onclick = () => { dialog.querySelector('output')!.textContent = ''; read = paSettingsFields(kind, state.config, dialog.querySelector('.pa-fields')!); dialog.showModal(); };
        dialog.querySelector<HTMLButtonElement>('.method-open')!.onclick = () => {
            try {
                const next = read();
                priceActionParameters({ ...next.options, patterns: [kind] }, tick || 1);
                state.config = next;
                save();
                dialog.close();
                run();
            }
            catch (e) {
                dialog.querySelector('output')!.textContent = String(e);
            }
        };
        row.append(dialog);
        root.append(row);
    }
    onLayerChange(refresh);
    addEventListener('pagehide', () => { disposed = true; stop(); signals = []; });
    addEventListener('pageshow', () => { if (disposed) {
        disposed = false;
        run();
    } });
    return { setData(bars: MoexCandle[], ticker: string | undefined, timeframe: string, step: number) { data = bars; symbol = ticker ?? ''; frame = timeframe; tick = step; revision++; run(); } };
}
