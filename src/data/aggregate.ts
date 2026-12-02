import type { MoexCandle } from './moex';
import { getMoscowDate, moscowTimeToUnixSeconds } from './moscow-time';
import type { Timeframe } from './instruments';

const secondsPerDay = 86400;
type AggregationFrame = Exclude<Timeframe, '1m'>;
const intradaySeconds: Partial<Record<AggregationFrame, number>> = {
  '5m': 300, '10m': 600, '15m': 900, '30m': 1800, '1h': 3600, '3h': 10800, '4h': 14400,
};

function bucket(time: number, frame: AggregationFrame, moexSessions: 'shares' | 'futures' | undefined): number {
  const duration = intradaySeconds[frame];
  if (duration) {
    // Внутридневные интервалы начинаются от полуночи в действующей зоне МСК +03:00.
    const offset = 3 * 3600;
    const local = time + offset;
    if (moexSessions && (frame === '5m' || frame === '15m' || frame === '30m')) {
      const day = Math.floor(local / secondsPerDay) * secondsPerDay;
      const minute = (local - day) / 60;
      const starts = moexSessions === 'futures'
        ? [0, 410, 590, 840, 845, 1125, 1145]
        : [0, 410, 590, 600, 1120, 1130];
      const start = starts.filter(value => value <= minute).at(-1) ?? 0;
      return day + start * 60 + Math.floor((local - day - start * 60) / duration) * duration - offset;
    }
    return Math.floor(local / duration) * duration - offset;
  }

  const day = getMoscowDate(new Date(time * 1000));
  const date = new Date(day + 'T00:00:00Z');
  if (frame === 'M') date.setUTCDate(1);
  if (frame === 'W') date.setTime(date.getTime() - ((date.getUTCDay() + 6) % 7) * secondsPerDay * 1000);
  return moscowTimeToUnixSeconds(date.toISOString().slice(0, 10) + ' 00:00:00');
}

export function aggregateCandles(candles: readonly MoexCandle[], frame: AggregationFrame, moexSessions?: 'shares' | 'futures'): MoexCandle[] {
  const result: MoexCandle[] = [];

  for (const candle of candles) {
    const time = bucket(candle.time, frame, moexSessions);
    const previous = result.at(-1);
    if (previous?.time !== time) {
      result.push({ ...candle, time });
      continue;
    }
    previous.high = Math.max(previous.high, candle.high);
    previous.low = Math.min(previous.low, candle.low);
    previous.close = candle.close;
    previous.volume += candle.volume;
  }
  return result;
}
