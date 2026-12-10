import type { MoexCandle } from '../data/moex';

// Адаптация Wolfe Strategy [Trendoscope], © HeWhoMustNotBeNamed, MPL-2.0.
// Условия лицензии: https://mozilla.org/MPL/2.0/ . Сохраняйте это уведомление при распространении.
export type WolfeStatus = 'Forming'|'Confirmed'|'Waiting Entry'|'Active'|'Target Reached'|'Stopped'|'Invalidated';
export type WolfeOutcome = 'U'|'D'|'Pending';
export type WolfeShape = 'W'|'M';
export type WolfePriorContext = 'U'|'D'|'S';
export interface WolfePoint { index:number; time:number; price:number; high:boolean }
export interface WolfeContext { shape:WolfeShape; before:WolfePriorContext; outcome:WolfeOutcome; tag:string }
export interface WolfePattern { id:string; points:[WolfePoint,WolfePoint,WolfePoint,WolfePoint,WolfePoint]; direction:'Long'|'Short'; closingEndBar:number; closingEndPrice:number; entry:number; stop:number; target:number; rr:number; potentialRR:number; status:WolfeStatus; color:string; context?:WolfeContext }
export interface WolfeOptions { length:number; depth:number; minLevel:number; direction:'Long'|'Short'|'Both'; minimumRR:number; suppressOverlap:boolean; strictOriginalRR:boolean; maxPatternsLive:number; maxPatternsReference:number; enableContextTags:boolean; contextLookbackBars:number; contextMinTrendMovePercent:number; contextMaxFlatRangePercent:number; contextMinTrendEfficiency:number }
export const wolfeDefaults:WolfeOptions={length:8,depth:250,minLevel:0,direction:'Both',minimumRR:1,suppressOverlap:false,strictOriginalRR:true,maxPatternsLive:10,maxPatternsReference:10,enableContextTags:false,contextLookbackBars:30,contextMinTrendMovePercent:0.5,contextMaxFlatRangePercent:1,contextMinTrendEfficiency:0.35};
export const wolfeDark=['#fbf46d','#8dba51','#4a9ff5','#ff998c','#ff9500','#00ead3','#a799b7','#ffd271','#77d970','#5f81e4'];
export const wolfeLight=['#3d56b2','#39a388','#fa1e0e','#a9333a','#e1578a','#3e7c17','#f4a442','#864879','#719fb0','#aa2ee6'];

// TODO: точный ZigZag / nextlevel требует исходников HeWhoMustNotBeNamed/rzigzag/10.
// Здесь используется подтверждаемый симметричный pivot и рекурсивная фильтрация свингов.
export function multiLevelPivots(bars:readonly MoexCandle[], options:WolfeOptions=wolfeDefaults):WolfePoint[][] {
  const base:WolfePoint[]=[];
  const start=Math.max(options.length,bars.length-options.depth-options.length);
  for(let i=start;i+options.length<bars.length;i++){
    const c=bars[i];let hi=true,lo=true;
    for(let j=i-options.length;j<=i+options.length&&(hi||lo);j++)if(j!==i){hi&&=c.high>=bars[j].high;lo&&=c.low<=bars[j].low;}
    if(hi===lo)continue;
    const p={index:i,time:c.time,price:hi?c.high:c.low,high:hi},last=base.at(-1);
    if(last?.high===p.high){if(p.high?p.price>last.price:p.price<last.price)base[base.length-1]=p;}else base.push(p);
  }
  const levels:WolfePoint[][]=[];let current=base,level=0;
  while(current.length>=5){if(level>=options.minLevel)levels.push(current);const next:WolfePoint[]=[];
    for(const p of current){const last=next.at(-1);if(!last||last.high!==p.high)next.push(p);else if(p.high?p.price>last.price:p.price<last.price)next[next.length-1]=p;}
    if(next.length===current.length)break;current=next;level++;
  }
  return levels;
}
const price=(a:WolfePoint,b:WolfePoint,x:number)=>a.price+(b.price-a.price)*(x-a.index)/(b.index-a.index);
function wedge(p:WolfePattern['points'],lastDir:number){
  const [p1,p2,p3,p4,p5]=p,l1s=price(p1,p5,p1.index),l1e=p5.price,l2s=price(p2,p4,p1.index),l2e=price(p2,p4,p5.index);
  const width=p5.index-p1.index, contracting=Math.abs(l1s-l2s)>Math.abs(l1e-l2e);
  const s1=(l1e-l1s)/width,s2=(l2e-l2s)/width,notTriangle=Math.sign(s1)===Math.sign(s2);
  if(!contracting||!notTriangle||Math.abs(s1-s2)<1e-12)return;
  for(let x=p5.index;x<=p5.index+Math.min(500,2*width);x++){
    const a=price(p1,p5,x),b=price(p2,p4,x);if(lastDir*(a-b)<=0)return{x,price:(a+b)/2};
  }
}
function safeRR(entry:number,target:number,stop:number,tick:number){const risk=Math.abs(entry-stop),reward=Math.abs(entry-target);if(![entry,target,stop,risk,reward].every(Number.isFinite)||risk<=Math.max(0,tick)||reward<=0)return 0;const rr=reward/risk;return Number.isFinite(rr)?rr:0;}
function themeColor(light:boolean,index:number){return (light?wolfeLight: wolfeDark)[index%10];}

// Project heuristic, not part of the Trendoscope Pine formulas. Percent/efficiency thresholds
// are intentionally explicit so users can tune the context without changing pattern geometry.
export function classifyPriorContext(bars:readonly MoexCandle[], point1Index:number, lookbackBars=30, minTrendMovePercent=0.5, maxFlatRangePercent=1, minTrendEfficiency=0.35):WolfePriorContext {
  const end=Math.max(0,Math.min(point1Index,bars.length)),start=Math.max(0,end-Math.max(2,Math.floor(lookbackBars)));
  if(end-start<2)return 'S';
  const window=bars.slice(start,end),first=window[0].close,last=window[window.length-1].close;
  if(!Number.isFinite(first)||first===0||!Number.isFinite(last))return 'S';
  const displacement=last-first,movePercent=Math.abs(displacement)/Math.abs(first)*100;
  const high=Math.max(...window.map(c=>c.high)),low=Math.min(...window.map(c=>c.low)),rangePercent=(high-low)/Math.abs(first)*100;
  let path=0;for(let i=1;i<window.length;i++)path+=Math.abs(window[i].close-window[i-1].close);
  const efficiency=path>0?Math.abs(displacement)/path:0;
  if(movePercent<minTrendMovePercent||rangePercent<=maxFlatRangePercent||efficiency<minTrendEfficiency)return 'S';
  return displacement>0?'U':'D';
}

export function classifyWolfeShape(points:WolfePattern['points']):WolfeShape {
  // Alternating pivots make 1/3/5 share a side: highs form W, lows form M.
  return points[0].high?'W':'M';
}

export function classifyWolfeOutcome(status:WolfeStatus,bars:readonly MoexCandle[],point5Index:number,resolutionIndex?:number):WolfeOutcome {
  if(!['Target Reached','Stopped','Invalidated'].includes(status)||resolutionIndex===undefined)return 'Pending';
  const start=bars[point5Index]?.close,end=bars[resolutionIndex]?.close;
  if(!Number.isFinite(start)||!Number.isFinite(end)||start===end)return 'Pending';
  return end>start?'U':'D';
}

// Mirrors find_wedge's point geometry and duplicate rules. Pattern inputs are confirmed pivots only.
export function findWolfeWaves(bars:readonly MoexCandle[], options:WolfeOptions=wolfeDefaults,tick=0,light=false):WolfePattern[]{
  const found:WolfePattern[]=[], levels=multiLevelPivots(bars,options);
  for(const pivots of levels)for(let end=4;end<pivots.length;end++){
    const p=pivots.slice(end-4,end+1) as WolfePattern['points'],[p1,p2,p3,p4,p5]=p;
    const lastDir=p5.high?1:-1, long=lastDir<0;
    if(options.direction!=='Both'&&((options.direction==='Long')!==long))continue;
    const duplicate=found.some(q=>q.points.filter(x=>p.some(y=>x.index===y.index)).length>=3||options.suppressOverlap&&p1.index>=q.points[0].index&&p1.index<=q.points[4].index);if(duplicate)continue;
    const basic=lastDir>0?p2.price<Math.min(p1.price,p3.price,p4.price,p5.price)&&p5.price>Math.max(p1.price,p2.price,p3.price,p4.price)&&p1.price<p3.price&&p1.price>p4.price:p2.price>Math.max(p1.price,p3.price,p4.price,p5.price)&&p5.price<Math.min(p1.price,p2.price,p3.price,p4.price)&&p1.price>p3.price&&p1.price<p4.price;
    if(!basic)continue;
    const close=wedge(p,lastDir);if(!close)continue;
    const entry=price(p2,p4,p5.index+1),target=price(p1,p4,close.x),stop=close.price,rr=safeRR(entry,target,stop,tick);
    if(!rr)continue;
    const id=p.map(x=>x.time).join('-');let status:WolfeStatus='Forming',currentEntry=entry,potentialRR=rr,resolutionIndex:number|undefined;
    // Confirmed pivot points are right-confirmed; subsequent lifecycle uses candles from point 5 onward only.
    for(let i=p5.index+1;i<bars.length;i++){
      const b=bars[i],dir=entry>stop?1:-1;
      if(status==='Forming')status='Confirmed';
      const active=status==='Active';
      if((dir>0?b.high:b.low)*dir>target*dir){status=active?'Target Reached':'Invalidated';resolutionIndex=i;break;}
      if(active&&b.close*dir<stop*dir){status='Stopped';resolutionIndex=i;break;}
      if(!active&&i>close.x){status='Invalidated';resolutionIndex=i;break;}
      const newEntry=price(p2,p4,i+1), rrBase=options.strictOriginalRR?currentEntry:newEntry;
      potentialRR=safeRR(rrBase,target,stop,tick);
      if(status!=='Active')status=potentialRR>=options.minimumRR?(b.high>=newEntry&&dir>0||b.low<=newEntry&&dir<0?'Active':'Waiting Entry'):'Waiting Entry';
      if(status==='Waiting Entry'&&potentialRR>=options.minimumRR)currentEntry=newEntry;
    }
    if(potentialRR<options.minimumRR&&status==='Forming')continue;
    const context=options.enableContextTags?(()=>{const shape=classifyWolfeShape(p),before=classifyPriorContext(bars,p1.index,options.contextLookbackBars,options.contextMinTrendMovePercent,options.contextMaxFlatRangePercent,options.contextMinTrendEfficiency),outcome=classifyWolfeOutcome(status,bars,p5.index,resolutionIndex);return{shape,before,outcome,tag:before+shape+(outcome==='Pending'?'P':outcome)};})():undefined;
    found.push({id,points:p,direction:long?'Long':'Short',closingEndBar:close.x,closingEndPrice:stop,entry:currentEntry,stop,target,rr,potentialRR,status,color:themeColor(light,found.length),...(context?{context}:{})});
  }
  return found.slice(-Math.min(options.maxPatternsLive,options.maxPatternsReference));
}
