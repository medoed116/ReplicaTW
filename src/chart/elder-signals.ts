import type { MoexCandle } from '../data/moex';

export type ElderStatus = 'STRONG BUY' | 'EARLY BUY' | 'STRONG SELL' | 'WAIT';
export type ElderOscillator = 'stochastic' | 'force';
export type ElderOutcome = 'tp' | 'sl' | 'in-progress' | 'not-activated';
export interface ElderSignal { status: ElderStatus; candleTime: number; entry?: number; stop?: number; }
export interface ElderHistoryEvent extends ElderSignal { index: number; side: 'buy' | 'sell'; outcome: ElderOutcome; }
export interface ElderHistory {
  events: ElderHistoryEvent[];
  screen1: 'BULL' | 'BEAR' | 'NEUTRAL';
  oscillatorValue?: number;
  ready: boolean;
  warmup: number;
}

const timeRatio = 5;
const stopLookback = 20;
const warmup = 26 * timeRatio + 9 * timeRatio;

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

function atIndex(candles: readonly MoexCandle[], series: ReturnType<typeof buildSeries>, oscillator: ElderOscillator, index: number): ElderSignal {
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
  if (bullish && longSetup && latest.close > prior.high) return { status: 'STRONG BUY', candleTime: latest.time, entry: prior.high, stop: low };
  if (bearish && shortSetup && latest.close < prior.low) return { status: 'STRONG SELL', candleTime: latest.time, entry: prior.low, stop: high };
  if (bullish && longTurning) return { status: 'EARLY BUY', candleTime: latest.time, entry: prior.high, stop: low };
  return fallback;
}

export function elderSignal(candles: readonly MoexCandle[], oscillator: ElderOscillator): ElderSignal {
  const index = candles.length - 2;
  if (index < 3 || candles.length < warmup) return { status: 'WAIT', candleTime: candles[index]?.time ?? 0 };
  return atIndex(candles, buildSeries(candles, oscillator), oscillator, index);
}

function outcome(candles: readonly MoexCandle[], index: number, side: 'buy' | 'sell', entry: number, stop: number): ElderOutcome {
  const risk = Math.abs(entry - stop);
  if (!risk) return 'not-activated';
  const target = side === 'buy' ? entry + 1.5 * risk : entry - 1.5 * risk;
  let active = false;
  for (let i = index + 1; i < candles.length - 1; i++) {
    const candle = candles[i];
    active ||= side === 'buy' ? candle.high >= entry : candle.low <= entry;
    if (!active) continue;
    // Если обе границы попали в диапазон одной свечи, считаем консервативно по SL.
    if (side === 'buy' ? candle.low <= stop : candle.high >= stop) return 'sl';
    if (side === 'buy' ? candle.high >= target : candle.low <= target) return 'tp';
  }
  return active ? 'in-progress' : 'not-activated';
}

export function elderHistory(candles: readonly MoexCandle[], oscillator: ElderOscillator, limit = 30): ElderHistory {
  const lastClosed = candles.length - 2;
  const empty: ElderHistory = { events: [], screen1: 'NEUTRAL', ready: lastClosed >= warmup, warmup };
  if (lastClosed < 0) return empty;
  const series = buildSeries(candles, oscillator);
  const currentValue = series.oscillator[lastClosed];
  if (!empty.ready || lastClosed < warmup) return { ...empty, oscillatorValue: currentValue };
  const screen1 = series.fastEma[lastClosed] > series.slowEma[lastClosed] ? 'BULL'
    : series.fastEma[lastClosed] < series.slowEma[lastClosed] ? 'BEAR' : 'NEUTRAL';
  const candidates: { signal: ElderSignal; index: number }[] = [];
  let previous: ElderStatus = 'WAIT';
  for (let i = warmup; i <= lastClosed; i++) {
    const signal = atIndex(candles, series, oscillator, i);
    const found = signal.status === 'STRONG BUY' || signal.status === 'EARLY BUY' || signal.status === 'STRONG SELL';
    const priorFound = previous === 'STRONG BUY' || previous === 'EARLY BUY' || previous === 'STRONG SELL';
    if (found && (!priorFound || previous !== signal.status)) candidates.push({ signal, index: i });
    previous = signal.status;
  }
  const events = candidates.slice(-limit).map(({ signal, index }) => {
    const side: 'buy' | 'sell' = signal.status === 'STRONG SELL' ? 'sell' : 'buy';
    const entry = side === 'buy' ? candles[index].high : candles[index].low;
    return { ...signal, entry, index, side, outcome: outcome(candles, index, side, entry, signal.stop!) };
  });
  return { events, screen1, oscillatorValue: currentValue, ready: true, warmup };
}
