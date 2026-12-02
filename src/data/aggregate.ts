import type { MoexCandle } from './moex';
import { getMoscowDate, moscowTimeToUnixSeconds } from './moscow-time';
import type { Timeframe } from './instruments';

const secondsPerDay = 86400;

function bucket(time: number, frame: '10m' | '1h' | '4h' | 'D' | 'W' | 'M'): number {
  if (frame === '10m') return Math.floor(time / 600) * 600;
  if (frame === '1h') return Math.floor(time / 3600) * 3600;

  // Четырёхчасовая история охватывает только период с действующим смещением МСК +03:00.
  if (frame === '4h') {
    const offset = 3 * 3600;
    const duration = 4 * 3600;
    return Math.floor((time + offset) / duration) * duration - offset;
  }

  const day = getMoscowDate(new Date(time * 1000));
  const date = new Date(day + 'T00:00:00Z');
  if (frame === 'M') date.setUTCDate(1);
  if (frame === 'W') date.setTime(date.getTime() - ((date.getUTCDay() + 6) % 7) * secondsPerDay * 1000);
  return moscowTimeToUnixSeconds(date.toISOString().slice(0, 10) + ' 00:00:00');
}

export function aggregateCandles(candles: readonly MoexCandle[], frame: Extract<Timeframe, '10m' | '1h' | '4h' | 'D' | 'W' | 'M'>): MoexCandle[] {
  const result: MoexCandle[] = [];

  for (const candle of candles) {
    const time = bucket(candle.time, frame);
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
