import { createSeriesMarkers, HistogramSeries, LineSeries } from 'lightweight-charts';
import type { IChartApi, ISeriesApi, ISeriesPrimitive, UTCTimestamp } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import { indicatorLabel } from './indicator-label';
import { findDivergences } from './ao-divergence';
import { alligator, fractals, williamsOscillators } from './williams';
import { isHidden, onLayerChange } from '../drawings/visibility';
import { readVolumePreference, saveVolumePreference } from '../storage/indicator-settings';
import { mountWolfeOverlay } from './wolfe-overlay';
import { wolfeDefaults } from './wolfe-waves';
import { priceStep } from '../drawings/price-labels';

type Kind = 'AO' | 'AC' | 'Alligator' | 'Fractals' | 'SMA' | 'EMA' | 'RSI' | 'MACD' | 'Профиль объёма';
type Point = { time: UTCTimestamp; value: number };
const point = (c: MoexCandle, value: number): Point => ({ time: c.time as UTCTimestamp, value });
function ema(data: Point[], period: number): Point[] {
  if (data.length < period) return [];
  let value = data.slice(0, period).reduce((sum, p) => sum + p.value, 0) / period;
  return data.slice(period - 1).map((p, i) => {
    if (i) value += (p.value - value) * 2 / (period + 1);
    return { time: p.time, value };
  });
}
function sma(data: Point[], period: number): Point[] {
  let sum = 0;
  return data.flatMap((p, i) => {
    sum += p.value;
    if (i >= period) sum -= data[i - period].value;
    return i >= period - 1 ? [{ time: p.time, value: sum / period }] : [];
  });
}
function rsi(data: MoexCandle[], period: number): Point[] {
  if (data.length <= period) return [];
  let gain = 0, loss = 0;
  const result: Point[] = [];
  for (let i = 1; i < data.length; i++) {
    const diff = data[i].close - data[i - 1].close;
    if (i <= period) { gain += Math.max(diff, 0) / period; loss += Math.max(-diff, 0) / period; }
    else { gain = (gain * (period - 1) + Math.max(diff, 0)) / period; loss = (loss * (period - 1) + Math.max(-diff, 0)) / period; }
    if (i >= period) result.push(point(data[i], loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss)));
  }
  return result;
}

export function mountIndicators(chart: IChartApi, candles: ISeriesApi<'Candlestick'>, setVolume: (visible: boolean) => void, tick: () => number = () => 0) {
  let data: MoexCandle[] = [];
  let series: ISeriesApi<'Line' | 'Histogram'>[] = [];
  let profile: ISeriesPrimitive | undefined;
  let updateFractals: (() => void) | undefined;
  const markers = createSeriesMarkers(candles, []);
  const wolfe = mountWolfeOverlay(chart,candles);
  // Wolfe controls live in a <details> element, not a <form>; HTMLFormElement.elements
  // is therefore undefined in Safari and throws while the chart is being refreshed.
  const wolfeForm=document.querySelector<HTMLElement>('#wolfe-settings')!;
  const wolfeField=(name:string)=>wolfeForm.querySelector<HTMLInputElement|HTMLSelectElement>(`[name="${name}"]`)!;
  const wolfeInputs=Array.from(wolfeForm.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input,select'));
  try { const saved=JSON.parse(localStorage.getItem('pricesketch.wolfe.settings')??'{}'); for(const input of wolfeInputs) if(saved[input.name]!==undefined){if(input instanceof HTMLInputElement&&input.type==='checkbox')input.checked=Boolean(saved[input.name]);else input.value=String(saved[input.name]);} } catch { /* Используются настройки по умолчанию. */ }
  wolfeForm.onchange=()=>{try{localStorage.setItem('pricesketch.wolfe.settings',JSON.stringify(Object.fromEntries(wolfeInputs.map(i=>[i.name,i instanceof HTMLInputElement&&i.type==='checkbox'?i.checked:i.value]))));}catch{/* Настройки остаются до закрытия страницы. */}render();};
  const configs = new Map<Kind, number>();
  const divergenceToggles = [
    { kind: 'AO' as const, input: document.querySelector<HTMLInputElement>('#ao-divergence')!, key: 'replicatw.indicators.ao-divergence' },
    { kind: 'RSI' as const, input: document.querySelector<HTMLInputElement>('#rsi-divergence')!, key: 'replicatw.indicators.rsi-divergence' },
  ];
  for (const toggle of divergenceToggles) {
    try { toggle.input.checked = localStorage.getItem(toggle.key) === 'true'; } catch { /* Хранилище может быть недоступно. */ }
    toggle.input.onchange = () => {
      try { localStorage.setItem(toggle.key, String(toggle.input.checked)); } catch { /* Настройка действует до закрытия страницы. */ }
      render();
    };
  }
  const refreshLabels = indicatorLabel(candles, () => isHidden('indicators') ? [] : [...configs].flatMap(([kind, period]) => {
    if (kind === 'Alligator') return ['Alligator (13, 8, 5)'];
    if (kind === 'Fractals') return ['Fractals (5)'];
    if (kind === 'SMA' || kind === 'EMA' || kind === 'Профиль объёма') return [kind + ' (' + period + ')'];
    return [];
  }));
  candles.attachPrimitive({
    attached(params) { updateFractals = params.requestUpdate; },
    paneViews: () => [{ zOrder: () => 'top', renderer: () => ({ draw(target) {
      if (!configs.has('Fractals') || isHidden('indicators')) return;
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        for (const marker of fractals(data)) {
          const x = chart.timeScale().timeToCoordinate(marker.time);
          const y = candles.priceToCoordinate(marker.price);
          if (x === null || y === null || x < 0 || x > mediaSize.width) continue;
          const tipY = marker.position === 'aboveBar' ? y - 6 : y + 6;
          const baseY = marker.position === 'aboveBar' ? y + 2 : y - 2;
          context.fillStyle = marker.color;
          context.beginPath();
          context.moveTo(x, tipY);
          context.lineTo(x - 4, baseY);
          context.lineTo(x + 4, baseY);
          context.closePath();
          context.fill();
        }
      });
    } }) }],
  });
  const dialog = document.querySelector<HTMLDialogElement>('#indicators')!;
  document.querySelector<HTMLButtonElement>('#indicators-toggle')!.onclick = () => dialog.showModal();
  dialog.querySelectorAll<HTMLInputElement>('[data-kind] input').forEach(input => input.onchange = () => {
    const row = input.closest<HTMLElement>('[data-kind]')!;
    const kind = row.dataset.kind as Kind;
    const enabled = row.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked;
    const period = row.querySelector<HTMLInputElement>('input[type=number]')!;
    if (period) period.value = String(Math.max(2, Math.min(500, Math.floor(Number(period.value) || 14))));
    if (enabled) configs.set(kind, period ? Number(period.value) : 0); else configs.delete(kind);
    const divergenceToggle = divergenceToggles.find(toggle => toggle.kind === kind);
    if (divergenceToggle) divergenceToggle.input.disabled = !enabled;
    render();
  });
  const volumeToggle = document.querySelector<HTMLInputElement>('#volume-toggle')!;
  volumeToggle.checked = readVolumePreference();
  if (volumeToggle.checked) setVolume(true);
  function updateLayers() {
    for (const item of series) chart.removeSeries(item);
    series = [];
    setVolume(volumeToggle.checked && !isHidden('indicators'));
    render();
  }
  onLayerChange(updateLayers);
  volumeToggle.onchange = () => {
    saveVolumePreference(volumeToggle.checked);
    updateLayers();
  };
  function render() {
    if (profile) { candles.detachPrimitive(profile); profile = undefined; }
    for (const item of series) chart.removeSeries(item);
    series = [];
    refreshLabels();
    const val=wolfeField;
    const wolfeOptions={...wolfeDefaults,length:Math.max(3,Number(val('length').value)||8),depth:Math.max(50,Number(val('depth').value)||250),minLevel:Math.max(0,Number(val('minLevel').value)||0),direction:val('direction').value as 'Long'|'Short'|'Both',minimumRR:Math.max(1,Number(val('minimumRR').value)||1),suppressOverlap:(val('suppressOverlap') as HTMLInputElement).checked,strictOriginalRR:(val('strictOriginalRR') as HTMLInputElement).checked,enableContextTags:(val('enableContextTags') as HTMLInputElement).checked,contextLookbackBars:Math.max(2,Number(val('contextLookbackBars').value)||30),contextMinTrendMovePercent:Math.max(0,Number(val('contextMinTrendMovePercent').value)||0),contextMaxFlatRangePercent:Math.max(0,Number(val('contextMaxFlatRangePercent').value)||0),contextMinTrendEfficiency:Math.max(0,Math.min(1,Number(val('contextMinTrendEfficiency').value)||0))};
    wolfe.setData(data,wolfeOptions,tick(),val('theme').value==='Light');
    if (isHidden('indicators')) { markers.setMarkers([]); return; }
    const aoDivergences = configs.has('AO') && divergenceToggles[0].input.checked
      ? findDivergences(data, williamsOscillators(data).ao) : [];
    const rsiDivergences = configs.has('RSI') && divergenceToggles[1].input.checked
      ? findDivergences(data, rsi(data, configs.get('RSI') ?? 14)) : [];
    markers.setMarkers([...aoDivergences, ...rsiDivergences].map(item => ({
      time: item.price[1].time as UTCTimestamp,
      position: item.kind === 'bullish' ? 'belowBar' as const : 'aboveBar' as const,
      color: item.kind === 'bullish' ? '#36c8a5' : '#ef7083',
      shape: item.kind === 'bullish' ? 'arrowUp' as const : 'arrowDown' as const,
    })).sort((a, b) => Number(a.time) - Number(b.time)));
    updateFractals?.();
    const close = data.map(c => point(c, c.close));
    const line = (values: Point[], color: string, pane: number) => {
      const item = chart.addSeries(LineSeries, { color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true }, pane);
      item.setData(values); series.push(item);
    };
    for (const [kind, period] of configs) {
      if (kind === 'AO' || kind === 'AC') {
        const values = williamsOscillators(data)[kind.toLowerCase() as 'ao' | 'ac'];
        const pane = chart.panes().length;
        const histogram = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
        indicatorLabel(histogram, () => [kind]);
        histogram.setData(values.map((item, index) => ({ ...item,
          color: index === 0 || item.value >= values[index - 1].value ? '#36c8a5' : '#ef7083' })));
        series.push(histogram);
        if (kind === 'AO') for (const pair of aoDivergences) {
          const segment = chart.addSeries(LineSeries, { color: pair.kind === 'bullish' ? '#36c8a5' : '#ef7083',
            lineWidth: 2, priceLineVisible: false, lastValueVisible: false }, pane);
          segment.setData(pair.ao.map(item => ({ time: item.time as UTCTimestamp, value: item.value })));
          series.push(segment);
        }
      }
      if (kind === 'Alligator') {
        line(alligator(data, 13, 8), '#4c8dff', 0);
        line(alligator(data, 8, 5), '#ef7083', 0);
        line(alligator(data, 5, 3), '#36c8a5', 0);
      }
      if (kind === 'SMA') line(sma(close, period), '#f1c65a', 0);
      if (kind === 'EMA') line(ema(close, period), '#a58bff', 0);
      if (kind === 'RSI') {
        const pane = chart.panes().length;
        line(rsi(data, period), '#bd93ff', pane);
        indicatorLabel(series[series.length - 1], () => ['RSI (' + period + ')']);
        for (const pair of rsiDivergences) {
          const segment = chart.addSeries(LineSeries, { color: pair.kind === 'bullish' ? '#36c8a5' : '#ef7083',
            lineWidth: 2, priceLineVisible: false, lastValueVisible: false }, pane);
          segment.setData(pair.ao.map(item => ({ time: item.time as UTCTimestamp, value: item.value })));
          series.push(segment);
        }
      }
      if (kind === 'MACD') {
        const fast = ema(close, period);
        const slow = ema(close, period * 2);
        const fastMap = new Map(fast.map(p => [p.time, p.value]));
        const macd = slow.map(p => ({ time: p.time, value: fastMap.get(p.time)! - p.value }));
        const signal = ema(macd, 9);
        const signalMap = new Map(signal.map(p => [p.time, p.value]));
        const pane = chart.panes().length;
        line(macd, '#5ec8ff', pane);
        indicatorLabel(series[series.length - 1], () => ['MACD (' + period + ', ' + period * 2 + ', 9)']);
        line(signal, '#f7ad62', pane);
        const histogram = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
        histogram.setData(macd.filter(p => signalMap.has(p.time)).map(p => ({ ...p, value: p.value - signalMap.get(p.time)!, color: p.value >= signalMap.get(p.time)! ? '#36c8a580' : '#ef708380' })));
        series.push(histogram);
      }
      if (kind === 'Профиль объёма' && data.length) {
        const sample = data.slice(-period);
        const min = Math.min(...sample.map(c => c.low));
        const max = Math.max(...sample.map(c => c.high));
        const bins = Array<number>(24).fill(0);
        for (const c of sample) {
          const index = max === min ? 0 : Math.min(23, Math.floor(((c.high + c.low + c.close) / 3 - min) / (max - min) * 24));
          bins[index] += c.volume;
        }
        const peak = Math.max(...bins);
        profile = { paneViews: () => [{ renderer: () => ({ draw(target) {
          target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            if (!peak || max === min) return;
            bins.forEach((volume, i) => {
              const top = candles.priceToCoordinate(min + (max - min) * (i + 1) / 24);
              const bottom = candles.priceToCoordinate(min + (max - min) * i / 24);
              if (top === null || bottom === null) return;
              const width = volume / peak * mediaSize.width * 0.25;
              context.fillStyle = '#759cff66';
              context.fillRect(mediaSize.width - width, top, width, Math.max(1, bottom - top - 1));
            });
          });
        } }) }] };
        candles.attachPrimitive(profile);
      }
    }
  }
  return { setData(value: MoexCandle[]) { data = value; if (configs.size || (wolfeField('enabled') as HTMLInputElement).checked) render(); else wolfe.setData(data,{...wolfeDefaults},tick()); } };
}
