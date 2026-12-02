export const timeframes = ['1m', '5m', '10m', '15m', '30m', '1h', '3h', '4h', 'D', 'W', 'M'] as const;
export type Timeframe = typeof timeframes[number];

export const instruments = [
  { ticker: 'IRUS.P', name: 'Индекс Мосбиржи', source: 'MOEX · IMOEXF', contract: 'IMOEXF' },
  { ticker: 'USDRUB.P', name: 'Доллар США / рубль', source: 'MOEX · USDRUBF', contract: 'USDRUBF' },
  {
    ticker: 'BRENT', name: 'Спотовая нефть Brent · CFD', source: 'Velocity Trade', widgetSymbol: 'VELOCITY:BRENT',
    attribution: 'https://www.tradingview.com/symbols/BRENT/?exchange=VELOCITY',
  },
  { ticker: 'GD1', name: 'Золото', source: 'MOEX · фьючерсы GOLD', contract: 'GD', series: 'GOLD' },
  { ticker: 'NG1', name: 'Природный газ', source: 'MOEX · фьючерсы NG', contract: 'NG', series: 'NG' },
  { ticker: 'XAGUSD', name: 'Серебро / доллар США', source: 'GetData · архив', contract: '', attribution: 'https://github.com/getdata-finance/xagusd-1m-ohlcv-metals-historical-data' },
  { ticker: 'SBER', name: 'Сбербанк', source: 'MOEX · акции', contract: 'SBER' },
] as const;

export type Instrument = typeof instruments[number];
export type EmbeddedInstrument = Extract<Instrument, { widgetSymbol: string }>;
export type PublishedInstrument = Exclude<Instrument, EmbeddedInstrument>;
export const defaultFavorites = instruments.slice(0, 6).map(({ ticker }) => ticker);

export function findInstrument(ticker: unknown): Instrument | undefined {
  return instruments.find(instrument => instrument.ticker === ticker);
}
