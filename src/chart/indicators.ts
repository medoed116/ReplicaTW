import { createSeriesMarkers, HistogramSeries, LineSeries } from 'lightweight-charts';
import type { IChartApi, ISeriesApi, ISeriesPrimitive, UTCTimestamp } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import { indicatorLabel } from './indicator-label';
import { findDivergences } from './ao-divergence';
import { alligator, fractals, williamsOscillators } from './williams';
import { isHidden, onLayerChange } from '../drawings/visibility';
import { readVolumePreference, saveVolumePreference } from '../storage/indicator-settings';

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

export function mountIndicators(chart: IChartApi, candles: ISeriesApi<'Candlestick'>, setVolume: (visible: boolean) => void) {
  let data: MoexCandle[] = [];
  let series: ISeriesApi<'Line' | 'Histogram'>[] = [];
  let profile: ISeriesPrimitive | undefined;
  const markers = createSeriesMarkers(candles, []);
  const configs = new Map<Kind, number>();
  const divergenceToggle = document.querySelector<HTMLInputElement>('#ao-divergence')!;
  const divergenceKey = 'replicatw.indicators.ao-divergence';
  try { divergenceToggle.checked = localStorage.getItem(divergenceKey) === 'true'; } catch { /* Хранилище может быть недоступно. */ }
  const refreshLabels = indicatorLabel(candles, () => isHidden('indicators') ? [] : [...configs].flatMap(([kind, period]) => {
    if (kind === 'Alligator') return ['Alligator (13, 8, 5)'];
    if (kind === 'Fractals') return ['Fractals (5)'];
    if (kind === 'SMA' || kind === 'EMA' || kind === 'Профиль объёма') return [kind + ' (' + period + ')'];
    return [];
  }));
  const dialog = document.querySelector<HTMLDialogElement>('#indicators')!;
  document.querySelector<HTMLButtonElement>('#indicators-toggle')!.onclick = () => dialog.showModal();
  dialog.querySelectorAll<HTMLInputElement>('[data-kind] input').forEach(input => input.onchange = () => {
    const row = input.closest<HTMLElement>('[data-kind]')!;
    const kind = row.dataset.kind as Kind;
    const enabled = row.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked;
    const period = row.querySelector<HTMLInputElement>('input[type=number]')!;
    if (period) period.value = String(Math.max(2, Math.min(500, Math.floor(Number(period.value) || 14))));
    if (enabled) configs.set(kind, period ? Number(period.value) : 0); else configs.delete(kind);
    if (kind === 'AO') divergenceToggle.disabled = !enabled;
    render();
  });
  divergenceToggle.onchange = () => {
    try { localStorage.setItem(divergenceKey, String(divergenceToggle.checked)); } catch { /* Настройка действует до закрытия страницы. */ }
    render();
  };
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
    if (isHidden('indicators')) { markers.setMarkers([]); return; }
    const priceMarkers = configs.has('Fractals') ? fractals(data) : [];
    const divergences = configs.has('AO') && divergenceToggle.checked
      ? findDivergences(data, williamsOscillators(data).ao) : [];
    markers.setMarkers([...priceMarkers, ...divergences.map(item => ({
      time: item.price[1].time as UTCTimestamp,
      position: item.kind === 'bullish' ? 'belowBar' as const : 'aboveBar' as const,
      color: item.kind === 'bullish' ? '#36c8a5' : '#ef7083',
      shape: item.kind === 'bullish' ? 'arrowUp' as const : 'arrowDown' as const,
    }))].sort((a, b) => Number(a.time) - Number(b.time)));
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
        if (kind === 'AO') for (const pair of divergences) {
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
        line(rsi(data, period), '#bd93ff', chart.panes().length);
        indicatorLabel(series[series.length - 1], () => ['RSI (' + period + ')']);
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
  return { setData(value: MoexCandle[]) { data = value; if (configs.size) render(); } };
}
