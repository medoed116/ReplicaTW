import type { Instrument, Timeframe } from './instruments';
import type { MoexCandle } from './moex';

export interface MarketPage {
  updatedAt: string;
  pages: number;
  candles: MoexCandle[];
}

export async function loadMarketPage(instrument: Instrument, frame: Timeframe, page: number): Promise<MarketPage> {
  const path = `data/market/${encodeURIComponent(instrument.ticker)}/${frame}/${page}.json`;
  const response = await fetch(import.meta.env.BASE_URL + path, { cache: 'no-cache' });
  if (response.status === 404) throw new Error('Свечи пока недоступны.');
  if (!response.ok) throw new Error(`История недоступна (HTTP ${response.status}).`);

  const data = await response.json() as MarketPage;
  if (!Number.isFinite(Date.parse(data.updatedAt)) || !Number.isInteger(data.pages) || data.pages <= page
    || !Array.isArray(data.candles) || data.candles.length === 0 || !data.candles.every((candle, index) =>
      candle && Number.isSafeInteger(candle.time)
      && (index === 0 || candle.time > data.candles[index - 1].time)
      && [candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite))) {
    throw new Error('Получен некорректный файл свечей.');
  }
  return data;
}

export function combineCandles(earlier: MoexCandle[], later: MoexCandle[]): MoexCandle[] {
  const byTime = new Map(earlier.map(candle => [candle.time, candle]));
  for (const candle of later) byTime.set(candle.time, candle);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}
