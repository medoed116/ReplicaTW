import {defaultDisplacement} from '../trading-intelligence/smc/displacement';
import type {Adapter} from '../trading-intelligence/workers/adapters';
/** Значения вычислителя берутся из ядра; пользовательские сохранённые параметры не переписываются. */
export function smcDefaultParameters(a:Adapter){
 const pivot={left:2,right:2,scale:'swing',equalPolicy:'reject'};
 return a==='pivots'?pivot:a==='structure'?{pivot}:a==='displacement'?{...defaultDisplacement}:a==='fvg'?{minTicks:1}:{};
}
