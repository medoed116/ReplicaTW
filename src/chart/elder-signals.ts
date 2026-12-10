import type { MoexCandle } from '../data/moex';

export type ElderStatus = 'STRONG BUY' | 'EARLY BUY' | 'STRONG SELL' | 'WAIT';
export type ElderOscillator = 'stochastic' | 'force';
export type ElderOutcome = 'tp' | 'sl' | 'in-progress' | 'not-activated';
export interface ElderSignal { status: ElderStatus; candleTime: number; entry?: number; stop?: number; }
export interface ElderScanSignal extends ElderSignal { historical:boolean; flatFiltered:boolean; ready:boolean; warmup:number }
export interface ElderHistoryEvent extends ElderSignal { index: number; side: 'buy' | 'sell'; outcome: ElderOutcome; maxR?: number; }
export interface ElderHistory {
  events: ElderHistoryEvent[];
  screen1: 'BULL' | 'BEAR' | 'NEUTRAL';
  oscillatorValue?: number;
  ready: boolean;
  warmup: number;
  flatFiltered: boolean;
}

const timeRatio = 5;
const stopLookback = 20;
export const elderWarmupBars = 26 * timeRatio + 9 * timeRatio;
const warmup = elderWarmupBars;

function ema(values: number[], period: number): number[] {
  if (!values.length) return [];
  const result = Array<number>(values.length);
  const alpha = 2 / (period + 1);
  result[0] = values[0];
  for (let index = 1; index < values.length; index++) result[index] = result[index - 1] + alpha * (values[index] - result[index - 1]);
  return result;
}

function stochastic(candles: readonly MoexCandle[]): { k: number[]; d: number[] } {
  const raw = candles.map((candle, index) => {
    let low = Infinity, high = -Infinity;
    for (let i = Math.max(0, index - 4); i <= index; i++) { low = Math.min(low, candles[i].low); high = Math.max(high, candles[i].high); }
    return high === low ? 50 : (candle.close - low) / (high - low) * 100;
  });
  const d = raw.map((_, index) => {
    const from = Math.max(0, index - 2);
    return (raw[from] + (from < index ? raw[from + 1] : 0) + (from + 1 < index ? raw[index] : 0)) / (index - from + 1);
  });
  return { k: raw, d };
}

function forceIndex(candles: readonly MoexCandle[]): number[] {
  const raw = candles.map((candle, index) => index === 0 ? 0 : (candle.close - candles[index - 1].close) * candle.volume);
  return ema(raw, 2);
}

function buildSeries(candles: readonly MoexCandle[], oscillator: ElderOscillator) {
  const closes = candles.map(candle => candle.close);
  const fastEma = ema(closes, 13 * timeRatio), slowEma = ema(closes, 26 * timeRatio);
  const macdFast = ema(closes, 12 * timeRatio), macdSlow = ema(closes, 26 * timeRatio);
  const macd = macdFast.map((value, index) => value - macdSlow[index]);
  const signal = ema(macd, 9 * timeRatio);
  const stoch = oscillator === 'stochastic' ? stochastic(candles) : undefined;
  return { fastEma, slowEma, macd, signal, oscillator: stoch?.k ?? forceIndex(candles), stochasticSignal: stoch?.d };
}

function isFlat(candles: readonly MoexCandle[], series: ReturnType<typeof buildSeries>, index: number): boolean {
  const from = Math.max(1, index - 13);
  let range = 0, count = 0;
  for (let i = from; i <= index; i++) {
    const candle = candles[i], previousClose = candles[i - 1].close;
    range += Math.max(candle.high - candle.low, Math.abs(candle.high - previousClose), Math.abs(candle.low - previousClose));
    count++;
  }
  const atr = count ? range / count : 0;
  if (!atr) return true;
  const slope = Math.abs(series.slowEma[index] - series.slowEma[Math.max(0, index - 5)]) / atr;
  const histogram = Math.abs(series.macd[index] - series.signal[index]) / atr;
  return slope < 0.08 && histogram < 0.04;
}

function atIndex(candles: readonly MoexCandle[], series: ReturnType<typeof buildSeries>, oscillator: ElderOscillator, index: number, filterFlat: boolean): ElderSignal {
  const latest = candles[index], prior = candles[index - 1];
  const fallback: ElderSignal = { status: 'WAIT', candleTime: latest?.time ?? 0 };
  if (!latest || !prior || index < warmup) return fallback;
  const histogram = series.macd[index] - series.signal[index];
  const bullish = series.fastEma[index] > series.slowEma[index] && (histogram > 0 || series.macd[index] > series.macd[index - 1]);
  const bearish = series.fastEma[index] < series.slowEma[index] && (histogram < 0 || series.macd[index] < series.macd[index - 1]);
  const value = series.oscillator[index], previous = series.oscillator[index - 1], before = series.oscillator[index - 2];
  const line = series.stochasticSignal?.[index] ?? 0;
  const longSetup = oscillator === 'stochastic' ? previous < 20 && value > 20 && value > line : previous <= 0 && value > 0;
  const shortSetup = oscillator === 'stochastic' ? previous > 80 && value < 80 && value < line : previous >= 0 && value < 0;
  const longTurning = oscillator === 'stochastic' ? value < 20 && value > previous && previous >= before : value <= 0 && value > previous;
  const from = Math.max(0, index - stopLookback + 1);
  let low = Infinity, high = -Infinity;
  for (let i = from; i <= index; i++) { low = Math.min(low, candles[i].low); high = Math.max(high, candles[i].high); }
  let signal = fallback;
  if (bullish && longSetup && latest.close > prior.high) signal = { status: 'STRONG BUY', candleTime: latest.time, entry: prior.high, stop: low };
  else if (bearish && shortSetup && latest.close < prior.low) signal = { status: 'STRONG SELL', candleTime: latest.time, entry: prior.low, stop: high };
  else if (bullish && longTurning) signal = { status: 'EARLY BUY', candleTime: latest.time, entry: prior.high, stop: low };
  return filterFlat && signal.status !== 'WAIT' && isFlat(candles, series, index) ? fallback : signal;
}

export function elderSignal(candles: readonly MoexCandle[], oscillator: ElderOscillator, filterFlat = false): ElderSignal {
  const index = candles.length - 2;
  if (index < 3 || candles.length < warmup) return { status: 'WAIT', candleTime: candles[index]?.time ?? 0 };
  return atIndex(candles, buildSeries(candles, oscillator), oscillator, index, filterFlat);
}

function outcome(candles: readonly MoexCandle[], index: number, side: 'buy' | 'sell', entry: number, stop: number): { outcome: ElderOutcome; maxR?: number } {
  const risk = Math.abs(entry - stop);
  if (!risk) return { outcome: 'not-activated' };
  const target = side === 'buy' ? entry + 1.5 * risk : entry - 1.5 * risk;
  let active = false;
  let targetReached = false;
  let maxR = 0;
  for (let i = index + 1; i < candles.length - 1; i++) {
    const candle = candles[i];
    active ||= side === 'buy' ? candle.high >= entry : candle.low <= entry;
    if (!active) continue;
    maxR = Math.max(maxR, side === 'buy' ? (candle.high - entry) / risk : (entry - candle.low) / risk);
    // Если обе границы попали в диапазон одной свечи, считаем консервативно по SL.
    if (side === 'buy' ? candle.low <= stop : candle.high >= stop) return { outcome: targetReached ? 'tp' : 'sl', maxR };
    if (side === 'buy' ? candle.high >= target : candle.low <= target) targetReached = true;
  }
  return active ? { outcome: targetReached ? 'tp' : 'in-progress', maxR } : { outcome: 'not-activated' };
}

export function elderHistory(candles: readonly MoexCandle[], oscillator: ElderOscillator, limit = 30, filterFlat = true): ElderHistory {
  const lastClosed = candles.length - 2;
  const empty: ElderHistory = { events: [], screen1: 'NEUTRAL', ready: lastClosed >= warmup, warmup, flatFiltered: false };
  if (lastClosed < 0) return empty;
  const series = buildSeries(candles, oscillator);
  const currentValue = series.oscillator[lastClosed];
  const rawCurrent = lastClosed >= warmup ? atIndex(candles, series, oscillator, lastClosed, false) : undefined;
  const filteredCurrent = lastClosed >= warmup && filterFlat ? atIndex(candles, series, oscillator, lastClosed, true) : undefined;
  const flatFiltered = Boolean(rawCurrent && rawCurrent.status !== 'WAIT' && filteredCurrent?.status === 'WAIT');
  if (!empty.ready || lastClosed < warmup) return { ...empty, oscillatorValue: currentValue };
  const screen1 = series.fastEma[lastClosed] > series.slowEma[lastClosed] ? 'BULL'
    : series.fastEma[lastClosed] < series.slowEma[lastClosed] ? 'BEAR' : 'NEUTRAL';
  const candidates: { signal: ElderSignal; index: number }[] = [];
  let previous: ElderStatus = 'WAIT';
  for (let i = warmup; i <= lastClosed; i++) {
    const signal = atIndex(candles, series, oscillator, i, filterFlat);
    const found = signal.status === 'STRONG BUY' || signal.status === 'EARLY BUY' || signal.status === 'STRONG SELL';
    const priorFound = previous === 'STRONG BUY' || previous === 'EARLY BUY' || previous === 'STRONG SELL';
    if (found && (!priorFound || previous !== signal.status)) candidates.push({ signal, index: i });
    previous = signal.status;
  }
  const events = candidates.slice(-limit).map(({ signal, index }) => {
    const side: 'buy' | 'sell' = signal.status === 'STRONG SELL' ? 'sell' : 'buy';
    const entry = side === 'buy' ? candles[index].high : candles[index].low;
    return { ...signal, entry, index, side, ...outcome(candles, index, side, entry, signal.stop!) };
  });
  return { events, screen1, oscillatorValue: currentValue, ready: true, warmup, flatFiltered };
}

/** Scanner view: prefer the latest closed bar, then fall back to the newest signal in its loaded history. */
export function elderScanSignal(candles:readonly MoexCandle[],oscillator:ElderOscillator,filterFlat=true):ElderScanSignal {
  const history=elderHistory(candles,oscillator,30,filterFlat),latest=elderSignal(candles,oscillator,filterFlat);
  const prior=latest.status==='WAIT'?history.events.at(-1):undefined;
  return {status:prior?.status??latest.status,candleTime:prior?.candleTime??latest.candleTime,entry:prior?.entry??latest.entry,stop:prior?.stop??latest.stop,historical:Boolean(prior),flatFiltered:history.flatFiltered,ready:history.ready,warmup:history.warmup};
}
