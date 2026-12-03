import type { Instrument, Timeframe } from '../data/instruments';
import type { MoexCandle } from '../data/moex';

const price = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
const delta = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4, signDisplay: 'exceptZero' });
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const fields = ['open', 'high', 'low', 'close'] as const;

export type CandlePrices = Pick<MoexCandle, typeof fields[number] | 'time'>;

export function installMarketLegend() {
  const element = (id: string) => document.getElementById(id)!;
  const symbol = element('market-symbol');
  const ticker = element('current-ticker');
  const name = element('instrument-name');
  const source = element('market-source');
  const quote = element('market-price');
  const change = element('market-change');
  const legend = element('candle-legend');
  const labels = fields.map(key => ({ key, value: element(`candle-${key}`) }));

  return {
    showInstrument(instrument: Instrument): void {
      symbol.textContent = ticker.textContent = instrument.ticker;
      name.textContent = name.title = instrument.name;
      source.textContent = instrument.source;
    },
    showQuote(candle: CandlePrices, previous: CandlePrices | undefined, frame: Timeframe): void {
      quote.textContent = price.format(candle.close);
      change.className = !previous || candle.close === previous.close ? '' : candle.close > previous.close ? 'up' : 'down';
      change.textContent = previous ? delta.format(candle.close - previous.close) : '—';
      if (previous?.close) change.textContent += ` (${percent.format((candle.close - previous.close) / previous.close)})`;
      change.title = `Изменение к закрытию предыдущей свечи · ${frame}`;
    },
    showCandle(candle?: CandlePrices, inspected = false): void {
      legend.toggleAttribute('data-inspected', inspected);
      legend.dataset.direction = !candle || candle.close === candle.open ? 'flat' : candle.close > candle.open ? 'up' : 'down';
      for (const { key, value } of labels) value.textContent = candle ? price.format(candle[key]) : '—';
    },
  };
}
