import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { fairValueGaps, type FvgStats } from '../src/trading-intelligence/smc';
import { referenceFvg } from '../tests/helpers/fvg-reference';
import { stress } from '../tests/fixtures/smc-validation/fvg';

// bun scripts/benchmark-smc.ts [повторы, по умолчанию 3]
const repeats=Number(process.argv[2]??3);
if(!Number.isSafeInteger(repeats)||repeats<1)throw new RangeError('Invalid repeat count');
const median=(values:number[])=>{const sorted=values.slice().sort((a,b)=>a-b);return sorted[Math.floor(sorted.length/2)];};
console.log(JSON.stringify({runtime:Bun.version,cpu:cpus()[0]?.model,repeats,warmup:'500 bars, both algorithms',scenario:'synthetic OHLC staircase; flush terminates many zones on last bar'}));
referenceFvg(stress(500));fairValueGaps(stress(500));
for(const mode of ['staircase','flush','overlap'] as const){
 for(const count of [500,5000,50000]){
  const input=stress(count,mode),slowTimes:number[]=[],fastTimes:number[]=[];
  let fastStats:FvgStats={created:0,maxActive:0,visited:0},slowStats={...fastStats};
  for(let repeat=0;repeat<repeats;repeat++){
   let started=performance.now();
   const slow=referenceFvg(input,1,undefined,slowStats);
   slowTimes.push(performance.now()-started);
   started=performance.now();
   const fast=fairValueGaps(input,1,undefined,fastStats);
   fastTimes.push(performance.now()-started);
   // Сверка полной истории вне измеряемого интервала, хешируем каждую зону по порядку.
   const digest=(zones:typeof fast)=>{const hash=createHash('sha256');for(const zone of zones)hash.update(JSON.stringify(zone));return hash.digest('hex');};
   if(digest(slow)!==digest(fast))throw new Error(`Differential mismatch ${mode}/${count}/${repeat}`);
  }
  console.log(JSON.stringify({mode,count,repeats,referenceMedianMs:median(slowTimes),indexedMedianMs:median(fastTimes),
   created:fastStats.created,maxActive:fastStats.maxActive,referenceVisited:slowStats.visited,indexedVisited:fastStats.visited,equalHistory:true}));
 }
}
