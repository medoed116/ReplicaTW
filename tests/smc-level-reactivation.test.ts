import { expect, test } from 'bun:test';
import { structure, type PivotOptions, type SmcInput } from '../src/trading-intelligence/smc';
import { candles, pivotOptions, prices } from './fixtures/smc-validation/structure';
import { mirror } from './fixtures/smc-validation/fvg';

function reactivationInput(expanded = false): SmcInput {
  const prefix = expanded ? [10,11,12,10,8,11,14,12,10,11.5,13,13.55,14.1] : prices.slice(0,7);
  const input = candles([...prefix,9.9,14.2]);
  const index = prefix.length;
  input.bars[index] = {...input.bars[index],open:14.1,high:15,low:9.9,close:9.9};
  input.bars[index+1] = {...input.bars[index+1],open:14.2,high:15,low:14.2,close:14.2};
  return input;
}
const cases = [
  {name:'1/1 — точная фикстура аудита',left:1,right:1,expanded:false,events:[
    ['HH',4,14,'neutral'],['HL',5,10,'neutral'],['BOS',6,14,'bullish'],
    ['CHoCH',7,10,'bearish'],['EL',8,9.9,'neutral'],['CHoCH',8,14,'bullish']]},
  {name:'2/1 — расширенная геометрия',left:2,right:1,expanded:true,events:[
    ['HH',7,14,'neutral'],['HL',9,10,'neutral'],['BOS',12,14,'bullish'],
    ['CHoCH',13,10,'bearish'],['EL',14,9.9,'neutral'],['CHoCH',14,14,'bullish']]},
  {name:'1/2 — расширенная геометрия',left:1,right:2,expanded:true,events:[
    ['HH',8,14,'neutral'],['HL',10,10,'neutral'],['BOS',12,14,'bullish'],
    ['CHoCH',13,10,'bearish'],['CHoCH',14,14,'bullish']]},
] as const;
for (const scenario of cases) for (const reflected of [false,true]) for (const packet of [false,true]) {
  test(`${scenario.name}, mirror=${reflected}, packet=${packet}: обратный CHoCH и все префиксы`,()=>{
    let input=reactivationInput(scenario.expanded);
    if(reflected) input=mirror(input);
    if(packet) input={...input,asOf:10000,bars:input.bars.map(b=>({...b,availableAt:10000}))};
    const options:PivotOptions={...pivotOptions,left:scenario.left,right:scenario.right};
    const output=structure(input,options,{changeLevel:'protected'});
    const expected=scenario.events.map(([kind,index,price,direction])=>[
      reflected?({HH:'LL',HL:'LH',EL:'EH',BOS:'BOS',CHoCH:'CHoCH'}[kind]):kind,
      index,reflected?-price:price,
      direction==='neutral'?'neutral':reflected?(direction==='bullish'?'bearish':'bullish'):direction]);
    const summarize=(result:typeof output)=>result.events.map(e=>[e.kind,e.index,e.price,e.direction]);
    expect(summarize(output)).toEqual(expected);
    expect(output.trend).toBe(reflected?'bearish':'bullish');
    expect(output.events.filter(e=>e.kind==='BOS'||e.kind==='CHoCH').map(e=>e.index)).toEqual(scenario.expanded?[12,13,14]:[6,7,8]);
    const reversalIndex=input.bars.length-2;
    const bearishState=output.states[reversalIndex];
    expect((reflected?bearishState.protectedLow:bearishState.protectedHigh)?.price).toBe(reflected?-14:14);
    for(let n=0;n<=input.bars.length;n++){
      const prefix={...input,bars:input.bars.slice(0,n)};
      const result=structure(prefix,options,{changeLevel:'protected'});
      expect(summarize(result)).toEqual(expected.filter(row=>Number(row[1])<n));
      expect(result.events).toEqual(output.events.filter(e=>e.index<n));
      expect(result.states).toEqual(output.states.slice(0,n));
      expect(result.protectedHigh).toEqual(output.states[n-1]?.protectedHigh);
      expect(result.protectedLow).toEqual(output.states[n-1]?.protectedLow);
    }
  });
}

test('Исходные девять свечей с асимметричными окнами сохраняют unknown при нехватке исходных pivot',()=>{
  const input=reactivationInput();
  for(const [left,right,index,price] of [[2,1,8,9.9],[1,2,6,10]]){
    const result=structure(input,{...pivotOptions,left,right},{changeLevel:'protected'});
    expect(result.events.map(e=>[e.kind,e.index,e.price])).toEqual([['HL',index,price]]);
    expect(result.trend).toBe('unknown');
    expect(result.protectedHigh).toBeUndefined();
    expect(result.protectedLow).toBeUndefined();
  }
});
for(const reflected of [false,true]){
  test(`Активации одного pivot различаются, повторный бар не дублирует break, mirror=${reflected}`,()=>{
    const base=reactivationInput();
    const input={...base,asOf:13*60,bars:[...base.bars]};
    for(const [offset,close,low] of [[0,9.8,9.8],[1,14.2,14.2],[2,14.2,14.2],[3,14.2,14.2]]){
      const index=9+offset;
      input.bars.push({time:index*60,closeTime:(index+1)*60,availableAt:(index+1)*60,closed:true,open:14.2,high:15,low,close,volume:1});
    }
    const data=reflected?mirror(input):input;
    const result=structure(data,pivotOptions,{changeLevel:'protected'});
    const breaks=result.events.filter(e=>e.kind==='BOS'||e.kind==='CHoCH');
    expect(breaks.map(e=>[e.index,e.kind])).toEqual([[6,'BOS'],[7,'CHoCH'],[8,'CHoCH'],[9,'CHoCH'],[10,'CHoCH']]);
    const reused=breaks.filter(e=>e.pivotTime===180);
    expect(reused.map(e=>e.index)).toEqual([6,8,10]);
    expect(new Set(reused.map(e=>e.pivotId)).size).toBe(1);
    expect(new Set(reused.map(e=>e.levelId)).size).toBe(3);
    expect(new Set(result.events.map(e=>e.id)).size).toBe(result.events.length);
    const structural=result.states[4][reflected?'lowLevel':'highLevel']!;
    const protectedFirst=result.states[7][reflected?'protectedLowLevel':'protectedHighLevel']!;
    const protectedSecond=result.states[9][reflected?'protectedLowLevel':'protectedHighLevel']!;
    expect([structural.role,protectedFirst.role,protectedSecond.role]).toEqual(['structural','protected','protected']);
    expect([structural.index,protectedFirst.index,protectedSecond.index]).toEqual([4,7,9]);
    expect(reused.map(e=>e.levelId)).toEqual([structural.id,protectedFirst.id,protectedSecond.id]);
    for(const [level,index] of [[structural,4],[protectedFirst,7],[protectedSecond,9]] as const){
      expect(level.confirmedAt).toBe((index+1)*60);
      expect(level.availableAt).toBe((index+1)*60);
      expect(level.id).toBe(`SYNTH/1m/fixture-1/${JSON.stringify({pivotOptions,equalToleranceTicks:1,breakTicks:1,breakComparison:'at-least',changeLevel:'protected',tickSize:.1})}/level/${level.role}/${level.pivot.id}/${index}`);
    }
    // При BOS в непрерывном тренде тот же защищённый pivot сохраняет активацию.
    expect(result.states[5][reflected?'protectedHighLevel':'protectedLowLevel']?.id).toBe(result.states[6][reflected?'protectedHighLevel':'protectedLowLevel']?.id);
    for(let n=0;n<=data.bars.length;n++){
      const prefix=structure({...data,bars:data.bars.slice(0,n)},pivotOptions,{changeLevel:'protected'});
      expect(prefix.events).toEqual(result.events.filter(e=>e.index<n));
      expect(prefix.states).toEqual(result.states.slice(0,n));
    }
    expect(structure(structuredClone(data),pivotOptions,{changeLevel:'protected'})).toEqual(result);
  });
  test(`Обычный уровень, пересечённый до CHoCH, не даёт запоздалый BOS, mirror=${reflected}`,()=>{
    let input=candles([...prices.slice(0,10),9.9,9.9]);
    if(reflected)input=mirror(input);
    const result=structure(input,pivotOptions,{changeLevel:'protected'});
    expect(result.events.filter(e=>e.kind==='BOS'||e.kind==='CHoCH').map(e=>[e.kind,e.index])).toEqual([['BOS',6],['CHoCH',10]]);
    expect(result.states[9][reflected?'highLevel':'lowLevel']).toBeUndefined();
  });
}

test('На одной свече не бывает противоположных BOS/CHoCH при широких барах и разрывах',()=>{
  let seed=7421;
  for(let sample=0;sample<20;sample++){
    const input=candles(Array.from({length:80},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed%2000)/10;}));
    input.bars=input.bars.map(b=>({...b,high:b.high+20,low:b.low-20}));
    for(const changeLevel of ['last','protected'] as const)for(const [left,right] of [[1,1],[2,1],[1,2]]){
      const options={...pivotOptions,left,right};
      const result=structure(input,options,{changeLevel});
      const breaks=result.events.filter(e=>e.kind==='BOS'||e.kind==='CHoCH');
      expect(new Set(breaks.map(e=>e.index)).size).toBe(breaks.length);
      expect(new Set(breaks.map(e=>e.levelId)).size).toBe(breaks.length);
      for(const state of result.states){
        const close=input.bars[state.index].close;
        if(state.protectedHigh)expect(state.protectedHigh.price).toBeGreaterThanOrEqual(close-input.tickSize-1e-9);
        if(state.protectedLow)expect(state.protectedLow.price).toBeLessThanOrEqual(close+input.tickSize+1e-9);
      }
      for(let n=0;n<=input.bars.length;n++){
        const prefix=structure({...input,bars:input.bars.slice(0,n)},options,{changeLevel});
        expect(prefix.events).toEqual(result.events.filter(e=>e.index<n));
        expect(prefix.states).toEqual(result.states.slice(0,n));
      }
    }
  }
});
