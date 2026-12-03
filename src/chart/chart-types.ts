import { BarSeries, LineSeries } from 'lightweight-charts';
import type { AutoscaleInfo, IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import type { Instrument, Timeframe } from '../data/instruments';
import { groupTape } from '../data/footprint';
import type { Tape } from '../data/footprint';
import { priceStep } from '../drawings/price-labels';
import { footprintLayer } from './footprint';

type Mode = 'candles' | 'bars' | 'line' | 'footprint';
const names: Record<Mode, string> = { candles: 'Свечи', bars: 'Бары', line: 'Линия', footprint: 'Кластерный объём' };
const green = '#36c8a5', red = '#ef7083';
const format = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

export function installChartTypes(chart: IChartApi, candles: ISeriesApi<'Candlestick'>, container: HTMLElement) {
  const open = document.querySelector<HTMLButtonElement>('#chart-type-button')!;
  const dialog = document.querySelector<HTMLDialogElement>('#chart-types')!;
  const info = document.querySelector<HTMLElement>('#footprint-info')!;
  const latest = document.querySelector<HTMLButtonElement>('#footprint-latest')!;
  const choices = dialog.querySelectorAll<HTMLButtonElement>('[data-type]');
  const paint = footprintLayer(chart, candles);
  let mode: Mode = 'candles';
  let bars: ISeriesApi<'Bar'> | undefined;
  let line: ISeriesApi<'Line'> | undefined;
  let data: MoexCandle[] = [];
  let market: { ticker?: Instrument['ticker']; frame: Timeframe; snapshot?: string } = { frame: '1h' };
  let loaded: Tape | undefined;
  let controller: AbortController | undefined;
  let previousSpacing = 6;
  let focusOnLoad = false;
  let lastCovered: number | undefined;

  function showLatest(): void {
    if (lastCovered === undefined) return;
    const scale = chart.timeScale();
    const index = data.findIndex(candle => candle.time === lastCovered);
    if (index < 0) return;
    const count = Math.max(3, chart.paneSize().width / Math.max(76, scale.options().barSpacing));
    scale.setVisibleLogicalRange({ from: index + 0.7 - count, to: index + 0.7 });
  }
  latest.onclick = showLatest;

  function showTape(): void {
    const levels = loaded?.levels ?? [];
    const grouped = groupTape(levels, market.frame);
    paint(grouped, priceStep(market.ticker) ?? 0.01);
    lastCovered = undefined;
    for (let i = data.length - 1; i >= 0; i--) {
      if (grouped.has(data[i].time)) { lastCovered = data[i].time; break; }
    }
    latest.hidden = lastCovered === undefined;
    if (lastCovered !== undefined && focusOnLoad) showLatest();
    if (lastCovered !== undefined) focusOnLoad = false;
    if (!levels.length) {
      info.textContent = 'Лента сделок для этого снимка недоступна';
      return;
    }
    const span = [levels[0][0], levels.at(-1)![0]].map(t => format.format(t * 1000)).join(' — ');
    info.textContent = 'Лента · продажи × покупки · лоты · ' + span + ' МСК';
  }

  async function loadTape(): Promise<void> {
    controller?.abort();
    loaded = undefined;
    latest.hidden = true;
    lastCovered = undefined;
    paint(new Map(), 0.01);
    if (mode !== 'footprint') return;
    if (!market.ticker || !market.snapshot) { showTape(); return; }
    info.textContent = 'Загрузка ленты сделок…';
    const active = controller = new AbortController();
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'data/market/' + market.ticker + '/footprint.json', {
        cache: 'no-cache', signal: active.signal,
      });
      if (!response.ok) throw new Error(String(response.status));
      const tape: Tape = await response.json();
      if (active.signal.aborted) return;
      if (tape.updatedAt !== market.snapshot || !Array.isArray(tape.levels)) throw new Error('Снимок изменился');
      loaded = tape;
    } catch {
      if (active.signal.aborted) return;
    }
    showTape();
  }

  function options(): void {
    const last = data.at(-1);
    const color = last && last.close < last.open ? red : green;
    const hidden = mode === 'line' || mode === 'bars';
    candles.applyOptions({
      upColor: hidden ? 'transparent' : green, downColor: hidden ? 'transparent' : red,
      wickVisible: !hidden, priceLineColor: color,
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => mode === 'line' && line ? null : original(),
    });
  }
  const asBar = (c: MoexCandle) => ({ ...c, time: c.time as UTCTimestamp });
  const asPoint = (c: MoexCandle) => ({ value: c.close, time: c.time as UTCTimestamp });
  function setData(next: MoexCandle[]): void {
    data = next;
    bars?.setData(data.map(asBar));
    line?.setData(data.map(asPoint));
    options();
  }

  function choose(next: Mode): void {
    if (bars) chart.removeSeries(bars);
    if (line) chart.removeSeries(line);
    bars = undefined;
    line = undefined;
    const scale = chart.timeScale();
    if (next === 'footprint' && mode !== next) {
      focusOnLoad = true;
      previousSpacing = scale.options().barSpacing;
      scale.applyOptions({ barSpacing: Math.max(76, previousSpacing) });
    } else if (mode === 'footprint' && next !== mode) {
      scale.applyOptions({ barSpacing: previousSpacing });
    }
    mode = next;
    const common = { priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
    if (mode === 'bars') bars = chart.addSeries(BarSeries, { ...common, upColor: green, downColor: red, openVisible: true });
    if (mode === 'line') line = chart.addSeries(LineSeries, { ...common, color: '#68bded', lineWidth: 2 });
    setData(data);
    container.setAttribute('aria-label', names[mode]);
    open.title = 'Тип графика · ' + names[mode];
    info.hidden = mode !== 'footprint';
    for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.type === mode));
    void loadTape();
  }
  open.onclick = () => dialog.showModal();
  for (const button of choices) button.onclick = () => {
    dialog.close();
    const next = button.dataset.type as Mode;
    if (mode !== next) choose(next);
    try { localStorage.setItem('replicatw.chart.type', next); } catch { /* Хранилище может быть отключено. */ }
  };
  let saved: string | null = null;
  try { saved = localStorage.getItem('replicatw.chart.type'); } catch { /* Используем свечи. */ }
  choose(saved && Object.hasOwn(names, saved) ? saved as Mode : 'candles');

  return {
    setData,
    updateTail(next: MoexCandle[], start: number, pop: number): void {
      if (pop) { bars?.pop(pop); line?.pop(pop); }
      for (const c of next.slice(start)) { bars?.update(asBar(c)); line?.update(asPoint(c)); }
      data = next;
      options();
    },
    setMarket(ticker: Instrument['ticker'] | undefined, frame: Timeframe, snapshot?: string): void {
      const changed = market.ticker !== ticker || market.snapshot !== snapshot;
      const reframe = market.frame !== frame;
      if (market.ticker !== ticker || reframe) focusOnLoad = true;
      market = { ticker, frame, snapshot };
      if (changed) void loadTape();
      else if (mode === 'footprint' && reframe && loaded) showTape();
    },
    initialCount: () => mode === 'footprint' ? Math.max(2, Math.floor(chart.paneSize().width / 76) - 1) : 65,
  };
}
