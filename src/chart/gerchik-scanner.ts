import { BounceStrategy } from './bounce-strategy';
import type { BounceSetup } from './bounce-strategy';
import { BreakoutStrategy } from './breakout-strategy';
import type { BreakoutSetup } from './breakout-strategy';
import type { LevelEngine } from './level-engine';
import type { MoexCandle } from '../data/moex';
import { candleStart } from '../data/aggregate';

export type GerchikSetup = BounceSetup | BreakoutSetup;
export interface Trade {
  setup: GerchikSetup;
  outcome: 'TP' | 'SL' | 'OPEN' | 'PENDING';
  resultR: number;
}

export function GerchikLevelScanner(bars: readonly MoexCandle[], engine: LevelEngine, tick: number): Trade[] {
  const trades: Trade[] = [];
  const seen = new Set<string>();
  const snapshots = new Map<number, ReturnType<LevelEngine['snapshot']>>();
  const snapshot = (i: number) => {
    let value = snapshots.get(i);
    if (!value) { value = engine.snapshot(candleStart(bars[i].time,'D'), bars[i].close); snapshots.set(i,value); }
    return value;
  };
  for (let i = 0; i < bars.length - 1; i++) snapshot(i);
  for (let i = 4; i < bars.length - 1; i++) {
    const setups: GerchikSetup[] = [...BounceStrategy(bars,i,snapshot(i),tick), ...BreakoutStrategy(bars,i,snapshot,tick)];
    for (const setup of setups) {
      const anchor = setup.strategy === 'BOUNCE' ? setup.bars.bpu1Index : setup.breakoutIndex;
      const key = [setup.strategy,setup.levelPrice,setup.direction,anchor,setup.strategy === 'BREAKOUT' ? setup.mode : ''].join('/');
      if (seen.has(key)) continue;
      seen.add(key);
      let active = false;
      let outcome: Trade['outcome'] = 'PENDING';
      if (setup.valid && setup.takeProfit !== null) {
        for (let j = i+1; j < bars.length-1; j++) {
          if (!active && j > i + 3) break;
          const b = bars[j];
          // Вход считается исполненным только при торговле через заданную цену после подтверждения.
          active ||= b.low <= setup.entryPrice && b.high >= setup.entryPrice;
          if (!active) continue;
          outcome = 'OPEN';
          const long = setup.direction === 'LONG';
          if (long ? b.low <= setup.stopLoss : b.high >= setup.stopLoss) { outcome='SL'; break; }
          if (long ? b.high >= setup.takeProfit : b.low <= setup.takeProfit) { outcome='TP'; break; }
        }
      }
      trades.push({setup,outcome,resultR:outcome === 'TP' ? setup.riskRewardRatio! : outcome === 'SL' ? -1 : 0});
    }
  }
  return trades;
}

export function summarize(trades: Trade[], strategy: GerchikSetup['strategy']) {
  const completed = trades.filter(t => t.setup.strategy === strategy && ['TP','SL'].includes(t.outcome));
  return { count:completed.length, winRate:completed.length ? 100*completed.filter(t=>t.outcome==='TP').length/completed.length : 0,
    meanRR:completed.length ? completed.reduce((s,t)=>s+t.setup.riskRewardRatio!,0)/completed.length : 0,
    resultR:completed.reduce((s,t)=>s+t.resultR,0) };
}
