import { CandlestickSeries, ColorType, createChart } from 'lightweight-charts';
import { demoCandles } from '../data/demo';
import { formatMoscowCrosshair, formatMoscowTick } from './moscow-time-scale';

export function mountChart(container: HTMLElement): void {
  const chart = createChart(container, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: '#101721' },
      textColor: '#9caac0',
      attributionLogo: false,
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
  });

  const candles = chart.addSeries(CandlestickSeries, {
    upColor: '#36c8a5',
    downColor: '#ef7083',
    wickUpColor: '#36c8a5',
    wickDownColor: '#ef7083',
    borderVisible: false,
  });
  candles.setData(demoCandles);
  chart.timeScale().fitContent();
}
