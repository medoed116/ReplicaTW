import {test,expect} from 'bun:test';
import {referenceFvg} from './helpers/fvg-reference';
import {fairValueGaps,type SmcInput} from '../src/trading-intelligence/smc';
function input(rows:number[][]):SmcInput{return {symbol:'FVG-AUDIT',timeframe:'1m',version:'audit-1',tickSize:.1,asOf:rows.length*60,bars:rows.map(([open,high,low,close],i)=>({open,high,low,close,volume:1,time:i*60,closeTime:(i+1)*60,availableAt:(i+1)*60,closed:true}))};}
function mirror(a:SmcInput):SmcInput{return {...a,bars:a.bars.map(b=>({...b,open:-b.open,high:-b.low,low:-b.high,close:-b.close}))};}
for(const reflected of [false,true])for(const narrow of [false,true])test(`Независимая регрессия FVG full: mirror=${reflected}, narrow=${narrow}`,()=>{
 const a=narrow?input([[.8,1,.7,.9],[1.1,1.8,1.1,1.7],[1.5,2,1+5e-11,1.5],[1.5,2,1,1.5]]):input([[9,10,8,9],[11,13,11,12],[14,15,14,14.5],[14,15,10+1.5e-10,14],[14,15,10+.75e-10,14]]);
 const data=reflected?mirror(a):a, full=fairValueGaps(data,narrow?0:1), zone=full.find(z=>z.transitions[0].index===2)!;
 expect(zone.transitions.map(t=>[t.index,t.state])).toEqual(narrow?[[2,'active'],[3,'filled']]:[[2,'active'],[3,'partial'],[4,'filled']]);
 expect(zone.transitions.at(-1)!.depth).toBe(1);
 const far=reflected?-a.bars[0].high:a.bars[0].high;
 expect(reflected?zone.high:zone.low).toBe(far);
 const terminal=narrow?3:4;
 expect(zone.transitions.at(-1)).toEqual({index:terminal,confirmedAt:(terminal+1)*60,availableAt:(terminal+1)*60,state:'filled',depth:1,overlap:true,gap:false});
 for(let n=0;n<=data.bars.length;n++){
  const part=fairValueGaps({...data,bars:data.bars.slice(0,n)},narrow?0:1);
  expect(part).toEqual(referenceFvg({...data,bars:data.bars.slice(0,n)},narrow?0:1));
  expect(part).toEqual(full.filter(z=>z.transitions[0].index<n).map(z=>({...z,transitions:z.transitions.filter(t=>t.index<n)})));
 }
});
