import {expect,test} from 'bun:test';
import {advance,detect,pivots,project} from '../src/harmonic/patterns';
import type { Model } from '../src/harmonic/patterns';

const samples: [Model,number,number][]=[
  ['Gartley',.618,.65],['Bat',.46,.78],['Butterfly',.786,.82],['Crab',.60,.85]
];
function bar(time:number,price:number) {
  return {time,low:price,high:price,open:price,close:price,volume:1};
}
for (const [name,ab,bc] of samples) for (const sign of [1,-1]) {
  test(name+' '+sign,()=>{
    const prices=[100,200,200-100*ab,200-100*ab*(1-bc)];
    const points=prices.map((v,i)=>({price:500+sign*v,time:10*i,confirmedAt:10*i+3,high:(i%2===1)===(sign===1)}));
    const p=project(points,name,.01,2)!;
    expect(p).toBeDefined();
    expect(p.low).toBeLessThanOrEqual(p.d);
    expect(p.high).toBeGreaterThanOrEqual(p.d);
    expect(sign*p.sl).toBeLessThan(sign*p.d);
    expect(sign*p.tp2).toBeGreaterThan(sign*p.tp1);
    expect(Math.abs(p.tp1-(p.d+.382*(points[3].price-p.d)))).toBeLessThan(.006);
    const stopped={...p};
    advance(p,bar(35,p.d));expect(p.status).toBe('in_prz');
    advance(p,bar(36,p.tp1));expect(p.status).toBe('in_prz');
    advance(p,bar(37,p.tp2));expect(p.status).toBe('completed');
    expect(advance(stopped,bar(34,points[3].price+sign))).toBe(false);
    expect(advance(stopped,bar(35,p.sl))).toBe(false); // гэп мимо зоны
    expect(stopped.touch).toBeUndefined();
    advance(stopped,bar(36,p.d));
    advance(stopped,bar(37,p.sl));expect(stopped.status).toBe('invalidated');
    expect(project([points[0],points[1],points[1],points[3]],name,.01,2)).toBeUndefined();
  });
}
test('Подтверждение на последовательных снимках и одинаковые вершины разных глубин',()=>{
  const anchors=[140,100,200,138.2,178.37,162];
  const bars=Array.from({length:51},(_,i)=>{
    const leg=Math.min(4,Math.floor(i/10));
    return bar(i,anchors[leg]+(anchors[leg+1]-anchors[leg])*(i-leg*10)/10);
  });
  const all=pivots(bars,2);
  for(let n=1;n<=bars.length;n++) expect(pivots(bars.slice(0,n),2)).toEqual(all.filter(p=>p.confirmedAt<n));
  expect(pivots(bars.map(b=>bar(b.time,1)),2)).toEqual([]);
  const hits=detect(bars,.01,{minDepth:2,maxDepth:6,step:1,tolerance:.04,bufferTicks:1,basis:'CD'});
  expect(hits.filter(p=>p.name==='Gartley')).toHaveLength(1);
  expect(hits[0].status).toBe('forming');
});
test('Ожидание D ограничено длительностью XA и 40 барами, новый свинг отменяет XABC',()=>{
  for (const length of [10,20]) {
    const anchors=[140,100,200,138.2,178.37];
    const bars=Array.from({length:length*4},(_,i)=>{
      const leg=Math.floor(i/length);
      return bar(i,anchors[leg]+(anchors[leg+1]-anchors[leg])*(i%length)/length);
    });
    const c=bars.length;
    const config={minDepth:2,maxDepth:2,step:1,tolerance:.04,bufferTicks:1,basis:'CD' as const};
    const limit=Math.min(40,2.5*length);
    for(let i=0;i<=limit;i++) bars.push(bar(c+i,178.37-i*.1));
    expect(detect(bars,.01,config)[0]?.status).toBe('forming');
    expect(detect([...bars,bar(c+limit+1,150)],.01,config)).toHaveLength(0);
    const turn=bars.slice(0,c+8);
    for(let i=0;i<4;i++) turn.push(bar(turn.length,177.7+i*.1));
    expect(detect(turn,.01,config)).toHaveLength(0);
    const touched=bars.slice(0,c+1);
    touched.push(bar(c+1,121.4),bar(c+2,170),bar(c+3,171));
    expect(detect(touched,.01,config).find(p=>p.name==='Gartley')?.status).toBe('completed');
  }
});
test('Gartley и Crab на одной волне дают один активный Long, касание имеет приоритет',()=>{
  const anchors=[140,100,200,138.2,178.37];
  const bars=Array.from({length:41},(_,i)=>{
    const leg=Math.min(3,Math.floor(i/10));
    return bar(i,anchors[leg]+(anchors[leg+1]-anchors[leg])*(i-leg*10)/10);
  });
  bars.push(bar(41,160),bar(42,150),bar(43,130));
  const config={minDepth:2,maxDepth:6,step:1,tolerance:.04,bufferTicks:1,basis:'CD' as const};
  const candidates=['Crab','Gartley'].map(name=>detect(bars,.01,config,p=>p.name===name)[0]);
  expect(candidates.map(p=>p.status)).toEqual(['forming','forming']);
  expect(detect(bars,.01,config).map(p=>p.name)).toEqual(['Gartley']);
  bars.push(bar(44,candidates[1].d));
  expect(detect(bars,.01,config).map(p=>p.status)).toEqual(['in_prz']);
});
