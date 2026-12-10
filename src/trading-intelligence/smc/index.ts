import type { MoexCandle } from '../../data/moex';
import { atr } from '../math';

export interface SmcBar extends MoexCandle {
  closeTime: number;
  closed: boolean;
  availableAt: number;
}
export interface SmcInput {
  symbol: string;
  timeframe: string;
  tickSize: number;
  version: string;
  asOf: number;
  bars: readonly SmcBar[];
}
export interface PivotOptions { left: number; right: number; scale: 'internal' | 'swing'; equalPolicy: 'reject' }
export interface Pivot {
  id: string; kind: 'high' | 'low'; price: number; index: number; time: number;
  confirmedAt?: number; availableAt: number; status: 'preliminary' | 'confirmed'; options: PivotOptions;
}
export interface StructureEvent {
  id: string; kind: 'HH' | 'HL' | 'LH' | 'LL' | 'EH' | 'EL' | 'BOS' | 'CHoCH';
  direction: 'bullish' | 'bearish' | 'neutral'; index: number; availableAt: number; price: number; pivotId: string;
}
export interface DisplacementOptions { period: number; bodyRatio: number; atrMultiple: number }
export interface Impulse { id: string; index: number; availableAt: number; direction: 'bullish' | 'bearish'; baselineAtr: number }
export interface FvgTransition { index: number; availableAt: number; state: 'active' | 'touched' | 'partial' | 'filled' | 'invalidated'; depth: number; gap: boolean }
export interface FvgZone { id: string; direction: 'bullish' | 'bearish'; low: number; high: number; midpoint: number; createdAt: number; confirmedAt: number; transitions: FvgTransition[] }

function identity(input: SmcInput, key: string): string {
  return `${input.symbol}/${input.timeframe}/${input.version}/${key}`;
}
function positiveInteger(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('Expected positive integer');
}
export function validateInput(input: SmcInput): void {
  if (!input.symbol || !input.timeframe || !input.version || !Number.isFinite(input.asOf) || !Number.isFinite(input.tickSize) || input.tickSize <= 0) throw new RangeError('Invalid metadata');
  input.bars.forEach((bar, index) => {
    if (![bar.time,bar.closeTime,bar.availableAt,bar.open,bar.high,bar.low,bar.close,bar.volume].every(Number.isFinite)
      || typeof bar.closed !== 'boolean' || bar.closeTime <= bar.time || bar.availableAt < bar.time
      || (bar.closed && bar.availableAt < bar.closeTime) || bar.volume < 0
      || bar.high < Math.max(bar.open,bar.close,bar.low) || bar.low > Math.min(bar.open,bar.close,bar.high)
      || (index > 0 && (bar.time <= input.bars[index-1].time || bar.time < input.bars[index-1].closeTime || bar.availableAt < input.bars[index-1].availableAt))) throw new RangeError(`Invalid bar ${index}`);
  });
}
function available(input: SmcInput, bar: SmcBar): boolean { return bar.closed && bar.closeTime <= input.asOf && bar.availableAt <= input.asOf; }
function epsilon(input: SmcInput, price: number): number { return Math.max(input.tickSize * 1e-9, Math.abs(price) * Number.EPSILON * 8); }

export function pivots(input: SmcInput, options: PivotOptions): Pivot[] {
  validateInput(input); positiveInteger(options.left); positiveInteger(options.right);
  if (options.equalPolicy !== 'reject') throw new RangeError('Only strict rejection of equal pivots is supported');
  const result: Pivot[] = [];
  for (let i=options.left;i<input.bars.length;i++) {
    const center=input.bars[i];
    if (center.availableAt > input.asOf || center.time > input.asOf) continue;
    for (const kind of ['high','low'] as const) {
      const beats=(other: SmcBar)=>kind==='high' ? center.high > other.high : center.low < other.low;
      if (!input.bars.slice(i-options.left,i).every(beats)) continue;
      const right=input.bars.slice(i+1,i+1+options.right);
      if (!right.filter(bar=>bar.availableAt<=input.asOf).every(beats)) continue;
      const window=input.bars.slice(i-options.left,i+1+options.right);
      const confirmed=right.length===options.right && window.every(bar=>available(input,bar));
      result.push({id:identity(input,`${options.scale}/${options.left}/${options.right}/${kind}/${center.time}`),kind,price:center[kind],index:i,time:center.time,
        confirmedAt:confirmed ? right.at(-1)!.closeTime : undefined,
        availableAt:Math.max(...window.filter(bar=>bar.availableAt<=input.asOf).map(bar=>bar.availableAt)),status:confirmed?'confirmed':'preliminary',options:{...options}});
    }
  }
  return result;
}

export function structure(input: SmcInput, options: PivotOptions, toleranceTicks=1) {
  if (!Number.isFinite(toleranceTicks) || toleranceTicks<0) throw new RangeError('Invalid tolerance');
  const confirmed=pivots(input,options).filter(p=>p.status==='confirmed').sort((a,b)=>a.availableAt-b.availableAt||a.index-b.index);
  const events: StructureEvent[]=[];
  let high: Pivot|undefined,low: Pivot|undefined, protectedHigh: Pivot|undefined, protectedLow: Pivot|undefined;
  let highLabel='',lowLabel='', trend: 'bullish'|'bearish'|'unknown'='unknown',cursor=0;
  const broken=new Set<string>();
  input.bars.forEach((bar,index)=>{
    if (!available(input,bar)) return;
    while(cursor<confirmed.length && confirmed[cursor].availableAt<=bar.availableAt){
      const pivot=confirmed[cursor++], previous=pivot.kind==='high'?high:low;
      if(previous){
        const delta=pivot.price-previous.price,tol=toleranceTicks*input.tickSize+epsilon(input,pivot.price);
        const kind=pivot.kind==='high'?(Math.abs(delta)<=tol?'EH':delta>0?'HH':'LH'):(Math.abs(delta)<=tol?'EL':delta>0?'HL':'LL');
        events.push({id:`${pivot.id}/${kind}`,kind,direction:'neutral',index,availableAt:bar.availableAt,price:pivot.price,pivotId:pivot.id});
        if(pivot.kind==='high') highLabel=kind; else lowLabel=kind;
      }
      if(pivot.kind==='high')high=pivot;else low=pivot;
      if(trend==='unknown' && highLabel==='HH' && lowLabel==='HL')trend='bullish';
      if(trend==='unknown' && highLabel==='LH' && lowLabel==='LL')trend='bearish';
    }
    for(const direction of ['bullish','bearish'] as const){
      const pivot=direction==='bullish'?high:low;
      if(!pivot || broken.has(pivot.id))continue;
      const distance=direction==='bullish'?bar.close-pivot.price:pivot.price-bar.close;
      if(distance<=toleranceTicks*input.tickSize+epsilon(input,pivot.price))continue;
      broken.add(pivot.id);
      if(trend==='unknown')continue;
      const kind=direction===trend?'BOS':'CHoCH';
      events.push({id:`${pivot.id}/${kind}`,kind,direction,index,availableAt:bar.availableAt,price:pivot.price,pivotId:pivot.id});
      trend=direction;
      if(direction==='bullish') protectedLow=low;else protectedHigh=high;
    }
  });
  return {events,trend,protectedHigh,protectedLow};
}

export function displacement(input: SmcInput, options: DisplacementOptions={period:14,bodyRatio:.7,atrMultiple:1.5}): Impulse[] {
  validateInput(input);positiveInteger(options.period);
  if(!Number.isFinite(options.bodyRatio)||options.bodyRatio<0||options.bodyRatio>1||!Number.isFinite(options.atrMultiple)||options.atrMultiple<=0)throw new RangeError('Invalid impulse options');
  const result: Impulse[]=[];
  const closed=input.bars.filter(bar=>available(input,bar));
  const ranges=atr(closed,options.period), byTime=new Map(ranges.map(p=>[p.time,p.value]));
  input.bars.forEach((bar,index)=>{
    if(!available(input,bar)||index===0)return;
    const previous=input.bars[index-1];
    if(!available(input,previous))return;
    const baseline=byTime.get(previous.time),range=bar.high-bar.low,body=Math.abs(bar.close-bar.open);
    if(!baseline||range<=0||body===0||body/range<options.bodyRatio||range<baseline*options.atrMultiple)return;
    result.push({id:identity(input,`displacement/${bar.time}`),index,availableAt:bar.availableAt,direction:bar.close>bar.open?'bullish':'bearish',baselineAtr:baseline});
  });return result;
}

export function fairValueGaps(input: SmcInput, minTicks=1, impulseOptions?: DisplacementOptions): FvgZone[] {
  validateInput(input);
  if(!Number.isFinite(minTicks)||minTicks<0)throw new RangeError('Invalid minimum width');
  const impulses=new Set(impulseOptions?displacement(input,impulseOptions).map(e=>e.index):[]);
  const zones: FvgZone[]=[],active: FvgZone[]=[];
  input.bars.forEach((bar,index)=>{
    if(!available(input,bar))return;
    for(let n=active.length-1;n>=0;n--){
      const zone=active[n],bull=zone.direction==='bullish',prev=zone.transitions.at(-1)!;
      const overlap=bar.low<=zone.high && bar.high>=zone.low;
      const gap=!overlap && (bull?bar.high<zone.low:bar.low>zone.high);
      const depth=Math.max(prev.depth,Math.min(1,Math.max(0,bull?(zone.high-bar.low)/(zone.high-zone.low):(bar.high-zone.low)/(zone.high-zone.low))));
      const invalid=bull?bar.close<zone.low:bar.close>zone.high;
      const state=invalid?'invalidated':depth===1?'filled':depth>0?'partial':overlap?'touched':prev.state;
      if(state!==prev.state||depth!==prev.depth)zone.transitions.push({index,availableAt:bar.availableAt,state,depth,gap});
      if(state==='invalidated'||state==='filled')active.splice(n,1);
    }
    if(index<2||!input.bars.slice(index-2,index+1).every(b=>available(input,b))||impulseOptions&&!impulses.has(index-1))return;
    const first=input.bars[index-2],bull=bar.low>first.high,bear=bar.high<first.low;
    if(!bull&&!bear)return;
    const low=bull?first.high:bar.high,high=bull?bar.low:first.low;
    if(high-low+epsilon(input,high)<minTicks*input.tickSize)return;
    const direction=bull?'bullish':'bearish';
    const zone:FvgZone={id:identity(input,`fvg/${direction}/${bar.time}`),direction,low,high,midpoint:(low+high)/2,createdAt:bar.time,confirmedAt:bar.availableAt,transitions:[{index,availableAt:bar.availableAt,state:'active',depth:0,gap:false}]};
    zones.push(zone);active.push(zone);
  });return zones;
}
