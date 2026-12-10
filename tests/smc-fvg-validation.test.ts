import {expect,test} from 'bun:test';
import {fairValueGaps,type FvgStats} from '../src/trading-intelligence/smc';
import {bullLife,lifecycle,mirror,ohlc,stress} from './fixtures/smc-validation/fvg';
import {referenceFvg} from './helpers/fvg-reference';

for(const reflected of [false,true]){
 test(`Полный жизненный цикл и ID FVG, mirror=${reflected}`,()=>{
  const input=reflected?mirror(bullLife):bullLife;
  const zone=fairValueGaps(input)[0];
  const direction=reflected?'bearish':'bullish';
  expect([zone.low,zone.high,zone.midpoint,zone.createdAt,zone.confirmedAt,zone.availableAt]).toEqual(reflected?[-12,-10,-11,120,180,180]:[10,12,11,120,180,180]);
  expect(zone.id).toBe(`SYNTH/1m/fixture-1/{"minTicks":1,"tickSize":0.1,"displacement":null}/fvg/${direction}/120`);
  expect(zone.transitions).toEqual(lifecycle.map(([index,state,depth,overlap,gap])=>({index,confirmedAt:(index+1)*60,availableAt:(index+1)*60,state,depth,overlap,gap})));
  expect(fairValueGaps(input)).toEqual(referenceFvg(input));
  const complete=fairValueGaps(input);
  for(let n=0;n<=input.bars.length;n++){
   const prefix={...input,bars:input.bars.slice(0,n),asOf:n*60};
   const expected=complete.filter(z=>z.confirmedAt<=n*60).map(z=>({...z,transitions:z.transitions.filter(t=>t.index<n)}));
   expect(fairValueGaps(prefix)).toEqual(expected);
   expect(fairValueGaps(prefix)).toEqual(referenceFvg(prefix));
  }
 });
 test(`Инвалидация при заполнении и gap без пересечения, mirror=${reflected}`,()=>{
  for(const [last,gap,overlap] of [[[9,11,9,9],false,true],[[8,9,7,8],true,false]] as const){
   let input=ohlc([[9,10,8,9],[10,13,9,12],[12,14,12,13],last]);
   if(reflected)input=mirror(input);
   const zone=fairValueGaps(input)[0];
   expect(zone.transitions.at(-1)).toEqual({index:3,confirmedAt:240,availableAt:240,state:'invalidated',depth:1,gap,overlap});
   expect(fairValueGaps(input)).toEqual(referenceFvg(input));
  }
 });
}
test('Минимальная ширина ровно один тик и displacement средней свечи',()=>{
 const small=ohlc([[9.9,10,9.8,9.9],[10,10.3,9.9,10.2],[10.1,10.4,10.1,10.2]]);
 expect(fairValueGaps(small).length).toBe(1);
 expect(fairValueGaps(small,1.01)).toEqual([]);
 const input=ohlc([[10,11,9,10],[10,11,9,10],[10,11,9,10],[10,14,10,14],[13,15,12,14]]);
 const filter={period:3,bodyRatio:.7,atrMultiple:1.5};
 expect(fairValueGaps(input,1,filter).map(z=>[z.low,z.high,z.createdAt])).toEqual([[11,12,240]]);
 expect(fairValueGaps(input,1,{...filter,atrMultiple:3})).toEqual([]);
 expect(fairValueGaps(input,1,filter)).toEqual(referenceFvg(input,1,filter));
 expect(fairValueGaps(input)[0].id).not.toBe(fairValueGaps(input,1,filter)[0].id);
 expect(fairValueGaps(small,0)[0].id).not.toBe(fairValueGaps(small,1)[0].id);
});
test('Открытая свеча не создаёт и не заполняет зону; delayed история идемпотентна',()=>{
 const input=structuredClone(bullLife);
 input.bars[2].closed=false;
 expect(fairValueGaps(input)).toEqual([]);
 const active=structuredClone(bullLife);
 active.bars[3].closed=false;
 expect(fairValueGaps(active)[0].transitions.map(t=>t.state)).toEqual(['active']);
 active.bars[3]={...active.bars[3],low:0,close:0,high:100};
 expect(fairValueGaps(active)[0].transitions.map(t=>t.state)).toEqual(['active']);
 const packet={...bullLife,asOf:1000,bars:bullLife.bars.map(b=>({...b,availableAt:1000}))};
 expect(fairValueGaps(packet)[0].transitions.every(t=>t.availableAt===1000)).toBe(true);
 expect(fairValueGaps(packet)).toEqual(referenceFvg(packet));
 expect(fairValueGaps(packet)).toEqual(fairValueGaps(packet));
 const revision={...bullLife,version:'corrected'};
 expect(fairValueGaps(revision)[0].id).not.toBe(fairValueGaps(bullLife)[0].id);
});
test('Перекрывающиеся зоны, случайные синтетические ряды: полная дифференциальная история',()=>{
 let seed=17;
 for(let run=0;run<25;run++){
  let close=100;
  const rows=Array.from({length:160},()=>{
   seed=(Math.imul(seed,1664525)+1013904223)>>>0;
   const open=close+(seed%31-15)/10;
   seed=(Math.imul(seed,1664525)+1013904223)>>>0;
   close=open+(seed%31-15)/10;
   return [open,Math.max(open,close)+.5,Math.min(open,close)-.5,close];
  });
  const input=ohlc(rows);
  expect(fairValueGaps(input)).toEqual(referenceFvg(input));
  expect(fairValueGaps(mirror(input))).toEqual(referenceFvg(mirror(input)));
  const filter={period:3,bodyRatio:.4,atrMultiple:.7};
  expect(fairValueGaps(input,1,filter)).toEqual(referenceFvg(input,1,filter));
 }
 for(const mode of ['staircase','flush','overlap'] as const){
  const input=stress(600,mode),stats:FvgStats={created:0,maxActive:0,visited:0};
  expect(fairValueGaps(input,1,undefined,stats)).toEqual(referenceFvg(input));
  if(mode==='staircase'){expect(stats.created).toBe(598);expect(stats.maxActive).toBe(598);expect(stats.visited).toBe(0);}
 }
});

test('Одна свеча затрагивает три перекрывающиеся зоны, история каждой независима',()=>{
 const input=stress(6);
 const last={time:360,closeTime:420,availableAt:420,closed:true,open:108,high:109,low:106,close:108,volume:1};
 const snapshot={...input,asOf:420,bars:[...input.bars,last]};
 const zones=fairValueGaps(snapshot);
 expect(zones.map(z=>[z.low,z.high,z.transitions.at(-1)!.state,z.transitions.at(-1)!.depth])).toEqual([
  [101,104,'active',0],[103,106,'touched',0],[105,108,'partial',2/3],[107,110,'filled',1]]);
 expect(zones).toEqual(referenceFvg(snapshot));
 const final={...snapshot,asOf:480,bars:[...snapshot.bars,{...last,time:420,closeTime:480,availableAt:480,open:0,high:1,low:0,close:0}]};
 expect(fairValueGaps(final)[3].transitions).toEqual(zones[3].transitions);
});
test('История каждого префикса непериодического ряда сверяется с эталоном целиком',()=>{
 const rows=Array.from({length:65},(_,i)=>{
  const open=100+Math.sin(i*1.37)*4,close=open+Math.cos(i*.73)*3;
  return [open,Math.max(open,close)+.1,Math.min(open,close)-.1,close];
 });
 const whole=ohlc(rows),full=fairValueGaps(whole);
 for(let n=0;n<=rows.length;n++){
  const prefix={...whole,bars:whole.bars.slice(0,n),asOf:n*60};
  const expected=full.filter(z=>z.confirmedAt<=n*60).map(z=>({...z,transitions:z.transitions.filter(t=>t.index<n)}));
  expect(fairValueGaps(prefix)).toEqual(expected);
  expect(fairValueGaps(prefix)).toEqual(referenceFvg(prefix));
 }
});

test('Floating-point касание и повторные изменения меньше epsilon не переписывают историю',()=>{
 const input=ohlc([[9,10,8,9],[10,13,9,12],[12,14,12,13],[12.1,13,12+1e-11,12.1],[12.1,13,12+1e-11,12.1]]);
 expect(fairValueGaps(input)[0].transitions.map(t=>[t.index,t.state,t.depth])).toEqual([[2,'active',0],[3,'touched',0]]);
 expect(fairValueGaps(input)).toEqual(referenceFvg(input));
});

test('Малые изменения фронта на частично заполненной зоне совпадают с эталоном',()=>{
 const input=ohlc([[9,10,8,9],[10,13,9,12],[12,14,12,13],[11,12,11,11],
  [11,12,11-1e-11,11],[11,12,11-1e-10,11],[11,12,11-3e-10,11],[11,12,11-3e-10,11],[10.5,11,10+1e-11,10.5]]);
 expect(fairValueGaps(input)).toEqual(referenceFvg(input));
 expect(fairValueGaps(input)[0].transitions.at(-1)!.state).toBe('filled');
});
