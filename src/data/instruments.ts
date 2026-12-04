export const timeframes = ['1m', '5m', '10m', '15m', '30m', '1h', '3h', '4h', 'D', 'W', 'M'] as const;
export type Timeframe = typeof timeframes[number];
export const intradaySeconds: Partial<Record<Timeframe, number>> = {
  '1m': 60, '5m': 300, '10m': 600, '15m': 900, '30m': 1800, '1h': 3600, '3h': 10800, '4h': 14400,
};
export const minuteFrames = ['5m', '15m', '30m'] as const;
export const minuteGridVersion = 2;

export function usesMinuteGrid(frame: Timeframe): boolean {
  return minuteFrames.some(candidate => candidate === frame);
}

export const instruments = [
  { ticker: 'IRUS.P', name: 'Индекс Мосбиржи', source: 'MOEX · IMOEXF', contract: 'IMOEXF' },
  { ticker: 'USDRUB.P', name: 'Доллар США / рубль', source: 'MOEX · USDRUBF', contract: 'USDRUBF' },
  { ticker: 'GD1', name: 'Золото', source: 'MOEX · фьючерсы GOLD', contract: 'GD', series: 'GOLD' },
  { ticker: 'NG1', name: 'Природный газ', source: 'MOEX · фьючерсы NG', contract: 'NG', series: 'NG' },
  { ticker: 'IRUS', name: 'Индекс Мосбиржи', source: 'MOEX · IMOEX', contract: 'IMOEX' },
  { ticker: 'SBER', name: 'Сбербанк', source: 'MOEX · акции', contract: 'SBER' },
] as const;

export type Instrument = typeof instruments[number];
export const defaultFavorites = ['IRUS.P', 'USDRUB.P', 'GD1', 'NG1'] as const satisfies readonly Instrument['ticker'][];

export function findInstrument(ticker: unknown): Instrument | undefined {
  return instruments.find(instrument => instrument.ticker === ticker);
}
