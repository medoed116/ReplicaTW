import { expect, test } from 'bun:test';
import { alligator, fractals, williamsOscillators } from '../src/chart/williams';
import { closes, expected, hlc, tr, atr } from './fixtures/mathematical-reference';

const mean = (values: number[]) => values.reduce((a,b) => a+b,0)/values.length;
function rolling(values: number[], period: number, alpha?: number) {
  if (!Number.isInteger(period) || period < 1 || !values.every(Number.isFinite)) throw new RangeError();
  return values.slice(period-1).map((_, i) => {
    if (alpha === undefined) return mean(values.slice(i,i+period));
    // Замкнутая сумма весов проверяет рекуррентные эталоны независимым путём.
    const decay = 1-alpha;
    return mean(values.slice(0,period))*decay**i + values.slice(period,period+i)
      .reduce((sum,x,k) => sum + alpha*x*decay**(i-1-k),0);
  });
}
function rsi(values: number[]) {
  const diff = values.slice(1).map((x,i) => x-values[i]);
  const gains = rolling(diff.map(x=>Math.max(x,0)),3,1/3);
  const losses = rolling(diff.map(x=>Math.max(-x,0)),3,1/3);
  return gains.map((g,i)=>g+losses[i] ? 100*g/(g+losses[i]) : 50);
}
function compare(actual: number[], oracle: number[]) {
  expect(actual.length).toBe(oracle.length);
  actual.forEach((v,i)=>expect(v).toBeCloseTo(oracle[i],10));
}
const bars = (values: number[]) => values.map((x,i)=>({time:i+1,open:x,close:x,high:x,low:x,volume:1}));
test('Независимые векторы и соглашения о прогреве',()=>{
  compare(rolling(closes,3),expected.sma);
  compare(rolling(closes,3,0.5),expected.ema);
  compare(rolling(closes,3,1/3),expected.rma);
  compare(rsi(closes),expected.rsi);
  compare(rsi([2,2,2,2]),[50]);
  compare(rsi([1,2,3,4]),[100]);
  compare(rsi([4,3,2,1]),[0]);
  compare(rolling([1,2],3),[]);
  expect(()=>rolling([1,NaN],2)).toThrow();
  expect(()=>rolling(closes,0)).toThrow();
});
test('TR и ATR с разрывами и свечой нулевого диапазона',()=>{
  const ranges = hlc.map(([h,l],i)=>i ? Math.max(h,hlc[i-1][2])-Math.min(l,hlc[i-1][2]) : h-l);
  compare(ranges,tr);
  compare(rolling(ranges,3,1/3),atr);
});
test('MACD: линейный рост на единицу, P=2, slow=4, signal=2',()=>{
  const values=[1,2,3,4,5,6];
  const fast=rolling(values,2,2/3).slice(2);
  const line=rolling(values,4,2/5).map((v,i)=>fast[i]-v);
  compare(line,[1,1,1]);
  compare(rolling(line,2,2/3),[1,1]);
});
test('Alligator: медианная цена, SMMA, сдвиг и повтор открытой свечи',()=>{
  const input=bars(closes).map(b=>({...b,high:b.high+2,low:b.low-2,close:b.close+1}));
  const calc=()=>alligator(input,3,0).map(p=>p.value);
  compare(calc(),expected.rma);
  input[5].high+=2;
  compare(calc(),[...expected.rma.slice(0,3),122/9]);
  input[5].high-=2;
  compare(calc(),expected.rma);
  compare(calc(),expected.rma);
  const shifted=alligator(input,3,1);
  compare(shifted.map(p=>p.value),expected.rma.slice(0,3));
  expect(shifted.map(p=>p.time)).toEqual([4,5,6]);
});
test('AO и AC: прогрев, наклон цены, история при добавлении бара',()=>{
  const input=bars(Array.from({length:39},(_,i)=>i+1));
  const {ao,ac}=williamsOscillators(input);
  compare(ao.map(p=>p.value),Array(6).fill(14.5));
  compare(ac.map(p=>p.value),[0,0]);
  expect(ac[0].time).toBe(38);
  expect(williamsOscillators(input.slice(0,-1)).ao).toEqual(ao.slice(0,-1));
});
test('Фрактал известен после закрытия второй правой свечи; плато исключено',()=>{
  const input=bars([1,2,5,3,1]);
  expect(fractals(input.slice(0,4))).toEqual([]);
  expect(fractals(input).map(m=>m.time)).toEqual([3]);
  expect(fractals(bars([1,2,5,5,1]))).toEqual([]);
  expect(fractals(bars([5,4,1,3,5])).map(m=>m.price)).toEqual([1]);
});

test('Импульс медианы на последней свече изменяет AO и AC',()=>{
  const input=bars(Array(38).fill(20));
  // Close остаётся 20. Рост high на 20 увеличивает медиану на 10.
  input[37].high+=20;
  const impulse=10/5-10/34;
  const {ao,ac}=williamsOscillators(input);
  compare(ao.map(p=>p.value),[0,0,0,0,impulse]);
  compare(ac.map(p=>p.value),[impulse*4/5]);
});
