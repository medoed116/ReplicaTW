import type { MoexCandle, MoexInterval } from '../src/data/moex';

export interface SkippedCandle {
  ticker: string;
  interval: string;
  time: string | number | null;
  reason: string;
}

export function candleReason(candle: MoexCandle, interval: MoexInterval): string | undefined {
  if (!Number.isSafeInteger(candle.time)) return 'Некорректное время';
  const values = [candle.open, candle.high, candle.low, candle.close];
  if (values.some(value => !Number.isFinite(value) || value <= 0)) return 'Некорректная или нулевая цена';
  if (!Number.isFinite(candle.volume) || candle.volume < 0) return 'Некорректный объём';
  if (candle.high < Math.max(candle.open, candle.close, candle.low)
    || candle.low > Math.min(candle.open, candle.close, candle.high)) return 'Нарушены границы OHLC';
  if (interval === '1m' || interval === '10m' || interval === '1h') {
    const seconds = interval === '1m' ? 60 : interval === '10m' ? 600 : 3600;
    const local = ((candle.time + 10800) % 86400 + 86400) % 86400;
    if (local % seconds !== 0) return 'Время не соответствует сетке интервала';
    // Часовая свеча может начинаться до открытия и пересекать окно торгов.
    if (local + seconds <= 6 * 3600 + 50 * 60 || local >= 23 * 3600 + 50 * 60) {
      return 'Время вне доступного окна торгов МСК';
    }
  }
}

export function filterCandles(candles: MoexCandle[], ticker: string, interval: MoexInterval, report: SkippedCandle[]): MoexCandle[] {
  return candles.filter(candle => {
    const reason = candleReason(candle, interval);
    if (!reason) return true;
    report.push({ ticker, interval, time: Number.isFinite(candle.time) ? candle.time : null, reason });
    return false;
  });
}
