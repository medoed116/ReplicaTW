import type { SmcInput } from '../../../src/trading-intelligence/smc';
export function ohlc(rows: readonly (readonly number[])[]): SmcInput {
  return {symbol:'SYNTH',timeframe:'1m',version:'fixture-1',tickSize:.1,asOf:rows.length*60,
    bars:rows.map(([open,high,low,close],index)=>({open,high,low,close,volume:1,time:index*60,closeTime:(index+1)*60,closed:true,availableAt:(index+1)*60}))};
}
export const bullLife = ohlc([[9,10,8,9],[10,13,9,12],[12,14,12,13],[12,13,12,12],[11,12,11,11],[11,12,11,11],[10,11,10,10]]);
export const lifecycle = [
  [2,'active',0,false,false], [3,'touched',0,true,false], [4,'partial',.5,true,false], [6,'filled',1,true,false],
] as const;
export function mirror(input:SmcInput):SmcInput {
  return {...input,bars:input.bars.map(b=>({...b,open:-b.open,close:-b.close,high:-b.low,low:-b.high}))};
}
/** Монотонная лестница создаёт O(n) незавершённых FVG без последующих касаний. */
export function stress(count:number, mode:'staircase'|'flush'|'overlap'='staircase'):SmcInput {
  const rows:number[][]=[];
  for(let i=0;i<count;i++){
    const base=mode==='overlap'?100+(i%4)*4:100+i*2;
    rows.push([base,base+1,base,base+1]);
  }
  if(mode==='flush'&&count>0)rows[count-1]=[1,2,0,1];
  return ohlc(rows);
}
