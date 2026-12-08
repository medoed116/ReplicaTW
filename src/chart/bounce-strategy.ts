import type { LevelEngine } from './level-engine';
import type { MoexCandle } from '../data/moex';

type Snapshot = ReturnType<LevelEngine['snapshot']>;
export interface BounceSetup {
  strategy: 'BOUNCE';
  direction: 'LONG' | 'SHORT';
  levelPrice: number;
  bars: { bsuIndex: number; bpu1Index: number; bpu2Index: number };
  entryPrice: number;
  stopLoss: number;
  takeProfit: number | null;
  luftSize: number;
  riskRewardRatio: number | null;
  atrUsedPercent: number | null;
  valid: boolean;
  rejectionReason: 'CHOP' | 'APPROACH' | 'ATR' | 'NO_TARGET' | 'INSUFFICIENT_RR' | null;
}

export function BounceStrategy(bars: readonly MoexCandle[], i: number, day: Snapshot, minStop: number): BounceSetup[] {
  const atr = day.atrD1;
  if (!atr || i < 3 || !bars[i] || minStop > .15 * atr) return [];
  const levels = day.levels.filter(l => !l.isBroken);
  const results: BounceSetup[] = [];
  for (const level of levels) {
    const p = level.price;
    const long = level.side === 'support';
    const sign = long ? 1 : -1;
    const gap = (b: MoexCandle) => long ? b.low - p : p - b.high;
    const stop = Math.max(.10 * atr, minStop);
    const luft = .20 * stop;
    if (gap(bars[i]) < 0 || gap(bars[i]) > luft || sign * (bars[i].close - p) <= 0) continue;
    for (let j = i - 1; j >= Math.max(1, i - 2); j--) {
      if (gap(bars[j]) < 0 || gap(bars[j]) > .02 * atr || sign * (bars[j].close - p) <= 0) continue;
      if (j === i - 2 && gap(bars[i - 1]) < 0) continue;
      let k = j - 1;
      while (k >= 0 && bars[k].time >= level.confirmedAt && gap(bars[k]) > minStop) k--;
      if (k < 0 || bars[k].time < level.confirmedAt || gap(bars[k]) < 0) continue;
      const approach = bars.slice(Math.max(k, j - 3), j + 1);
      const rough = approach.some(b => b.high - b.low > .5 * atr || sign * (b.close - p) <= 0)
        || gap(bars[j]) > gap(bars[j - 1]);
      const crosses = bars.slice(Math.max(0, i - 11), i + 1).filter(b => (b.open-p)*(b.close-p) < 0);
      const chop = crosses.some((b,n) => n > 0 && (b.close-p)*(crosses[n-1].close-p) < 0);
      const entry = p + sign * luft;
      const stopLoss = p - sign * stop;
      const distances = levels.filter(l => l.side !== level.side).map(l => sign * (l.price-entry)).filter(d => d > 0);
      const nearest = Math.min(...distances);
      const remaining = day.remainingAtrPoints;
      const distance = distances.length && remaining !== null
        ? (nearest <= remaining ? nearest : Math.min(remaining, .85 * atr)) : null;
      const rr = distance === null ? null : distance / Math.abs(entry-stopLoss);
      const reason = chop ? 'CHOP' : rough ? 'APPROACH' : day.atrExhausted || remaining === null ? 'ATR'
        : rr === null ? 'NO_TARGET' : rr < 3 ? 'INSUFFICIENT_RR' : null;
      results.push({ strategy:'BOUNCE', direction:long?'LONG':'SHORT', levelPrice:p, bars:{bsuIndex:k,bpu1Index:j,bpu2Index:i},
        entryPrice:entry, stopLoss, takeProfit:distance === null ? null : entry + sign*distance,
        luftSize:luft, riskRewardRatio:rr, atrUsedPercent:day.passedAtrPercent, valid:reason === null, rejectionReason:reason });
      break;
    }
  }
  return results.sort((a,b) => Number(b.valid)-Number(a.valid) || Math.abs(a.levelPrice-bars[i].close)-Math.abs(b.levelPrice-bars[i].close));
}
