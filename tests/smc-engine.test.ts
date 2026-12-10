import {test,expect} from 'bun:test';
import {pivots,displacement,fairValueGaps,validateInput,type SmcInput} from '../src/trading-intelligence/smc';
const options={left:1,right:1,scale:'swing' as const,equalPolicy:'reject' as const};
function input(rows: number[][]):SmcInput{return {symbol:'SYNTHETIC',timeframe:'1m',version:'fixture-v1',tickSize:.1,asOf:rows.length*60,bars:rows.map(([open,high,low,close],i)=>({time:i*60,closeTime:(i+1)*60,availableAt:(i+1)*60,closed:true,open,high,low,close,volume:1}))};}
test('Строгий pivot доступен после правого бара, открытый бар исключён',()=>{
 const x=input([[2,3,1,2],[3,5,2,4],[3,4,1,2]]);
 expect(pivots(x,options).filter(p=>p.status==='confirmed').map(p=>[p.kind,p.price,p.index,p.confirmedAt])).toEqual([['high',5,1,180]]);
 x.bars[2].closed=false;
 expect(pivots(x,options).filter(p=>p.status==='confirmed')).toEqual([]);
 expect(()=>validateInput({...x,tickSize:0})).toThrow();
 expect(()=>validateInput({...x,asOf:NaN})).toThrow();
});
test('FVG геометрия, касание, заполнение и приоритет отмены',()=>{
 const x=input([[9,10,8,9],[10,13,9,12],[12,14,12,13],[12,13,12,12],[11,12,11,11],[10,11,10,10],[9,9,8,8]]);
 const z=fairValueGaps(x)[0];
 expect([z.low,z.high,z.midpoint,z.confirmedAt]).toEqual([10,12,11,180]);
 expect(z.transitions.map(t=>t.state)).toEqual(['active','touched','partial','filled']);
 expect(z.transitions.map(t=>t.depth)).toEqual([0,0,.5,1]);
 const gap=input([[9,10,8,9],[10,13,9,12],[12,14,12,13],[8,9,7,8]]);
 const last=fairValueGaps(gap)[0].transitions.at(-1)!;
 expect([last.state,last.gap]).toEqual(['invalidated',true]);
});
test('Все префиксы сохраняют подтверждённые pivot и историю FVG',()=>{
 const x=input([[9,10,8,9],[10,13,9,12],[12,14,12,13],[12,13,12,12],[11,12,11,11],[10,11,10,10]]);
 const all=pivots(x,options).filter(p=>p.status==='confirmed');
 for(let n=1;n<=x.bars.length;n++){
  const prefix={...x,bars:x.bars.slice(0,n),asOf:n*60};
  expect(pivots(prefix,options).filter(p=>p.status==='confirmed')).toEqual(all.filter(p=>p.availableAt<=prefix.asOf));
  for(const zone of fairValueGaps(prefix))expect(zone.transitions).toEqual(fairValueGaps(x).find(z=>z.id===zone.id)!.transitions.filter(t=>t.availableAt<=prefix.asOf));
  // Полная проверка структуры по независимым таблицам — smc-structure-validation.test.ts.
 }
});
test('Импульс использует предыдущий ATR, а не текущий бар',()=>{
 const x=input([[10,11,9,10],[10,11,9,10],[10,11,9,10],[10,14,10,14]]);
 expect(displacement(x,{period:3,bodyRatio:.7,atrMultiple:1.5}).map(e=>[e.index,e.baselineAtr,e.direction])).toEqual([[3,2,'bullish']]);
});
