import type { MoexCandle } from '../data/moex';

// Адаптация Wolfe Strategy [Trendoscope], © HeWhoMustNotBeNamed, MPL-2.0.
// Условия лицензии: https://mozilla.org/MPL/2.0/ . Сохраняйте это уведомление при распространении.
export type WolfeStatus = 'Forming'|'Confirmed'|'Waiting Entry'|'Active'|'Target Reached'|'Stopped'|'Invalidated';
export interface WolfePoint { index:number; time:number; price:number; high:boolean }
export interface WolfePattern { id:string; points:[WolfePoint,WolfePoint,WolfePoint,WolfePoint,WolfePoint]; direction:'Long'|'Short'; closingEndBar:number; closingEndPrice:number; entry:number; stop:number; target:number; rr:number; potentialRR:number; status:WolfeStatus; color:string }
export interface WolfeOptions { length:number; depth:number; minLevel:number; direction:'Long'|'Short'|'Both'; minimumRR:number; suppressOverlap:boolean; strictOriginalRR:boolean; maxPatternsLive:number; maxPatternsReference:number }
export const wolfeDefaults:WolfeOptions={length:8,depth:250,minLevel:0,direction:'Both',minimumRR:1,suppressOverlap:false,strictOriginalRR:true,maxPatternsLive:10,maxPatternsReference:10};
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
    const id=p.map(x=>x.time).join('-');let status:WolfeStatus='Forming',currentEntry=entry,potentialRR=rr;
    // Confirmed pivot points are right-confirmed; subsequent lifecycle uses candles from point 5 onward only.
    for(let i=p5.index+1;i<bars.length;i++){
      const b=bars[i],dir=entry>stop?1:-1;
      if(status==='Forming')status='Confirmed';
      const active=status==='Active';
      if((dir>0?b.high:b.low)*dir>target*dir){status=active?'Target Reached':'Invalidated';break;}
      if(active&&b.close*dir<stop*dir){status='Stopped';break;}
      if(!active&&i>close.x){status='Invalidated';break;}
      const newEntry=price(p2,p4,i+1), rrBase=options.strictOriginalRR?currentEntry:newEntry;
      potentialRR=safeRR(rrBase,target,stop,tick);
      if(status!=='Active')status=potentialRR>=options.minimumRR?(b.high>=newEntry&&dir>0||b.low<=newEntry&&dir<0?'Active':'Waiting Entry'):'Waiting Entry';
      if(status==='Waiting Entry'&&potentialRR>=options.minimumRR)currentEntry=newEntry;
    }
    if(potentialRR<options.minimumRR&&status==='Forming')continue;
    found.push({id,points:p,direction:long?'Long':'Short',closingEndBar:close.x,closingEndPrice:stop,entry:currentEntry,stop,target,rr,potentialRR,status,color:themeColor(light,found.length)});
  }
  return found.slice(-Math.min(options.maxPatternsLive,options.maxPatternsReference));
}
