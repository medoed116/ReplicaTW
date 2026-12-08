import type { MoexCandle } from '../data/moex';

export type ElderStatus = 'STRONG BUY' | 'EARLY BUY' | 'STRONG SELL' | 'WAIT';
export type ElderOscillator = 'stochastic' | 'force';
export interface ElderSignal {
  status: ElderStatus;
  candleTime: number;
  entry?: number;
  stop?: number;
}

const timeRatio = 5;
const stopLookback = 20;

function ema(values: number[], period: number): number[] {
  if (!values.length) return [];
  const result = Array<number>(values.length);
  const alpha = 2 / (period + 1);
  result[0] = values[0];
  for (let index = 1; index < values.length; index++) {
    result[index] = result[index - 1] + alpha * (values[index] - result[index - 1]);
  }
  return result;
}

function stochastic(candles: readonly MoexCandle[]): { k: number[]; d: number[] } {
  const raw = candles.map((candle, index) => {
    const sample = candles.slice(Math.max(0, index - 4), index + 1);
    const low = Math.min(...sample.map(item => item.low));
    const high = Math.max(...sample.map(item => item.high));
    return high === low ? 50 : (candle.close - low) / (high - low) * 100;
  });
  const d = raw.map((_, index) => {
    const from = Math.max(0, index - 2);
    return raw.slice(from, index + 1).reduce((sum, value) => sum + value, 0) / (index - from + 1);
  });
  return { k: raw, d };
}

function forceIndex(candles: readonly MoexCandle[]): number[] {
  const raw = candles.map((candle, index) => index === 0 ? 0 :
    (candle.close - candles[index - 1].close) * candle.volume);
  return ema(raw, 2);
}

export function elderSignal(candles: readonly MoexCandle[], oscillator: ElderOscillator): ElderSignal {
  const closedIndex = candles.length - 2;
  const fallback: ElderSignal = { status: 'WAIT', candleTime: candles[closedIndex]?.time ?? 0 };
  if (closedIndex < 3 || candles.length < 26 * timeRatio + 9 * timeRatio) return fallback;

  const closes = candles.map(candle => candle.close);
  const fastEma = ema(closes, 13 * timeRatio);
  const slowEma = ema(closes, 26 * timeRatio);
  const macdFast = ema(closes, 12 * timeRatio);
  const macdSlow = ema(closes, 26 * timeRatio);
  const macd = macdFast.map((value, index) => value - macdSlow[index]);
  const macdSignal = ema(macd, 9 * timeRatio);
  const histogram = macd[closedIndex] - macdSignal[closedIndex];
  const bullishTrend = fastEma[closedIndex] > slowEma[closedIndex]
    && (histogram > 0 || macd[closedIndex] > macd[closedIndex - 1]);
  const bearishTrend = fastEma[closedIndex] < slowEma[closedIndex]
    && (histogram < 0 || macd[closedIndex] < macd[closedIndex - 1]);

  const stochasticValues = oscillator === 'stochastic' ? stochastic(candles) : undefined;
  const values = oscillator === 'stochastic' ? stochasticValues!.k : forceIndex(candles);
  const value = values[closedIndex];
  const previous = values[closedIndex - 1];
  const previousPrevious = values[closedIndex - 2];
  const signalLine = stochasticValues?.d[closedIndex] ?? 0;
  const longSetup = oscillator === 'stochastic'
    ? previous < 20 && value > 20 && value > signalLine
    : previous <= 0 && value > 0;
  const shortSetup = oscillator === 'stochastic'
    ? previous > 80 && value < 80 && value < signalLine
    : previous >= 0 && value < 0;
  const longTurning = oscillator === 'stochastic'
    ? value < 20 && value > previous && previous >= previousPrevious
    : value <= 0 && value > previous;
  const latest = candles[closedIndex];
  const prior = candles[closedIndex - 1];
  const stopStart = Math.max(0, closedIndex - stopLookback + 1);
  const recent = candles.slice(stopStart, closedIndex + 1);

  if (bullishTrend && longSetup && latest.close > prior.high) {
    return { status: 'STRONG BUY', candleTime: latest.time, entry: prior.high, stop: Math.min(...recent.map(candle => candle.low)) };
  }
  if (bearishTrend && shortSetup && latest.close < prior.low) {
    return { status: 'STRONG SELL', candleTime: latest.time, entry: prior.low, stop: Math.max(...recent.map(candle => candle.high)) };
  }
  if (bullishTrend && longTurning) {
    return { status: 'EARLY BUY', candleTime: latest.time, entry: prior.high, stop: Math.min(...recent.map(candle => candle.low)) };
  }
  return fallback;
}
