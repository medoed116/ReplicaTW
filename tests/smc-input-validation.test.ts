import {expect,test} from 'bun:test';
import {displacement,pivots,structure,validateInput} from '../src/trading-intelligence/smc';
import {candles,pivotOptions,prices} from './fixtures/smc-validation/structure';
import {ohlc,mirror} from './fixtures/smc-validation/fvg';

test('Полные OHLCV и временные инварианты, незакрытый исторический бар останавливает replay',()=>{
 const base=candles(prices);
 for(const [field,value] of [['time',NaN],['closeTime',Infinity],['availableAt',NaN],['open',100],['high',-1],['low',100],['close',100],['volume',-1]] as const){
  const invalid=structuredClone(base);invalid.bars[1][field]=value;
  expect(()=>validateInput(invalid)).toThrow();
 }
 const duplicate=structuredClone(base);duplicate.bars[1].time=0;
 expect(()=>validateInput(duplicate)).toThrow();
 const unavailable=structuredClone(base);unavailable.bars[2].closed=false;
 expect(structure(unavailable,pivotOptions).states.length).toBe(2);
 const gaps={...base,bars:base.bars.map((b,i)=>({...b,time:b.time+i*60,closeTime:b.closeTime+i*60,availableAt:b.availableAt+i*60})),asOf:10000};
 expect(structure(gaps,pivotOptions).events.map(e=>e.kind)).toEqual(structure(base,pivotOptions).events.map(e=>e.kind));
});
test('Асимметричные pivot, равенства, предварительные и параметры идентичности',()=>{
 const input=candles([1,2,5,3,1,2]);
 const asymmetric={...pivotOptions,left:2,right:1};
 const confirmed=pivots(input,asymmetric).filter(p=>p.status==='confirmed');
 expect(confirmed.map(p=>[p.kind,p.index,p.confirmationIndex,p.confirmedAt])).toEqual([['high',2,3,240],['low',4,5,360]]);
 expect(pivots(candles([1,2,5,5,1]),pivotOptions).filter(p=>p.kind==='high'&&p.status==='confirmed')).toEqual([]);
 const pre=pivots(candles([1,2,5]),asymmetric);
 expect(pre.map(p=>[p.kind,p.index,p.status,p.confirmedAt])).toEqual([['high',2,'preliminary',undefined]]);
 expect(pivots(candles([1,2,5,6]),asymmetric).some(p=>p.index===2)).toBe(false);
 expect(pivots(input,asymmetric)[0].id).not.toBe(pivots(input,{...asymmetric,right:2})[0].id);
 expect(pivots(candles([1]),asymmetric)).toEqual([]);
});
test('Displacement: зеркальные направления, точные пороги, нулевая ATR, пропуски',()=>{
 const input=ohlc([[10,11,9,10],[10,11,9,10],[10,11,9,10],[10,13,9,12.8]]);
 const opt={period:3,bodyRatio:.7,atrMultiple:2};
 const impulse=displacement(input,opt)[0];
 expect([impulse.index,impulse.baselineAtr,impulse.direction,impulse.confirmedAt,impulse.availableAt]).toEqual([3,2,'bullish',240,240]);
 expect(displacement(mirror(input),opt)[0].direction).toBe('bearish');
 expect(displacement(input,{...opt,bodyRatio:.701})).toEqual([]);
 expect(displacement(input,{...opt,atrMultiple:2.01})).toEqual([]);
 expect(displacement(input,{...opt,period:4})).toEqual([]);
 expect(impulse.id).not.toBe(displacement(input,{...opt,atrMultiple:1.5})[0].id);
 expect(displacement(candles([10,10,10,15]),{period:3,bodyRatio:0,atrMultiple:1})).toEqual([]);
 const unclosed=structuredClone(input);unclosed.bars[1].closed=false;
 expect(displacement(unclosed,opt)).toEqual([]);
 const gap={...input,asOf:400,bars:input.bars.map((b,i)=>i<3?b:{...b,time:240,closeTime:300,availableAt:300})};
 expect(displacement(gap,opt)[0].baselineAtr).toBe(2);
 const packet={...input,asOf:1000,bars:input.bars.map(b=>({...b,availableAt:1000}))};
 expect(displacement(packet,opt)[0].availableAt).toBe(1000);
});
test('Один тик: дробные, маленькие, отрицательные и большие цены',()=>{
 for(const [scale,offset] of [[1,0],[1,-4],[1e-8,0],[1,-100],[100,1e9]] as const){
  const original=candles(prices.slice(0,7));
  const input={...original,tickSize:.1*scale,bars:original.bars.map(b=>({...b,open:b.open*scale+offset,high:b.high*scale+offset,low:b.low*scale+offset,close:b.close*scale+offset}))};
  expect(structure(input,pivotOptions).events.filter(e=>e.kind==='BOS').map(e=>e.index)).toEqual([6]);
 }
});

test('Доступность asOf не раскрывает правые свечи; импульсы сохраняются на каждом префиксе',()=>{
 const input=ohlc([[10,11,9,10],[10,11,9,10],[10,11,9,10],[10,14,10,14],[14,15,13,14],[14,14,9,9]]);
 const settings={period:3,bodyRatio:.7,atrMultiple:1.5};
 const full=displacement(input,settings);
 expect(full.map(e=>[e.index,e.direction])).toEqual([[3,'bullish'],[5,'bearish']]);
 for(let n=0;n<=input.bars.length;n++){
  const prefix={...input,bars:input.bars.slice(0,n)};
  expect(displacement(prefix,settings)).toEqual(full.filter(e=>e.index<n));
  expect(displacement({...input,asOf:n*60},settings)).toEqual(full.filter(e=>e.index<n));
  const prefixPivots=pivots(prefix,pivotOptions).filter(p=>p.status==='confirmed');
  expect(prefixPivots).toEqual(pivots({...input,asOf:n*60},pivotOptions).filter(p=>p.status==='confirmed'));
 }
});

test('Широкий бар подтверждает high и low независимо; таймфреймы и масштабы изолированы',()=>{
 const input=ohlc([[3,4,2,3],[3,10,-10,3],[3,4,2,3]]);
 expect(pivots(input,pivotOptions).filter(p=>p.status==='confirmed').map(p=>[p.kind,p.index,p.price])).toEqual([['high',1,10],['low',1,-10]]);
 const normal=candles(prices);
 const internal=structure(normal,{...pivotOptions,scale:'internal'});
 const swing=structure(normal,{...pivotOptions,left:2,right:2});
 expect(internal.trend).toBe('bullish');
 expect(swing.trend).toBe('unknown');
 expect(structure(normal,{...pivotOptions,scale:'internal'})).toEqual(internal);
 expect(pivots({...normal,timeframe:'5m'},pivotOptions)[0].id).not.toBe(pivots(normal,pivotOptions)[0].id);
});

test('Семантически одинаковые настройки не меняют идентичность импульса',()=>{
 const input=ohlc([[10,11,9,10],[10,11,9,10],[10,11,9,10],[10,14,10,14]]);
 expect(displacement(input,{period:3,bodyRatio:.7,atrMultiple:1.5})).toEqual(displacement(input,{atrMultiple:1.5,bodyRatio:.7,period:3}));
});

test('Окно с двумя правыми свечами подтверждается на отдельном точном времени',()=>{
 const input=candles([1,2,5,3,1,2]);
 expect(pivots(input,{...pivotOptions,left:1,right:2}).filter(p=>p.status==='confirmed').map(p=>[p.kind,p.index,p.confirmationIndex,p.confirmedAt])).toEqual([['high',2,4,300]]);
});

test('Разрыв цены входит в TR, а baseline следующего импульса остаётся причинным',()=>{
 const input=ohlc([[10,11,9,10],[10,11,9,10],[10,11,9,10],[20,21,19,20],[20,30,20,30]]);
 // Первые TR=2,2,2; после gap TR=11, Wilder ATR=(2*2+11)/3=5.
 expect(displacement(input,{period:3,bodyRatio:.7,atrMultiple:1.5}).map(e=>[e.index,e.baselineAtr])).toEqual([[4,5]]);
});
