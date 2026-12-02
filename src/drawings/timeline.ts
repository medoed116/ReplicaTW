import type { Timeframe } from '../data/instruments';

const day = 86400;
const seconds: Record<Timeframe, number> = {
  '1m': 60, '5m': 300, '30m': 1800, '10m': 600, '15m': 900, '1h': 3600, '3h': 10800, '4h': 14400, D: day, W: 7 * day, M: 30 * day,
};

type Bars = readonly { time: number }[];

function step(frame: Timeframe, anchor: number): number {
  if (frame !== 'M') return seconds[frame];
  const moscow = new Date((anchor + 10800) * 1000);
  return new Date(Date.UTC(moscow.getUTCFullYear(), moscow.getUTCMonth() + 1, 0)).getUTCDate() * day;
}

export function timeToLogical(bars: Bars, frame: Timeframe, time: number): number {
  const last = bars.length - 1;
  if (time <= bars[0].time) return (time - bars[0].time) / step(frame, bars[0].time);
  if (time >= bars[last].time) return last + (time - bars[last].time) / step(frame, bars[last].time);

  let left = 0;
  let right = last;
  while (right - left > 1) {
    const middle = Math.floor((left + right) / 2);
    if (bars[middle].time <= time) left = middle;
    else right = middle;
  }
  return left + (time - bars[left].time) / (bars[right].time - bars[left].time);
}

export function logicalToTime(bars: Bars, frame: Timeframe, position: number): number {
  const last = bars.length - 1;
  if (position <= 0) return Math.round(bars[0].time + position * step(frame, bars[0].time));
  if (position >= last) return Math.round(bars[last].time + (position - last) * step(frame, bars[last].time));
  const left = Math.floor(position);
  return Math.round(bars[left].time + (position - left) * (bars[left + 1].time - bars[left].time));
}
