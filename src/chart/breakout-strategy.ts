import type { BounceSetup } from './bounce-strategy';
import type { LevelEngine } from './level-engine';
import type { MoexCandle } from '../data/moex';

export interface BreakoutSetup extends Omit<BounceSetup, 'strategy'> {
  strategy: 'BREAKOUT';
  mode: 'IMPULSE' | 'RETEST';
  baseStart: number;
  breakoutIndex: number;
}

export function BreakoutStrategy(bars: readonly MoexCandle[], i: number,
  snapshot: (index: number) => ReturnType<LevelEngine['snapshot']>, tick: number): BreakoutSetup[] {
  const results: BreakoutSetup[] = [];
  for (let trigger = Math.max(4, i - 3); trigger <= i; trigger++) {
    const day = snapshot(trigger);
    const atr = day.atrD1;
    if (!atr || day.passedAtrPercent === null || day.passedAtrPercent > 50 || tick > .15 * atr) continue;
    for (const level of day.levels.filter(l => !l.isBroken && l.confirmedAt <= bars[trigger - 3].time)) {
      const long = level.side === 'resistance';
      const sign = long ? 1 : -1;
      const p = level.price;
      const base = bars.slice(trigger - 3, trigger);
      const high = Math.max(...base.map(b => b.high));
      const low = Math.min(...base.map(b => b.low));
      if (high - low > .25 * atr || base.some(b => sign * (b.close - p) > 0)) continue;
      if (long ? p - high > .02 * atr || high > p + tick : low - p > .02 * atr || low < p - tick) continue;
      const edges = base.map(b => long ? b.low : b.high);
      if (edges.some((v, n) => n > 0 && sign * (v - edges[n - 1]) <= 0)) continue;
      const bar = bars[trigger];
      const range = bar.high - bar.low;
      const wick = long ? bar.high - bar.close : bar.close - bar.low;
      if (range <= 0 || sign * (bar.close - p) <= 0
        || sign * (bar.close - p) < .5 * Math.abs(bar.close - bar.open)
        || bar.open < low || bar.open > high || sign * (bar.close - p) < tick
        || sign * (bar.close - bar.open) < .6 * range || wick > .2 * range) continue;
      const current = snapshot(i);
      const stop = Math.max(.1 * atr, tick);
      const mode = i === trigger ? 'IMPULSE' : 'RETEST';
      const luft = stop * (mode === 'IMPULSE' ? .05 : .2);
      if (mode === 'RETEST') {
        const after = bars.slice(trigger + 1, i + 1);
        if (after.some(b => sign * ((long ? b.low : b.high) - p) < 0)) continue;
        const gap = sign * ((long ? bars[i].low : bars[i].high) - p);
        if (gap > luft || sign * (bars[i].close - p) <= 0) continue;
        if (after.slice(0,-1).some(b => sign * ((long ? b.low : b.high)-p) <= luft)) continue;
      }
      const entry = p + sign * luft;
      const targets = current.levels.filter(l => !l.isBroken && l.side === level.side)
        .map(l => sign * (l.price-entry)).filter(d => d > tick);
      const distance = targets.length && current.remainingAtrPoints !== null
        ? Math.min(Math.min(...targets), current.remainingAtrPoints) : null;
      const rr = distance === null ? null : distance / (stop + luft);
      const reason = current.atrExhausted ? 'ATR' : rr === null ? 'NO_TARGET' : rr < 3 ? 'INSUFFICIENT_RR' : null;
      results.push({ strategy:'BREAKOUT', mode, baseStart:trigger-3, breakoutIndex:trigger,
        direction:long?'LONG':'SHORT', levelPrice:p, bars:{bsuIndex:trigger-3,bpu1Index:trigger,bpu2Index:i},
        entryPrice:entry, stopLoss:p-sign*stop, takeProfit:distance === null ? null : entry+sign*distance,
        luftSize:luft, riskRewardRatio:rr, atrUsedPercent:current.passedAtrPercent, valid:reason === null, rejectionReason:reason });
    }
  }
  return results;
}
