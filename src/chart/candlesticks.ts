import { CandlestickSeries, ColorType, HistogramSeries, createChart } from 'lightweight-charts';
import type { Logical, UTCTimestamp } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import type { Timeframe } from '../data/instruments';
import { formatMoscowCrosshair, formatMoscowTick } from './moscow-time-scale';

const green = '#36c8a5';
const red = '#ef7083';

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
    rightPriceScale: { borderColor: '#2a3647' },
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
  const volume = chart.addSeries(HistogramSeries, {
    priceFormat: { type: 'volume' },
    priceLineVisible: false,
    lastValueVisible: false,
  }, 1);
  chart.panes()[0].setStretchFactor(4);
  chart.panes()[1].setStretchFactor(1);

  return {
    show(data: MoexCandle[], timeframe: Timeframe, prepend: number | null): void {
      const scale = chart.timeScale();
      const range = prepend === null ? null : scale.getVisibleLogicalRange();
      scale.applyOptions({ timeVisible: timeframe !== 'D' && timeframe !== 'W' && timeframe !== 'M' });
      candles.setData(data.map(candle => ({ ...candle, time: candle.time as UTCTimestamp })));
      volume.setData(data.map(candle => ({
        time: candle.time as UTCTimestamp,
        value: candle.volume,
        color: candle.close >= candle.open ? '#36c8a575' : '#ef708375',
      })));

      if (range && prepend !== null) {
        scale.setVisibleLogicalRange({ from: (range.from + prepend) as Logical, to: (range.to + prepend) as Logical });
      } else {
        scale.setVisibleLogicalRange({ from: Math.max(0, data.length - 65) as Logical, to: (data.length + 2) as Logical });
      }
    },
    onNearStart(load: () => void): void {
      chart.timeScale().subscribeVisibleLogicalRangeChange(range => {
        if (range && range.from < 50) load();
      });
    },
  };
}
