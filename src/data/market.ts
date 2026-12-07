import type { Instrument, Timeframe } from './instruments';
import { minuteGridVersion, usesMinuteGrid } from './instruments';
import type { MoexCandle } from './moex';

export interface MarketPage {
  dataVersion: number;
  updatedAt: string;
  pages: number;
  candles: MoexCandle[];
  closed?: boolean;
  lastMinute?: number;
  minuteGridVersion?: number;
}

export async function loadDataVersion(signal?: AbortSignal): Promise<number> {
  const response = await fetch(import.meta.env.BASE_URL + 'data/market/manifest.json', { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Не удалось проверить версию данных.');
  const manifest = await response.json() as { dataVersion?: unknown };
  if (!Number.isSafeInteger(manifest.dataVersion) || Number(manifest.dataVersion) < 1) {
    throw new Error('Некорректная версия данных.');
  }
  return Number(manifest.dataVersion);
}

export async function loadMarketPage(
  instrument: Instrument, frame: Timeframe, page: number | 'tail', signal?: AbortSignal, cache: RequestCache = 'no-cache', versionHint?: number,
): Promise<MarketPage> {
  const version = versionHint ?? await loadDataVersion(signal);
  const path = `data/market/${encodeURIComponent(instrument.ticker)}/${frame}/${page}.json`;
  const response = await fetch(import.meta.env.BASE_URL + path, { cache, signal });
  if (response.status === 404) throw new Error('Свечи пока недоступны.');
  if (!response.ok) throw new Error(`История недоступна (HTTP ${response.status}).`);

  const data = await response.json() as MarketPage;
  if (data.dataVersion !== version || !Number.isFinite(Date.parse(data.updatedAt)) || !Number.isInteger(data.pages) || data.pages <= (page === 'tail' ? 0 : page)
    || (usesMinuteGrid(frame) && data.minuteGridVersion !== minuteGridVersion)
    || (data.lastMinute !== undefined && !Number.isSafeInteger(data.lastMinute))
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

export function firstChangedCandle(previous: MoexCandle[], next: MoexCandle[], start: number): number {
  for (let i = start; i < previous.length; i++) {
    const a = previous[i];
    const b = next[i];
    if (!b || a.time !== b.time || a.open !== b.open || a.high !== b.high || a.low !== b.low
      || a.close !== b.close || a.volume !== b.volume) return i;
  }
  return previous.length;
}
