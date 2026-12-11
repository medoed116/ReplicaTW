import { expect, test } from 'bun:test';
import { IncrementalPivotEngine, pivots } from '../src/trading-intelligence/smc';
import type { PivotOptions, SmcInput } from '../src/trading-intelligence/smc/contracts';
import { candles, mirror } from './fixtures/ifvg/golden';
const data = candles([[10,11,9,10],[10,15,5,10],[10,12,8,10],[10,12,8,10],[10,17,4,10],[10,13,7,10],[10,14,6,10],[10,11,9,10]]);
const opts: PivotOptions = { left:1,right:1,scale:'swing',equalPolicy:'reject' };
function prefixes(input: SmcInput, options: PivotOptions) {
    const e = new IncrementalPivotEngine({...input,bars:[]},options);
    const old: {result:ReturnType<typeof pivots>;json:string}[]=[];
    for(let n=0;n<=input.bars.length;n++) {
        if(n)e.append([input.bars[n-1]],input.asOf);
        const result=e.snapshot();
        expect(result).toEqual(pivots({...input,bars:input.bars.slice(0,n)},options));
        for(const s of old)expect(JSON.stringify(s.result)).toBe(s.json);
        old.push({result,json:JSON.stringify(result)});
    }
}
test('Все префиксы: asymmetric/internal/swing, equal reject, dual pivot и зеркала',()=>{
    for(const input of [data,mirror(data)])for(const scale of ['internal','swing'] as const)
        for(const [left,right] of [[1,1],[1,3],[3,1],[2,3]])prefixes(input,{...opts,left,right,scale});
    const p = new IncrementalPivotEngine(data,opts).snapshot().filter(p=>p.index===1);
    expect(p.map(p=>p.kind)).toEqual(['high','low']);
    expect(p.map(p=>[p.status,p.confirmationIndex,p.confirmedAt,p.availableAt])).toEqual([['confirmed',2,180,180],['confirmed',2,180,180]]);
    const equal=candles([[10,11,9,10],[10,15,5,10],[10,15,5,10],[10,11,9,10]]);
    prefixes(equal,opts);
    expect(pivots(equal,opts).filter(p=>p.status==='confirmed')).toEqual([]);
});
test('Preliminary один бар после closedPrefix, изменение открытого хвоста и подтверждение',()=>{
    const input={...data,bars:data.bars.map((b,i)=>i===2?{...b,closed:false}:b)};
    const e=new IncrementalPivotEngine(input,opts),old=e.snapshot(),json=JSON.stringify(old);
    expect(e.processedBars).toBe(2);
    expect(old).toEqual(pivots(input,opts));
    expect(old.filter(p=>p.index===1).every(p=>p.status==='preliminary')).toBe(true);
    const changed={...input.bars[2],high:16,low:4};
    e.updateOpen(2,changed,input.asOf);
    expect(e.snapshot()).toEqual(pivots({...input,bars:input.bars.map((b,i)=>i===2?changed:b)},opts));
    expect(e.snapshot().some(p=>p.index===1)).toBe(false);
    e.updateOpen(2,data.bars[2],input.asOf);
    expect(e.snapshot()).toEqual(pivots(data,opts));
    expect(JSON.stringify(old)).toBe(json);
    for(let n=0;n<=input.bars.length;n++)prefixes({...input,bars:input.bars.slice(0,n)},opts);
});
test('Delayed/packet/asOf и каждый момент решения, cumulative availableAt',()=>{
    for(const packet of [false,true]) {
        const input={...data,asOf:10000,bars:data.bars.map((b,i)=>({...b,availableAt:packet?9000:i===2?5000:b.availableAt}))};
        const e=new IncrementalPivotEngine({...input,asOf:0},opts);
        for(const asOf of [0,60,120,179,180,1000,4999,5000,8999,9000,10000]) {
            e.advance(asOf);expect(e.snapshot()).toEqual(pivots({...input,asOf},opts));
        }
        prefixes(input,opts);
        const a=new IncrementalPivotEngine({...input,bars:[],asOf:0},opts);
        a.append(input.bars.slice(0,3),200);a.append(input.bars.slice(3),4000);
        expect(a.snapshot()).toEqual(pivots({...input,asOf:4000},opts));
        a.advance(10000);expect(a.snapshot()).toEqual(pivots(input,opts));
    }
});
test('Reset, revisions, смена параметров, caller mutation и immutable snapshots',()=>{
    const e=new IncrementalPivotEngine(data,opts),old=e.snapshot(),json=JSON.stringify(old);
    const revision={...data,version:'v2',bars:data.bars.map((b,i)=>i===0?{...b,high:20}:b)};
    expect(()=>e.updateSnapshot(revision)).toThrow();
    expect(()=>e.updateSnapshot({...revision,version:data.version})).toThrow();
    expect(()=>e.advance(0)).toThrow();expect(()=>e.updateOpen(0,data.bars[0],data.asOf)).toThrow();
    for(const options of [opts,{...opts,left:2,right:3,scale:'internal' as const}]) {
        e.reset(revision,options);expect(e.snapshot()).toEqual(pivots(revision,options));
        e.reset({...data,tickSize:.2},options);expect(e.snapshot()).toEqual(pivots({...data,tickSize:.2},options));
    }
    expect(()=>e.reset(data,{...opts,left:0})).toThrow();
    expect(JSON.stringify(old)).toBe(json);
    const s=new IncrementalPivotEngine({...data,bars:[],asOf:0},opts);
    for(const asOf of [120,180,data.asOf]){s.updateSnapshot({...data,asOf});expect(s.snapshot()).toEqual(pivots({...data,asOf},opts));}
});
