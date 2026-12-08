import type { MoexCandle } from '../data/moex';

export interface Level {
  id: string;
  price: number;
  type: 'support' | 'resistance' | 'mirror';
  strengthScore: number;
  originDate: number;
  confirmedAt: number;
  touchesCount: number;
  isBroken: boolean;
}

function average(values: number[], period: number) {
  const sample = values.slice(-period);
  return sample.reduce((sum, value) => sum + value, 0) / sample.length;
}

export class LevelEngine {
  constructor(private readonly daily: readonly MoexCandle[], private readonly tick: number) {}

  private cached?: ReturnType<LevelEngine['dailyState']>;
  private dailyState(dayStart: number) {
    const ranges5: number[] = [], ranges14: number[] = [];
    const zones: { level: Level; side: 'support' | 'resistance'; reversal: boolean }[] = [];
    const bars = this.daily.filter(bar => bar.time < dayStart);
    for (const [i, bar] of bars.entries()) {
      const range = bar.high - bar.low;
      const baseline = average(ranges14, 14);
      const tolerance = Math.max(this.tick, (baseline || range) * 0.02);
      const confirmedAt = bars[i + 1]?.time ?? dayStart;
      const paranormal = i >= 14 && range > 2 * baseline;
      for (const zone of zones) {
        const l = zone.level;
        const broken = zone.side === 'support' ? bar.close < l.price - tolerance : bar.close > l.price + tolerance;
        if (l.isBroken && !broken) continue;
        if (l.isBroken && broken) {
          const retest = zone.side === 'support' ? bar.high : bar.low;
          if (l.strengthScore && Math.abs(retest - l.price) <= tolerance) {
            zone.side = zone.side === 'support' ? 'resistance' : 'support';
            l.type = 'mirror';
            l.confirmedAt = confirmedAt;
            l.isBroken = false;
            l.strengthScore++;
          }
        } else if (broken) l.isBroken = true;
      }
      for (const side of ['support','resistance'] as const) {
        const price = side === 'support' ? bar.low : bar.high;
        let zone = zones.find(z => z.side === side && !z.level.isBroken && Math.abs(z.level.price - price) <= tolerance);
        if (!zone) {
          zone = { side, reversal: false, level: { id: side + '-' + bar.time, price, type: side, originDate: bar.time,
            confirmedAt, strengthScore: 0, touchesCount: 0, isBroken: false } };
          zones.push(zone);
        }
        const l = zone.level;
        l.touchesCount++;
        if (!l.strengthScore && (paranormal || l.touchesCount >= 3)) {
          l.confirmedAt = confirmedAt;
          l.strengthScore = paranormal ? 2 : 1;
        }
        const prev = bars[i - 1], left = bars[i - 2];
        if (!prev || !left || i < 14) continue;
        const pivot = side === 'support' ? prev.low : prev.high;
        const swing = side === 'support' ? pivot < left.low && pivot < bar.low : pivot > left.high && pivot > bar.high;
        if (swing) {
          const candidate = zones.find(z => z.side === side && !z.level.isBroken && Math.abs(z.level.price - pivot) <= tolerance);
          if (candidate) candidate.reversal = true;
        }
      }
      for (const z of zones) {
        if (!z.reversal || z.level.isBroken) continue;
        const move = z.side === 'support' ? bar.high - z.level.price : z.level.price - bar.low;
        if (move >= 1.5 * baseline) {
          if (!z.level.strengthScore) z.level.confirmedAt = confirmedAt;
          z.level.strengthScore += 2;
          z.reversal = false;
        }
      }
      for (const [period, values] of [[5, ranges5], [14, ranges14]] as const) {
        const reference = average(values, period);
        const abnormal = reference > 0 && (range > 2 * reference || range < .3 * reference);
        values.push(abnormal ? values[values.length - 1] : range);
      }
    }
    const atr5 = ranges5.length >= 5 ? average(ranges5, 5) : null;
    const atrD1 = ranges14.length >= 14 ? average(ranges14, 14) : null;
    const open = this.daily.find(bar => bar.time === dayStart)?.open;
    return { dayStart, open, atr5, atrD1, levels: zones.filter(z => z.level.strengthScore > 0).map(z => ({ ...z.level, side: z.side })) };
  }

  snapshot(dayStart: number, currentPrice: number) {
    if (this.cached?.dayStart !== dayStart) this.cached = this.dailyState(dayStart);
    const { levels, open, atr5, atrD1 } = this.cached;
    const distance = open === undefined ? null : Math.abs(currentPrice - open);
    const passedAtrPercent = atrD1 && distance !== null ? 100 * distance / atrD1 : null;
    return { levels, atr5, atrD1, passedAtrPercent,
      remainingAtrPoints: distance !== null && atrD1 !== null ? Math.max(0, atrD1 - distance) : null,
      atrExhausted: passedAtrPercent !== null && passedAtrPercent >= 80 };
  }
}
