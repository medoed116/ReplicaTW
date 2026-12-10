import type { MoexCandle } from '../../data/moex';

/** A numeric value aligned to its source observation time. */
export interface TimedValue<TTime = number> {
  time: TTime;
  value: number;
}

export interface MacdPoint<TTime = number> {
  time: TTime;
  macd: number;
  signal?: number;
  histogram?: number;
}

function validatePeriod(period: number): void {
  if (!Number.isSafeInteger(period) || period < 1) throw new RangeError('Period must be a positive safe integer');
}

function validateValues<TTime>(data: readonly TimedValue<TTime>[]): void {
  for (let index = 0; index < data.length; index++) {
    if (!Number.isFinite(data[index].value)) throw new RangeError(`Non-finite value at index ${index}`);
    if (index > 0 && !(Number(data[index].time) > Number(data[index - 1].time))) {
      throw new RangeError(`Times must be strictly increasing at index ${index}`);
    }
  }
}

export function sma<TTime>(data: readonly TimedValue<TTime>[], period: number): TimedValue<TTime>[] {
  validatePeriod(period);
  validateValues(data);
  let sum = 0;
  const result: TimedValue<TTime>[] = [];
  for (let index = 0; index < data.length; index++) {
    sum += data[index].value;
    if (index >= period) sum -= data[index - period].value;
    if (index >= period - 1) result.push({ time: data[index].time, value: sum / period });
  }
  return result;
}

/** EMA seeded by the first full SMA window, first output at period - 1. */
export function ema<TTime>(data: readonly TimedValue<TTime>[], period: number): TimedValue<TTime>[] {
  validatePeriod(period);
  validateValues(data);
  if (data.length < period) return [];
  let value = 0;
  for (let index = 0; index < period; index++) value += data[index].value;
  value /= period;
  const result = [{ time: data[period - 1].time, value }];
  const alpha = 2 / (period + 1);
  for (let index = period; index < data.length; index++) {
    value += alpha * (data[index].value - value);
    result.push({ time: data[index].time, value });
  }
  return result;
}

/** Wilder RMA seeded by SMA(period), alpha = 1 / period. */
export function rma<TTime>(data: readonly TimedValue<TTime>[], period: number): TimedValue<TTime>[] {
  validatePeriod(period);
  validateValues(data);
  if (data.length < period) return [];
  let value = 0;
  for (let index = 0; index < period; index++) value += data[index].value;
  value /= period;
  const result = [{ time: data[period - 1].time, value }];
  for (let index = period; index < data.length; index++) {
    value += (data[index].value - value) / period;
    result.push({ time: data[index].time, value });
  }
  return result;
}

/** SMMA with an SMA seed; numerically equivalent to RMA under this convention. */
export const smma = rma;

export function trueRange(candles: readonly MoexCandle[]): TimedValue<number>[] {
  const result: TimedValue<number>[] = [];
  for (let index = 0; index < candles.length; index++) {
    const candle = candles[index];
    if (![candle.high, candle.low, candle.close, candle.time].every(Number.isFinite) || candle.high < candle.low) {
      throw new RangeError(`Invalid OHLC candle at index ${index}`);
    }
    if (index > 0 && Number(candle.time) <= Number(candles[index - 1].time)) throw new RangeError(`Times must increase at index ${index}`);
    const previousClose = index === 0 ? candle.close : candles[index - 1].close;
    result.push({ time: candle.time, value: Math.max(candle.high - candle.low, Math.abs(candle.high - previousClose), Math.abs(candle.low - previousClose)) });
  }
  return result;
}

export function atr(candles: readonly MoexCandle[], period: number): TimedValue<number>[] {
  return rma(trueRange(candles), period);
}

/** RSI uses Wilder averages of the first period price changes; flat values return 50. */
export function rsi<TTime>(data: readonly TimedValue<TTime>[], period: number): TimedValue<TTime>[] {
  validatePeriod(period);
  validateValues(data);
  if (data.length <= period) return [];
  let gain = 0, loss = 0;
  const result: TimedValue<TTime>[] = [];
  for (let index = 1; index < data.length; index++) {
    const change = data[index].value - data[index - 1].value;
    const currentGain = Math.max(change, 0), currentLoss = Math.max(-change, 0);
    if (index <= period) {
      gain += currentGain / period;
      loss += currentLoss / period;
    } else {
      gain += (currentGain - gain) / period;
      loss += (currentLoss - loss) / period;
    }
    if (index >= period) result.push({ time: data[index].time, value: loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss) });
  }
  return result;
}

export function macd<TTime>(data: readonly TimedValue<TTime>[], fastPeriod: number, slowPeriod: number, signalPeriod: number): MacdPoint<TTime>[] {
  validatePeriod(fastPeriod);
  validatePeriod(slowPeriod);
  validatePeriod(signalPeriod);
  if (fastPeriod >= slowPeriod) throw new RangeError('Fast period must be less than slow period');
  const fast = ema(data, fastPeriod);
  const slow = ema(data, slowPeriod);
  const fastByTime = new Map(fast.map(point => [point.time, point.value]));
  const macdLine = slow.flatMap(point => {
    const fastValue = fastByTime.get(point.time);
    return fastValue === undefined ? [] : [{ time: point.time, value: fastValue - point.value }];
  });
  const signalLine = ema(macdLine, signalPeriod);
  const signalByTime = new Map(signalLine.map(point => [point.time, point.value]));
  return macdLine.map(point => {
    const signal = signalByTime.get(point.time);
    return signal === undefined
      ? { time: point.time, macd: point.value }
      : { time: point.time, macd: point.value, signal, histogram: point.value - signal };
  });
}
