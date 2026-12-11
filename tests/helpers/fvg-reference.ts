import type { DisplacementOptions, FvgStats, FvgZone, SmcInput } from '../../src/trading-intelligence/smc';

/** Прямой эталон по спецификации: каждый активный FVG проверяется на каждом баре.
 * Никаких вычислителей, очередей или численных helpers из production не вызывается. */
export function referenceFvg(input: SmcInput, minTicks=1, impulse?: DisplacementOptions, stats?: FvgStats): FvgZone[] {
  impulse = impulse ? { period: impulse.period, bodyRatio: impulse.bodyRatio, atrMultiple: impulse.atrMultiple } : undefined;
  const zones: FvgZone[] = [], active: FvgZone[] = [];
  let received=-Infinity, rangeAverage=0;
  const ranges:number[]=[], impulses=new Set<number>();
  if(stats)Object.assign(stats,{created:0,maxActive:0,visited:0});
  for(let index=0;index<input.bars.length;index++) {
    const bar=input.bars[index];
    if(!bar.closed||bar.closeTime>input.asOf||bar.availableAt>input.asOf)break;
    received=Math.max(received,bar.availableAt);
    const tolerance=(...prices:number[])=>Math.min(input.tickSize*1e-6,Math.max(input.tickSize*1e-9,...prices.map(p=>Math.abs(p)*Number.EPSILON*4)));
    if(impulse){
      const range=bar.high-bar.low,body=Math.abs(bar.close-bar.open);
      if(index>=impulse.period&&rangeAverage>0&&range>0&&body>0&&body/range+Number.EPSILON*4>=impulse.bodyRatio
        &&range+tolerance(range)>=rangeAverage*impulse.atrMultiple)impulses.add(index);
      const previous=index===0?bar.close:input.bars[index-1].close;
      const tr=Math.max(range,Math.abs(bar.high-previous),Math.abs(bar.low-previous));
      ranges.push(tr);
      if(index===impulse.period-1)rangeAverage=ranges.reduce((a,b)=>a+b,0)/impulse.period;
      else if(index>=impulse.period)rangeAverage+=(tr-rangeAverage)/impulse.period;
    }
    for(let j=active.length-1;j>=0;j--){
      if(stats)stats.visited++;
      const zone=active[j],before=zone.transitions.at(-1)!,bull=zone.direction==='bullish';
      // Очевидно дальние зоны всё ещё посещаются, но не требуют арифметики заполнения.
      if(before.state==='active' && (bull?bar.low>zone.high+input.tickSize*1e-6:bar.high<zone.low-input.tickSize*1e-6))continue;
      const tol=tolerance(zone.low,zone.high);
      const overlap=bar.low<=zone.high+tol&&bar.high>=zone.low-tol;
      const gap=!overlap&&(bull?bar.high<zone.low-tol:bar.low>zone.high+tol);
      const extent=bull?zone.high-bar.low:bar.high-zone.low;
      let depth=Math.max(before.depth,Math.min(1,Math.max(0,extent/(zone.high-zone.low))));
      if(Math.abs((bull?bar.low:bar.high)-(bull?zone.low:zone.high))<=tol)depth=1;
      if(depth<1&&depth*(zone.high-zone.low)<=tol)depth=0;
      if(depth<1&&(depth-before.depth)*(zone.high-zone.low)<=tol)depth=before.depth;
      const invalid=bull?bar.close<zone.low-tol:bar.close>zone.high+tol;
      const state=invalid?'invalidated':depth===1?'filled':depth>0?'partial':overlap?'touched':before.state;
      if(state!==before.state||depth>before.depth)zone.transitions.push({index,confirmedAt:bar.closeTime,availableAt:received,state,depth,overlap,gap});
      if(state==='filled'||state==='invalidated')active.splice(j,1);
    }
    if(index<2||impulse&&!impulses.has(index-1))continue;
    const first=input.bars[index-2];
    let direction:FvgZone['direction'],low:number,high:number;
    if(bar.low>first.high){direction='bullish';low=first.high;high=bar.low;}
    else if(bar.high<first.low){direction='bearish';low=bar.high;high=first.low;}
    else continue;
    if(high-low+tolerance(high,low)<minTicks*input.tickSize)continue;
    const config={minTicks,tickSize:input.tickSize,displacement:impulse??null};
    const zone:FvgZone={id:`${input.symbol}/${input.timeframe}/${input.version}/${JSON.stringify(config)}/fvg/${direction}/${bar.time}`,
      direction,low,high,midpoint:low+(high-low)/2,createdAt:bar.time,confirmedAt:bar.closeTime,availableAt:received,
      transitions:[{index,confirmedAt:bar.closeTime,availableAt:received,state:'active',depth:0,overlap:false,gap:false}]};
    zones.push(zone);active.push(zone);
    if(stats){stats.created++;stats.maxActive=Math.max(stats.maxActive,active.length);}
  }
  return zones;
}
