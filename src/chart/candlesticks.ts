import { mountSmc } from './smc-integration';
import { mountPriceAction } from './price-action-integration';
import type { GerchikSetup } from './gerchik-scanner';
import type { Level } from './level-engine';
import { harmonicOverlay } from './harmonic-overlay';
import { CandlestickSeries, BaselineSeries, LineSeries, ColorType, CrosshairMode, HistogramSeries, TrackingModeExitMode, createChart } from 'lightweight-charts';
import type { ISeriesApi, Logical, MouseEventParams, UTCTimestamp } from 'lightweight-charts';
import { createSeriesMarkers } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import type { Instrument, Timeframe } from '../data/instruments';
import { mountDrawingEngine } from '../drawings/engine';
import type { CandlePrices } from '../ui/market-legend';
import { indicatorLabel } from './indicator-label';
import { installChartTypes } from './chart-types';
import { installCandleCountdown } from './candle-countdown';
import { mountIndicators } from './indicators';
import { formatMoscowCrosshair, formatMoscowTick } from './moscow-time-scale';
import { installPriceScaleControls } from './price-scale';
import { priceStep } from '../drawings/price-labels';

const green = '#36c8a5';
const red = '#ef7083';

export interface ChartMarketState {
  ticker?: Instrument['ticker'];
  timeframe: Timeframe;
  candles: MoexCandle[];
}

function candleBar(candle: MoexCandle) {
  return { ...candle, time: candle.time as UTCTimestamp };
}

function volumeBar(candle: MoexCandle) {
  return {
    time: candle.time as UTCTimestamp,
    value: candle.volume,
    color: candle.close >= candle.open ? '#36c8a575' : '#ef708375',
  };
}

export function mountChart(container: HTMLElement) {
  const chart = createChart(container, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: '#101721' },
      textColor: '#9caac0',
      attributionLogo: false,
      panes: { separatorColor: '#253143', enableResize: false },
    },
    grid: {
      vertLines: { color: '#1d2837' },
      horzLines: { color: '#1d2837' },
    },
    localization: { locale: 'ru-RU', timeFormatter: formatMoscowCrosshair },
    crosshair: { mode: CrosshairMode.Normal },
    trackingMode: { exitMode: TrackingModeExitMode.OnTouchEnd },
    rightPriceScale: { borderColor: '#2a3647', scaleMargins: { top: 0.08, bottom: 0.1 } },
    timeScale: {
      borderColor: '#2a3647',
      rightOffset: 3,
      timeVisible: true,
      secondsVisible: false,
      tickMarkFormatter: formatMoscowTick,
    },
    handleScale: { pinch: true },
    handleScroll: { horzTouchDrag: true, vertTouchDrag: false },
  });

  const candles = chart.addSeries(CandlestickSeries, {
    upColor: green, downColor: red, wickUpColor: green, wickDownColor: red, borderVisible: false,
  });
  chart.panes()[0].setStretchFactor(4);
  const types = installChartTypes(chart, candles, container);
  const setCountdown = installCandleCountdown(container, chart, candles);
  const priceScale = installPriceScaleControls(chart);
  const drawings = mountDrawingEngine(container, chart, candles, priceScale.setDrawingMode);
  let volume: ISeriesApi<'Histogram'> | undefined;
  let currentData: MoexCandle[] = [];
  let currentTicker: Instrument['ticker'] | undefined;
  let currentTimeframe: Timeframe = '1h';
  const bounceMarkers = createSeriesMarkers(candles, []);
  const zones: ISeriesApi<'Baseline'>[] = [];
  const bounceLines: ReturnType<typeof candles.createPriceLine>[] = [];
  const elderMarkers = createSeriesMarkers(candles, []);
  const marketStateListeners = new Set<(state: ChartMarketState) => void>();
  function notifyMarketState(): void {
    const state = { ticker: currentTicker, timeframe: currentTimeframe, candles: currentData };
    for (const listener of marketStateListeners) listener(state);
  }
  function setVolume(visible: boolean): void {
    if (volume) chart.removeSeries(volume);
    volume = undefined;
    if (visible) {
      volume = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false,
      }, 1);
      volume.attachPrimitive(drawings.volumeGuide);
      indicatorLabel(volume, () => ['Объём']);
      volume.setData(currentData.map(volumeBar));
      chart.panes()[1].setStretchFactor(1);
    }
  }
  const smc = mountSmc(chart, candles);
  const priceAction = mountPriceAction(chart, candles);
  const indicators = mountIndicators(chart, candles, setVolume, () => priceStep(currentTicker) ?? 0);

  const levels: ISeriesApi<'Line'>[] = [];
  return {
    drawSetup(setup?: GerchikSetup) {
      for (const line of bounceLines.splice(0)) candles.removePriceLine(line);
      bounceMarkers.setMarkers([]);
      for (const zone of zones.splice(0)) chart.removeSeries(zone);
      if (!setup) return;
      const long = setup.direction === 'LONG';
      const indices = [setup.bars.bsuIndex, setup.bars.bpu1Index, setup.bars.bpu2Index];
      bounceMarkers.setMarkers(indices.map((index, n) => ({
        time: currentData[index].time as UTCTimestamp, text: (setup.strategy === 'BOUNCE' ? ['БСУ','БПУ1','БПУ2'] : ['Поджатие / База','Пробой',setup.mode === 'RETEST' ? 'Ретест' : 'Импульс'])[n],
        position: long ? 'belowBar' : 'aboveBar', shape: 'circle', size: .5, color: long ? green : red,
      })));
      const band = (from: number, to: number, bottom: number, top: number, color: string) => {
        if (!currentData[from] || !currentData[to] || from >= to) return;
        const series = chart.addSeries(BaselineSeries, {
          baseValue: { type: 'price', price: bottom }, topLineColor: color, bottomLineColor: color,
          topFillColor1: color + '25', topFillColor2: color + '25',
          bottomFillColor1: color + '25', bottomFillColor2: color + '25',
          priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
          autoscaleInfoProvider: () => null,
        });
        series.setData([from,to].map(i => ({ time: currentData[i].time as UTCTimestamp, value: top })));
        zones.push(series);
      };
      const start = setup.bars.bpu2Index;
      const end = Math.min(start + 6, currentData.length - 1);
      band(start,end,setup.entryPrice,setup.stopLoss,red);
      if (setup.takeProfit !== null) band(start,end,setup.entryPrice,setup.takeProfit,green);
      if (setup.strategy === 'BREAKOUT') {
        const base = currentData.slice(setup.baseStart,setup.breakoutIndex);
        band(setup.baseStart,setup.breakoutIndex,Math.min(...base.map(b=>b.low)),Math.max(...base.map(b=>b.high)),'#dba85b');
      }
      const caption = document.querySelector<HTMLElement>('#bounce-chart');
      if (caption) {
        caption.hidden = false;
        caption.textContent = 'R:R = 1:' + (setup.riskRewardRatio?.toFixed(1) ?? '—')
          + ' | ATR пройден: ' + (setup.atrUsedPercent?.toFixed(0) ?? '—') + '%'
          + (setup.rejectionReason ? ' · ' + setup.rejectionReason : '');
      }
      for (const [title, price, color] of [['Entry',setup.entryPrice,'#b9bed0'],['SL',setup.stopLoss,red],['TP',setup.takeProfit,green]] as const) {
        if (price !== null) bounceLines.push(candles.createPriceLine({ price, title, color, lineWidth: 1 }));
      }
    },
    drawLevels(items: Level[]) {
      while (levels.length > items.length) chart.removeSeries(levels.pop()!);
      items.forEach((level, i) => {
        const series = levels[i] ??= chart.addSeries(LineSeries, { lineWidth: 1, priceLineVisible: false,
          lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
        const start = currentData.find(c => c.time >= level.confirmedAt);
        const end = currentData.at(-1);
        series.applyOptions({ title: 'D1 · сила ' + level.strengthScore, lastValueVisible: true, color: level.type === 'mirror' ? '#dba85b' : level.type === 'support' ? '#469988' : '#b16977' });
        series.setData(start && end ? (start === end ? [end] : [start,end]).map(c => ({ time: c.time as UTCTimestamp, value: level.price })) : []);
      });
    },
    harmonic: harmonicOverlay(chart,candles),
    setCountdown,
    alertSnapshot: drawings.alertSnapshot,
    checkAlerts: drawings.checkAlerts,
    setTapeMarket: types.setMarket,
    setElderMarkers(markers: { time: number; side: 'buy' | 'sell'; early?: boolean }[]): void {
      elderMarkers.setMarkers(markers.map(marker => ({
        time: marker.time as UTCTimestamp,
        position: marker.side === 'buy' ? 'belowBar' : 'aboveBar',
        color: marker.side === 'buy' ? green : red,
        shape: marker.side === 'buy' ? 'arrowUp' : 'arrowDown',
        text: marker.early ? 'E' : marker.side === 'buy' ? 'B' : 'S',
        size: 1,
      })));
    },
    focusCandle(time: number): boolean {
      const index = currentData.findIndex(candle => candle.time === time);
      if (index < 0) return false;
      const scale = chart.timeScale();
      const visible = scale.getVisibleLogicalRange();
      const span = visible ? Math.max(30, visible.to - visible.from) : Math.min(100, currentData.length);
      scale.setVisibleLogicalRange({ from: Math.max(0, index - span / 2) as Logical, to: (index + span / 2) as Logical });
      return true;
    },
    subscribeMarketState(listener: (state: ChartMarketState) => void): () => void {
      marketStateListeners.add(listener);
      listener({ ticker: currentTicker, timeframe: currentTimeframe, candles: currentData });
      return () => marketStateListeners.delete(listener);
    },
    show(data: MoexCandle[], timeframe: Timeframe, prepend: number | null, ticker?: Instrument['ticker']): void {
      const scale = chart.timeScale();
      const range = prepend === null ? null : scale.getVisibleLogicalRange();
      if (prepend === null) chart.clearCrosshairPosition();
      scale.applyOptions({ timeVisible: timeframe !== 'D' && timeframe !== 'W' && timeframe !== 'M' });
      candles.setData(data.map(candleBar));
      currentData = data;
      currentTimeframe = timeframe;
      types.setData(data);
      volume?.setData(data.map(volumeBar));

      if (range && prepend !== null) {
        scale.setVisibleLogicalRange({ from: (range.from + prepend) as Logical, to: (range.to + prepend) as Logical });
      } else {
        scale.setVisibleLogicalRange({ from: Math.max(0, data.length - types.initialCount()) as Logical, to: (data.length + 2) as Logical });
      }
      priceScale.showMarket(ticker !== currentTicker);
      currentTicker = ticker;
      drawings.setMarket(data, timeframe, ticker);
      indicators.setData(data);
      smc.setData(data, currentTicker, currentTimeframe, priceStep(currentTicker) ?? 0);
      priceAction.setData(data, currentTicker, currentTimeframe, priceStep(currentTicker) ?? 0);
      notifyMarketState();
    },
    updateTail(previous: MoexCandle[], data: MoexCandle[], start: number): void {
      const scale = chart.timeScale();
      const range = scale.getVisibleLogicalRange();
      const removed = previous.length - start;
      const rewrite = removed > 1 || (removed === 1 && data[start]?.time !== previous[start].time);

      if (rewrite) {
        candles.pop(removed);
        volume?.pop(removed);
      }
      for (let i = start; i < data.length; i++) {
        candles.update(candleBar(data[i]));
        volume?.update(volumeBar(data[i]));
      }
      if (rewrite && range) {
        const atLatest = range.to >= previous.length - 1;
        const anchor = Math.min(previous.length - 1, Math.max(0, Math.floor(range.from)));
        const shift = atLatest ? data.length - previous.length :
          Math.max(0, data.findIndex(candle => candle.time === previous[anchor].time) - anchor);
        scale.setVisibleLogicalRange({ from: (range.from + shift) as Logical, to: (range.to + shift) as Logical });
      }
      currentData = data;
      types.updateTail(data, start, rewrite ? removed : 0);
      drawings.updateData(data);
      indicators.setData(data);
      smc.setData(data, currentTicker, currentTimeframe, priceStep(currentTicker) ?? 0);
      priceAction.setData(data, currentTicker, currentTimeframe, priceStep(currentTicker) ?? 0);
      notifyMarketState();
    },
    onNearStart(load: () => void): void {
      chart.timeScale().subscribeVisibleLogicalRangeChange(range => {
        if (range && range.from < 50) load();
      });
    },
    onCandleSelection(select: (candle?: CandlePrices) => void): void {
      function atPoint(event: MouseEventParams): CandlePrices | undefined {
        const data = event.seriesData.get(candles);
        if (typeof event.time === 'number' && data && 'open' in data) {
          const { open, high, low, close } = data;
          return { time: event.time, open, high, low, close };
        }
      }
      chart.subscribeCrosshairMove(event => select(atPoint(event)));
      chart.subscribeClick(event => select(atPoint(event)));
    },
  };
}
