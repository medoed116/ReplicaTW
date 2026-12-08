import { expect, test } from 'bun:test';
import { BreakoutStrategy } from '../src/chart/breakout-strategy';
import type { LevelEngine } from '../src/chart/level-engine';

const bars = [
  [98,99,97,98], [99,100,98,99.5], [99.5,100,98.5,99.6],
  [99.6,100,99,99.7], [99.7,101.1,99.6,101], [101,101.3,100.1,101.2],
].map(([open,high,low,close],i)=>({open,high,low,close,time:100+i*3600,volume:1}));
const state: ReturnType<LevelEngine['snapshot']> = {
  atrD1:10, atr5:10, passedAtrPercent:20, remainingAtrPoints:8, atrExhausted:false,
  levels:[100,105].map((price,i)=>({id:String(i),price,type:'resistance',side:'resistance',
    strengthScore:3,originDate:0,confirmedAt:0,touchesCount:3,isBroken:false})),
};
test('Поджатие: импульс и первый зеркальный ретест',()=>{
  const impulse=BreakoutStrategy(bars,4,()=>state,.01)[0];
  expect(impulse.valid).toBe(true);
  expect(impulse.mode).toBe('IMPULSE');
  expect(impulse.riskRewardRatio).toBeGreaterThanOrEqual(3);
  const retest=BreakoutStrategy(bars,5,()=>state,.01)[0];
  expect(retest.mode).toBe('RETEST');
  expect(retest.valid).toBe(true);
});
test('Недостаток энергии и возврат за уровень отменяют пробой',()=>{
  expect(BreakoutStrategy(bars,4,()=>({...state,passedAtrPercent:51}),.01)).toHaveLength(0);
  const failed=bars.map(b=>({...b})); failed[5].low=99.9;
  expect(BreakoutStrategy(failed,5,()=>state,.01)).toHaveLength(0);
});
test('Результат на закрытом баре не зависит от будущих свечей; Short симметричен',()=>{
  expect(BreakoutStrategy(bars.slice(0,5),4,()=>state,.01))
    .toEqual(BreakoutStrategy(bars,4,()=>state,.01));
  const mirrored=bars.map(b=>({...b,open:200-b.open,close:200-b.close,high:200-b.low,low:200-b.high}));
  const short: typeof state={...state,levels:state.levels.map(l=>({...l,price:200-l.price,type:'support',side:'support'}))};
  expect(BreakoutStrategy(mirrored,4,()=>short,.01)[0].direction).toBe('SHORT');
  expect(BreakoutStrategy(mirrored,4,()=>short,.01)[0].valid).toBe(true);
});

import { GerchikLevelScanner, summarize } from '../src/chart/gerchik-scanner';
import { LevelEngine as Engine } from '../src/chart/level-engine';

test('Бэктест: вход после подтверждения, SL при неоднозначной свече, исключение живого бара',()=>{
  class FixtureEngine extends Engine { override snapshot() { return state; } }
  const engine=new FixtureEngine([], .01);
  const history=bars.slice(0,5).concat([
    {time:18100,open:101,high:106,low:98,close:102,volume:1},
    {time:21700,open:102,high:103,low:101,close:102,volume:1},
  ]);
  const trades=GerchikLevelScanner(history,engine,.01).filter(t=>t.setup.strategy==='BREAKOUT');
  expect(trades[0].outcome).toBe('SL');
  expect(summarize(trades,'BREAKOUT').resultR).toBe(-1);
  expect(GerchikLevelScanner(history.slice(0,-1),engine,.01)
    .find(t=>t.setup.strategy==='BREAKOUT')?.outcome).toBe('PENDING');
});
