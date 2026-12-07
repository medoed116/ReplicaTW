import type { MoexCandle } from '../data/moex';

export const rules = {
  Gartley:   { ab: [.618,.618], ad: [.786,.786], cd: [1.272,1.618] },
  Bat:       { ab: [.382,.5], ad: [.886,.886], cd: [1.618,2.618] },
  Butterfly: { ab: [.786,.786], ad: [1.272,1.618], cd: [1.618,2.618] },
  Crab:      { ab: [.382,.618], ad: [1.618,1.618], cd: [2.24,3.618] },
} as const;
export type Model = keyof typeof rules;
export interface Pivot { time: number; price: number; high: boolean; confirmedAt: number }
export interface Pattern {
  id: string; name: Model; bull: boolean; points: Pivot[]; low: number; high: number;
  d: number; sl: number; tp1: number; tp2: number; depth: number; touch?: number;
  status: 'forming' | 'in_prz' | 'completed' | 'invalidated';
}

// Последний бар может меняться. Равное плато закрепляем за первой вершиной.
export function pivots(bars: readonly MoexCandle[], depth: number): Pivot[] {
  const result: Pivot[] = [];
  if (!Number.isInteger(depth) || depth < 1) return result;
  for (let i = depth; i + depth + 1 < bars.length; i++) {
    const b = bars[i];
    let high = true, low = true;
    for (let j = i-depth; j <= i+depth && (high || low); j++) {
      if (j === i) continue;
      high &&= j < i ? b.high > bars[j].high : b.high >= bars[j].high;
      low &&= j < i ? b.low < bars[j].low : b.low <= bars[j].low;
    }
    if (high === low || result.at(-1)?.high === high) continue;
    result.push({ time:b.time, price:high ? b.high : b.low, high, confirmedAt:bars[i+depth+1].time });
  }
  return result;
}

export function project(points: Pivot[], name: Model, tick: number, depth: number,
  tolerance = .04, bufferTicks = 1, basis: 'CD'|'AD' = 'CD'): Pattern | undefined {
  const [x,a,b,c] = points.map(p => p.price);
  const sign = points[0].high ? -1 : 1;
  const xa = (a-x)*sign, ab = (a-b)*sign, bc = (c-b)*sign;
  const rule = rules[name];
  if (!(tick > 0 && xa > ab && ab > bc && bc > 0)) return;
  const within = (ratio: number, min: number, max: number) => ratio >= min-tolerance && ratio <= max+tolerance;
  if (!within(ab/xa,rule.ab[0],rule.ab[1]) || !within(bc/ab,.382,.886)) return;
  // Пересекаем обе проекции в координатах, возрастающих от X к A.
  const lower = Math.max(sign*a-xa*(rule.ad[1]+tolerance), sign*c-bc*(rule.cd[1]+tolerance));
  const upper = Math.min(sign*a-xa*(rule.ad[0]-tolerance), sign*c-bc*(rule.cd[0]-tolerance));
  const lo = Math.ceil(lower/tick-1e-9)*tick, hi = Math.floor(upper/tick+1e-9)*tick;
  if (!(lo <= hi && hi < sign*b && (rule.ad[0]<1 ? lo > sign*x : hi < sign*x))) return;
  const round = (value:number) => Number((Math.round(value/tick)*tick).toPrecision(12));
  const d = round((lo+hi)/2);
  const span = sign*(basis === 'CD' ? c : a)-d;
  const tp1 = round(d+.382*span), tp2 = round(d+.618*span);
  if (!(tp1 > hi && tp2 > tp1)) return;
  return {id:[name,...points.map(p=>p.time),sign].join('/'), name,bull:sign===1,points,depth,
    low:round(sign===1?lo:-hi),high:round(sign===1?hi:-lo),d:sign*d,
    sl:sign*round(lo-bufferTicks*tick),tp1:sign*tp1,tp2:sign*tp2,status:'forming'};
}

export function advance(p: Pattern, bar: MoexCandle) {
  if (p.status === 'completed' || p.status === 'invalidated') return;
  if (p.bull ? bar.low <= p.sl : bar.high >= p.sl) { p.status='invalidated'; return; }
  if (p.touch === undefined) {
    if (bar.low <= p.high && bar.high >= p.low) { p.touch=bar.time; p.status='in_prz'; }
  } else if (bar.time > p.touch && (p.bull ? bar.high >= p.tp1 : bar.low <= p.tp1)) {
    p.status='completed';
  }
}

export const defaults = {minDepth:5,maxDepth:30,step:5,tolerance:.04,bufferTicks:1,basis:'CD' as 'CD'|'AD'};
export function detect(bars: readonly MoexCandle[], tick:number, config=defaults): Pattern[] {
  const found = new Map<string,Pattern>();
  const neighbours = new Map<string, Pattern[]>();
  const indices = new Map(bars.map((bar,i)=>[bar.time,i]));
  for (let depth=config.minDepth; depth<=config.maxDepth && config.step>0; depth+=config.step) {
    const swing=pivots(bars,depth);
    for (let end=3;end<swing.length;end++) {
      const points=swing.slice(end-3,end+1);
      for (const name of Object.keys(rules) as Model[]) {
        const p=project(points,name,tick,depth,config.tolerance,config.bufferTicks,config.basis);
        if (!p || found.has(p.id)) continue;
        const cIndex = indices.get(points[3].time)!;
        const groupKey = (index:number) => name+'/'+p.bull+'/'+index;
        let duplicate = false;
        for (let j=cIndex-1;j<=cIndex+1 && !duplicate;j++) {
          duplicate = neighbours.get(groupKey(j))?.some(other => other.depth !== depth &&
            points.every((point,k)=>Math.abs(indices.get(point.time)!-indices.get(other.points[k].time)!)<=1 &&
              Math.abs(point.price-other.points[k].price)<=tick)) ?? false;
        }
        if (duplicate) continue;
        const group = neighbours.get(groupKey(cIndex)) ?? [];
        group.push(p);
        neighbours.set(groupKey(cIndex),group);
        for (let i=indices.get(points[3].confirmedAt)!; i<bars.length; i++) {
          advance(p,bars[i]);
          if (p.status==='completed' || p.status==='invalidated') break;
        }
        found.set(p.id,p);
      }
    }
  }
  return [...found.values()].sort((a,b)=>b.points[3].confirmedAt-a.points[3].confirmedAt);
}
