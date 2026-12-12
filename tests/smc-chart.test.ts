import {test,expect} from 'bun:test';
import {smcChartInput,smcShapes} from '../src/chart/smc-view';
import {workload,allAdapters} from '../scripts/helpers/memory-workloads';
import {adapters} from '../src/trading-intelligence/workers/adapters';
test('Chart contract excludes unconfirmed tail, preserves prices and snapshot availability',()=>{const w=workload('fvg',20,'ordinary'),now=w.input.asOf;const r=smcChartInput(w.input.bars,'X','D',.1,2,now);expect(r.bars.length).toBe(19);expect(r.bars[0].closeTime).toBe(w.input.bars[1].time);expect(r.bars.every(b=>b.availableAt===now)).toBe(true);expect(w.input.bars.length).toBe(20);});
test('All nine chart projections use finite source geometry and deterministic source times',()=>{for(const a of allAdapters){const w=workload(a,70,'ordinary'),r=adapters[a].create(w.input,w.command as any).snapshot(),shapes=smcShapes(a,r,w.input.bars);expect(shapes.every(s=>Number.isFinite(s.time)&&Number.isFinite(s.low)&&Number.isFinite(s.high))).toBe(true);expect(smcShapes(a,r,w.input.bars)).toEqual(shapes);}});
import {smcDefaultParameters} from '../src/chart/smc-defaults';
import {defaultDisplacement} from '../src/trading-intelligence/smc/displacement';
import {smcHorizontalEnd} from '../src/chart/smc-view';
test('Displacement UI defaults exactly reuse approved core 14/0.7/1.5',()=>{
 const value=smcDefaultParameters('displacement');expect(value).toEqual({period:14,bodyRatio:.7,atrMultiple:1.5});expect(value).toEqual(defaultDisplacement);expect(value).not.toBe(defaultDisplacement);
});
test('Dealing Range directional breaks terminate all four projected regions including EQ',()=>{
 const bars=workload('fvg',6,'ordinary').input.bars;
 for(const state of ['broken-up','broken-down']){
  const r={ranges:[{index:1,low:100,high:200,eq:150,ote:{low:119,high:138},history:[{kind:state,index:3}]}]};
  const shapes=smcShapes('dealing-range',r,bars);expect(shapes.length).toBe(4);expect(shapes.every(s=>!s.active&&s.end===bars[3].time)).toBe(true);
  const eq=shapes.find(s=>s.text==='EQ')!;expect(eq.level).toBe(true);expect(smcHorizontalEnd(eq,10,500,t=>t===bars[3].time?240:null)).toBe(240);
 }
 const active=smcShapes('dealing-range',{ranges:[{index:1,low:100,high:200,eq:150,ote:{low:119,high:138},history:[{kind:'created',index:1}]}]},bars).find(s=>s.text==='EQ')!;
 expect(smcHorizontalEnd({...active,end:bars[5].time},10,500,()=>700)).toBe(500);
 expect(active.active).toBe(true);expect(smcHorizontalEnd(active,10,500,()=>null)).toBe(500);
});
test('Liquidity single-price levels extend to completion or chart edge, point markers remain short',()=>{
 const bars=workload('fvg',6,'ordinary').input.bars;
 for(const side of ['BSL','SSL'])for(const state of ['active','broken','expired','invalidated']){
  const r={zones:[{side,geometries:[{index:1,low:120,high:120,classification:'single'}],history:[{index:3,state}]}],events:[]};
  const level=smcShapes('liquidity',r,bars)[0];expect(level.level).toBe(true);expect(smcHorizontalEnd(level,20,500,()=>270)).toBe(state==='active'?500:270);
 }
 expect(smcHorizontalEnd({time:1,low:1,high:1,text:'HH',active:true},20,500,()=>270)).toBe(90);
 expect(smcHorizontalEnd({time:1,end:2,level:true,low:1,high:1,text:'EQ',active:false},20,500,()=>null)).toBeNull();
});
