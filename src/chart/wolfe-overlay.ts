import type { IChartApi, ISeriesApi, ISeriesPrimitive, UTCTimestamp } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import { findWolfeWaves } from './wolfe-waves';
import type { WolfeOptions, WolfePattern } from './wolfe-waves';
import { isHidden } from '../drawings/visibility';

export interface WolfeView { projection:boolean; rrLevels:boolean; zones:boolean; priceLabels:boolean; percentages:boolean; zigzag:boolean; light:boolean }
export function mountWolfeOverlay(chart:IChartApi,candles:ISeriesApi<'Candlestick'>){
  let data:MoexCandle[]=[],patterns:WolfePattern[]=[],refresh:(()=>void)|undefined;
  const primitive:ISeriesPrimitive={attached(p){refresh=p.requestUpdate;},paneViews:()=>[{zOrder:()=>'top',renderer:()=>({draw(target){target.useMediaCoordinateSpace(({context:g,mediaSize:size})=>{
    const form=document.querySelector<HTMLElement>('#wolfe-settings');if(!form)return;
    const get=(name:string)=>form.querySelector<HTMLInputElement|HTMLSelectElement>(`[name="${name}"]`)!;
    const view:WolfeView={projection:(get('projection') as HTMLInputElement).checked,rrLevels:(get('rrLevels') as HTMLInputElement).checked,zones:(get('zones') as HTMLInputElement).checked,priceLabels:(get('priceLabels') as HTMLInputElement).checked,percentages:(get('percentages') as HTMLInputElement).checked,zigzag:(get('zigzag') as HTMLInputElement).checked,light:get('theme').value==='Light'};
    if(isHidden('indicators')||!(get('enabled') as HTMLInputElement).checked)return;
    const contextEnabled=(get('enableContextTags') as HTMLInputElement).checked;
    const shapeFilter=get('contextShape').value,beforeFilter=get('contextBefore').value,outcomeFilter=get('contextOutcome').value;
    const x=(index:number)=>chart.timeScale().timeToCoordinate(data[index]?.time as UTCTimestamp),y=(value:number)=>candles.priceToCoordinate(value);
    for(const p of patterns){if(contextEnabled&&(!p.context||shapeFilter!=='all'&&p.context.shape!==shapeFilter||beforeFilter!=='all'&&p.context.before!==beforeFilter||outcomeFilter!=='all'&&p.context.outcome!==outcomeFilter))continue;const points=p.points,coords=points.map(v=>({x:x(v.index),y:y(v.price)}));if(coords.some(v=>v.x===null||v.y===null))continue;
      const color=p.color;g.save();g.strokeStyle=color;g.fillStyle=color+'22';g.lineWidth=1.5;g.font='10px system-ui';
      const path=(items:{x:number|null;y:number|null}[])=>{g.beginPath();items.forEach((v,i)=>i?g.lineTo(v.x!,v.y!):g.moveTo(v.x!,v.y!));g.stroke();};
      if(view.zigzag)path(coords);
      const px=x(points[4].index),endX=x(Math.min(data.length-1,Math.ceil(p.closingEndBar))),entryY=y(p.entry),stopY=y(p.stop),targetY=y(p.target);
      if(view.zones&&px!==null&&endX!==null&&entryY!==null&&stopY!==null&&targetY!==null){g.fillStyle=color+'20';g.fillRect(px,Math.min(entryY,targetY),endX-px,Math.abs(targetY-entryY));g.fillStyle='#ef708320';g.fillRect(px,Math.min(entryY,stopY),endX-px,Math.abs(stopY-entryY));}
      if(view.projection){path([coords[0],coords[3],{x:endX,y:y(p.target)}]);g.setLineDash([4,3]);path([coords[1],coords[3],{x:endX,y:y(p.entry)}]);path([{x:px,y:y(p.stop)},{x:endX,y:stopY}]);g.setLineDash([]);}
      if(view.rrLevels&&entryY!==null&&stopY!==null){const risk=Math.abs(p.entry-p.stop),step=p.potentialRR>20?5:p.potentialRR>10?2:1;for(let r=1;r<p.potentialRR;r+=step){const level=p.direction==='Long'?p.entry+r*risk:p.entry-r*risk,ly=y(level);if(ly===null)continue;g.globalAlpha=.45;g.beginPath();g.moveTo(px!,ly);g.lineTo(endX!,ly);g.stroke();g.globalAlpha=1;if(view.priceLabels)g.fillText(r+'R '+level.toFixed(2),endX!+2,ly-2);}}
      if(view.priceLabels&&entryY!==null&&stopY!==null&&targetY!==null){g.fillStyle=color;g.fillText('EPA · '+p.status,Math.max(0,px??0),Math.max(10,(targetY+entryY)/2));g.fillText('Entry '+p.entry.toFixed(2),endX??0,entryY-3);g.fillText('SL '+p.stop.toFixed(2),endX??0,stopY-3);g.fillText('TP '+p.target.toFixed(2),endX??0,targetY-3);g.fillText('RR '+p.potentialRR.toFixed(2),Math.min(size.width-60,px??0),Math.max(12,entryY-10));}
      if(view.percentages&&entryY!==null&&targetY!==null){const percent=Math.abs(p.target-p.entry)/p.entry*100;g.fillText(percent.toFixed(2)+'%',px??0,Math.min(entryY,targetY)-3);}g.restore();
      if(contextEnabled&&p.context){const tagX=coords[4].x!,tagY=coords[4].y!;g.save();g.font='bold 10px system-ui';const width=g.measureText(p.context.tag).width+8;g.fillStyle='#101820dd';g.fillRect(tagX+5,tagY-17,width,15);g.fillStyle=color;g.fillText(p.context.tag,tagX+9,tagY-6);g.restore();}
    }
  });}})}]};candles.attachPrimitive(primitive);
  return {setData(bars:MoexCandle[],options:WolfeOptions,tick:number,light=false){data=bars;patterns=findWolfeWaves(bars,options,tick,light);refresh?.();},refresh(){refresh?.();}};
}
