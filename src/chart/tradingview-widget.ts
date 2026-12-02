import type { EmbeddedInstrument, Timeframe } from '../data/instruments';
import { moscowTimeZone } from '../data/moscow-time';

const intervals: Record<Timeframe, string> = { '1m': '1', '10m': '10', '1h': '60', '4h': '240', D: 'D', W: 'W', M: 'M' };

export function mountTradingViewWidget(
  host: HTMLElement, instrument: EmbeddedInstrument, frame: Timeframe, onError: () => void,
): void {
  const container = document.createElement('div');
  container.className = 'tradingview-widget-container';
  const plot = document.createElement('div');
  plot.className = 'tradingview-widget-container__widget';
  const attribution = document.createElement('div');
  attribution.className = 'tradingview-widget-copyright';
  const link = document.createElement('a');
  link.href = instrument.attribution;
  link.textContent = `${instrument.widgetSymbol} на TradingView`;
  attribution.append(link);

  const script = document.createElement('script');
  script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  script.async = true;
  script.textContent = JSON.stringify({
    autosize: true,
    symbol: instrument.widgetSymbol,
    interval: intervals[frame],
    timezone: moscowTimeZone,
    theme: 'dark',
    style: '1',
    locale: 'ru',
    allow_symbol_change: false,
    hide_top_toolbar: true,
    hide_side_toolbar: true,
    hide_legend: false,
  });
  script.addEventListener('error', onError, { once: true });
  container.append(plot, attribution, script);
  host.replaceChildren(container);
}
