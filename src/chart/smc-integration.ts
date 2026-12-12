import {smcDefaultParameters} from './smc-defaults';
import { parameterFields } from './smc-parameter-fields';
import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import { createBoundedWorkerClient } from '../trading-intelligence/workers/bounded-client';
import { adapterLimits, contextFor } from '../trading-intelligence/workers/adapters';
import type { Adapter } from '../trading-intelligence/workers/adapters';
import { isHidden, onLayerChange } from '../drawings/visibility';
import { smcChartInput, smcShapes, smcHorizontalEnd } from './smc-view';
import type { SmcShape } from './smc-view';
const names: Record<Adapter, string> = { fvg: 'FVG', ifvg: 'IFVG', bpr: 'BPR', displacement: 'ATR / Displacement', pivots: 'Swing Pivots', structure: 'Market Structure', liquidity: 'Liquidity', 'dealing-range': 'Dealing Range / OTE', 'order-block': 'Order Blocks / Breakers' };

type Config = {
    enabled: boolean;
    color: string;
    opacity: number;
    active: boolean;
    history: boolean;
    labels: boolean;
    parameters: any;
};
export function mountSmc(chart: IChartApi, series: ISeriesApi<'Candlestick'>) {
    const root = document.getElementById('indicator-group-smc')!;
    root.querySelector('p')?.remove();
    let data: MoexCandle[] = [], symbol = '', frame = '', tick = 0, revision = 0, snapshotAt=Date.now()/1000, refresh = () => { };
    const states = new Map<Adapter, {
        config: Config;
        shapes: SmcShape[];
        worker?: ReturnType<typeof createBoundedWorkerClient>;
        generation: number;
        status: HTMLOutputElement;
    }>();
    series.attachPrimitive({ attached(p) { refresh = p.requestUpdate; }, paneViews: () => [{ zOrder: () => 'bottom', renderer: () => ({ draw(target) {
                        if (isHidden('indicators'))
                            return;
                        target.useMediaCoordinateSpace(({ context: g, mediaSize: size }) => {
                            const end = data.at(-1)?.time;
                            if (end === undefined)
                                return;
                            for (const [a, s] of states) {
                                if (!s.config.enabled)
                                    continue;
                                let lastLabel = -Infinity;
                                for (const z of s.shapes) {
                                    if (!Number.isFinite(z.time) || !Number.isFinite(z.low) || !Number.isFinite(z.high) || (z.active ? !s.config.active : !s.config.history))
                                        continue;
                                    const x = chart.timeScale().timeToCoordinate(z.time as UTCTimestamp), y = series.priceToCoordinate(z.high), bottom = series.priceToCoordinate(z.low);
                                    if (x === null || y === null || bottom === null)
                                        continue;
                                    g.save();
                                    g.strokeStyle = s.config.color;
                                    g.fillStyle = s.config.color;
                                    g.globalAlpha = s.config.opacity;
                                    if (z.high !== z.low) {
                                        const right = z.end === undefined ? size.width : chart.timeScale().timeToCoordinate(z.end as UTCTimestamp);
                                        if (right === null) {
                                            g.restore();
                                            continue;
                                        }
                                        g.fillRect(Math.max(0, x), Math.min(y, bottom), Math.max(0, right - Math.max(0, x)), Math.max(1, Math.abs(bottom - y)));
                                    }
                                    else {
                                        g.globalAlpha = Math.max(.5, s.config.opacity);
                                        g.beginPath();
                                        g.moveTo(x, y);
                                        const right=smcHorizontalEnd(z,x,size.width,t=>chart.timeScale().timeToCoordinate(t as UTCTimestamp));
                                        if(right===null){g.restore();continue;}
                                        g.lineTo(right, y);
                                        g.stroke();
                                    }
                                    if (s.config.labels && Math.abs(y - lastLabel) > 14) {
                                        g.globalAlpha = 1;
                                        g.font = '10px system-ui';
                                        g.fillText(z.text, Math.max(2, Math.min(x + 3, size.width - 135)), y - 3);
                                        lastLabel = y;
                                    }
                                    g.restore();
                                }
                            }
                        });
                    } }) }] });
    function save(a: Adapter) {
        try {
            localStorage.setItem('pricesketch.smc.' + a, JSON.stringify(states.get(a)!.config));
        }
        catch { }
    }
    let busy = false;
    const queued = new Set<Adapter>();
    function drain() { if (busy)
        return; while (queued.size && !busy) {
        const a = queued.values().next().value!;
        queued.delete(a);
        run(a);
    } }
    function run(a: Adapter) {
        const s = states.get(a)!;
        s.generation++;
        const generation = s.generation;
        s.worker?.terminate();
        s.worker = undefined;
        s.shapes = [];
        refresh();
        if (!s.config.enabled) {
            queued.delete(a);
            s.status.textContent = '';
            return;
        }
        if (!symbol || !tick || data.length < 2) {
            s.status.textContent = 'Нет подтверждённых данных или шага цены';
            return;
        }
        if (data.length - 1 > adapterLimits[a].history) {
            s.status.textContent = `Отказ: ${data.length - 1} свечей, лимит ${adapterLimits[a].history}. Уменьшите загруженную историю.`;
            return;
        }
        if (busy) {
            queued.add(a);
            s.status.textContent = 'Ожидание Worker…';
            return;
        }
        busy = true;
        s.status.textContent = 'Расчёт…';
        let worker: ReturnType<typeof createBoundedWorkerClient>;
        try {
            worker = s.worker = createBoundedWorkerClient(a);
        }
        catch (e) {
            s.status.textContent = 'Отказ Worker: ' + String(e);
            busy = false;
            drain();
            return;
        }
        const input = smcChartInput(data, symbol, frame, tick, revision, snapshotAt), bars = data.slice();
        const command: any = a === 'fvg' ? { kind: 'init', input, ...s.config.parameters } : { kind: 'init', input, options: s.config.parameters };
        void worker.request(command).then(() => {
            if (generation !== s.generation || !s.config.enabled)
                return;
            s.shapes = smcShapes(a, worker.snapshot(), bars);
            s.status.textContent = `${s.shapes.length} объектов · последний бар исключён`;
            refresh();
        }).catch(e => {
            if (generation !== s.generation)
                return;
            s.shapes = [];
            s.status.textContent = 'Отказ: ' + String(e);
            refresh();
        }).finally(() => {
            worker.terminate();
            if (s.worker === worker)
                s.worker = undefined;
            busy = false;
            drain();
        });
    }
    for (const a of Object.keys(names) as Adapter[]) {
        let config: Config = { enabled: false, color: ({ fvg: '#69cfa9', ifvg: '#e99d89', bpr: '#b2a0e5', displacement: '#e9c371', pivots: '#acbbc9', structure: '#78b8ed', liquidity: '#d8b65c', 'dealing-range': '#7fa9b7', 'order-block': '#cc9cbf' }[a]), opacity: .12, active: true, history: false, labels: true, parameters: smcDefaultParameters(a) };
        try {
            const p = JSON.parse(localStorage.getItem('pricesketch.smc.' + a) ?? 'null');
            if (p)
                config = { ...config, ...p, enabled: p.enabled === true, color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : config.color, opacity: Number.isFinite(p.opacity) ? Math.min(1, Math.max(0, p.opacity)) : .12 };
        }
        catch { }
        const row = document.createElement('div');
        row.className = 'indicator-row';
        row.dataset.smc = a;
        row.innerHTML = `<label class="indicator-choice"><input type="checkbox"><span>${names[a]}</span></label><button type="button" class="indicator-gear" aria-label="Параметры: ${names[a]}" aria-haspopup="dialog">⚙</button><output class="smc-status" role="status"></output>`;
        const status = row.querySelector('output')!;
        states.set(a, { config, shapes: [], generation: 0, status });
        const dialog = document.createElement('dialog');
        dialog.className = 'drawing-style menu-sheet indicator-options';
        dialog.id = 'smc-' + a;
        dialog.setAttribute('aria-label', names[a]);
        dialog.innerHTML = `<header class="debug-heading"><h2>${names[a]}</h2><form method="dialog"><button class="debug-close" autofocus aria-label="Закрыть параметры">×</button></form></header><div class="settings-fields"><label>Цвет <input type="color"></label><label>Непрозрачность (0–1) <input type="number" min="0" max="1" step="0.01"></label><label><input type="checkbox" data-view="active"> Активные объекты</label><label><input type="checkbox" data-view="history"> Исторические объекты</label><label><input type="checkbox" data-view="labels"> Подписи</label><div class="smc-parameter-fields"></div><details><summary>Расширенные параметры JSON</summary><label>Параметры вычислителя (JSON)<textarea rows="8" spellcheck="false" aria-label="Параметры ${names[a]}"></textarea></label></details><p>Применяются существующие параметры ядра. Последняя свеча исключается: источник графика не передаёт время подтверждения её закрытия.</p><button type="button" class="method-open">Применить</button><output role="status"></output></div>`;
        const enabled = row.querySelector('input')!;
        enabled.checked = config.enabled;
        enabled.onchange = () => { config.enabled = enabled.checked; save(a); run(a); };
        let readParameters = () => config.parameters, initialJson = '';
        row.querySelector('button')!.onclick = () => {
            dialog.querySelector<HTMLInputElement>('[type=color]')!.value = config.color;
            dialog.querySelector<HTMLInputElement>('[type=number]')!.value = String(config.opacity);
            for (const key of ['active', 'history', 'labels'] as const)
                dialog.querySelector<HTMLInputElement>(`[data-view=${key}]`)!.checked = config[key];
            try {
                readParameters = parameterFields(a, config.parameters, dialog.querySelector<HTMLElement>('.smc-parameter-fields')!, tick || 1);
            }
            catch (e) {
                dialog.querySelector<HTMLElement>('.smc-parameter-fields')!.textContent = 'Исправьте параметры в JSON: ' + String(e);
                dialog.querySelector('details')!.open = true;
                readParameters = () => config.parameters;
            }
            initialJson = JSON.stringify(config.parameters, null, 2);
            dialog.querySelector('textarea')!.value = initialJson;
            dialog.showModal();
        };
        dialog.querySelector<HTMLButtonElement>('.method-open')!.onclick = () => {
            try {
                const text = dialog.querySelector('textarea')!.value;
                const parameters = text !== initialJson ? JSON.parse(text) : readParameters();
                if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters))
                    throw new Error('Ожидается объект параметров');
                const opacity = Number(dialog.querySelector<HTMLInputElement>('[type=number]')!.value);
                if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)
                    throw new Error('Прозрачность от 0 до 1');
                contextFor(a, { symbol: 'settings', timeframe: 'settings', version: 'settings', tickSize: tick || 1, bars: [], asOf: 0 }, a === 'fvg' ? parameters : { options: parameters });
                config.parameters = parameters;
                config.color = dialog.querySelector<HTMLInputElement>('[type=color]')!.value;
                config.opacity = opacity;
                for (const key of ['active', 'history', 'labels'] as const)
                    config[key] = dialog.querySelector<HTMLInputElement>(`[data-view=${key}]`)!.checked;
                save(a);
                dialog.close();
                run(a);
            }
            catch (e) {
                dialog.querySelector('output')!.textContent = String(e);
            }
        };
        row.querySelector('button')!.setAttribute('aria-controls', dialog.id);
        row.append(dialog);
        root.append(row);
    }
    onLayerChange(refresh);
    addEventListener('pagehide', () => { queued.clear(); for (const s of states.values()) {
        s.generation++;
        s.worker?.terminate();
        s.worker = undefined;
    } });
    return { setData(bars: MoexCandle[], ticker: string | undefined, timeframe: string, step: number) {
            data = bars;
            symbol = ticker ?? '';
            frame = timeframe;
            tick = step;
            revision++;snapshotAt=Date.now()/1000;
            for (const a of states.keys())
                run(a);
        } };
}
