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
  d: number; sl: number; tp1: number; tp2: number; depth: number; touch?: number; endedAt?: number;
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

// Возвращаем false для несостоявшейся структуры: в историю она не попадает.
export function advance(p: Pattern, bar: MoexCandle): boolean {
  if (p.endedAt !== undefined) return true;
  const brokeC = p.bull ? bar.high > p.points[3].price : bar.low < p.points[3].price;
  const stopped = p.bull ? bar.low <= p.sl : bar.high >= p.sl;
  if (p.touch === undefined) {
    if (brokeC) return false;
    if (bar.low > p.high || bar.high < p.low) return !stopped;
    p.touch = bar.time;
    p.status = 'in_prz';
  }
  // По OHLC порядок внутри бара неизвестен. При конфликте первым учитываем SL,
  // а достижение цели подтверждаем только баром, следующим за касанием.
  if (stopped) p.status = 'invalidated';
  else if (bar.time > p.touch && (p.bull ? bar.high >= p.tp2 : bar.low <= p.tp2)) p.status = 'completed';
  else return !brokeC;
  p.endedAt = bar.time;
  return true;
}

function ratioError(p: Pattern, observedD: number): number {
  const [x,a,b,c] = p.points.map(point => point.price);
  const rule = rules[p.name];
  // Для диапазона любой коэффициент внутри него соответствует правилу.
  const distance = (value:number, [min,max]:readonly [number,number]) =>
    Math.max(0, min-Math.abs(value), Math.abs(value)-max);
  return distance((b-a)/(a-x),rule.ab) + distance((c-b)/(b-a),[.382,.886])
    + distance((observedD-c)/(c-b),rule.cd) + distance((observedD-a)/(a-x),rule.ad);
}

export const historyLimit = 25;
export const defaults = {minDepth:5,maxDepth:30,step:5,tolerance:.04,bufferTicks:1,basis:'CD' as 'CD'|'AD'};
export function detect(bars: readonly MoexCandle[], tick:number, config=defaults,
  include:(p:Pattern)=>boolean = ()=>true): Pattern[] {
  const winners = new Map<boolean,{pattern:Pattern; error:number}>();
  const history = new Map<string,Pattern>();
  const indices = new Map(bars.map((bar,i)=>[bar.time,i]));
  for (let depth=config.minDepth; depth<=config.maxDepth && config.step>0; depth+=config.step) {
    const swing=pivots(bars,depth);
    for (let end=3;end<swing.length;end++) {
      const points=swing.slice(end-3,end+1);
      const [x,a,,c] = points.map(point=>indices.get(point.time)!);
      const deadline = c + Math.min(40, 2.5*(a-x));
      const nextConfirmation = swing[end+1]?.confirmedAt ?? Infinity;
      for (const name of Object.keys(rules) as Model[]) {
        const p=project(points,name,tick,depth,config.tolerance,config.bufferTicks,config.basis);
        if (!p) continue;
        let observedD = points[3].price;
        let valid = true;
        for (let i=c+1; i<bars.length; i++) {
          const bar = bars[i];
          if (p.touch === undefined) {
            if (i > deadline || bar.time >= nextConfirmation) { valid = false; break; }
            observedD = p.bull ? Math.min(observedD,bar.low) : Math.max(observedD,bar.high);
          }
          valid = advance(p,bar);
          if (!valid || p.endedAt !== undefined) break;
        }
        if (!valid || !include(p)) continue;
        if (p.endedAt !== undefined) {
          history.set(p.id,p);
          continue;
        }
        const error = ratioError(p,observedD);
        const last = winners.get(p.bull);
        if (!last || (p.status !== last.pattern.status ? p.status === 'in_prz' :
          error < last.error || (error === last.error && points[3].time > last.pattern.points[3].time))) {
          winners.set(p.bull,{pattern:p,error});
        }
      }
    }
  }
  const recent = [...history.values()].sort((a,b)=>b.endedAt!-a.endedAt!).slice(0,historyLimit);
  return [...Array.from(winners.values(),winner=>winner.pattern), ...recent];
}
