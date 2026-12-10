import { atr } from '../math';
import { closedPrefix, epsilon, identity, positiveInteger, validateInput } from './contracts';
import type { DisplacementOptions, Impulse, SmcInput } from './contracts';

export const defaultDisplacement: Readonly<DisplacementOptions> = Object.freeze({ period: 14, bodyRatio: .7, atrMultiple: 1.5 });
export function displacement(input: SmcInput, options: DisplacementOptions = defaultDisplacement): Impulse[] {
  options = { period: options.period, bodyRatio: options.bodyRatio, atrMultiple: options.atrMultiple };
  validateInput(input);
  positiveInteger(options.period);
  if (!Number.isFinite(options.bodyRatio) || options.bodyRatio < 0 || options.bodyRatio > 1
    || !Number.isFinite(options.atrMultiple) || options.atrMultiple <= 0) throw new RangeError('Invalid impulse options');
  const { length, arrivals } = closedPrefix(input);
  // Известные сессионные промежутки учитываются через TR; неполный бар обрывает префикс.
  const ranges = atr(input.bars.slice(0, length), options.period);
  const result: Impulse[] = [];
  for (let index = options.period; index < length; index++) {
    const bar = input.bars[index], baseline = ranges[index - options.period].value;
    const range = bar.high - bar.low, body = Math.abs(bar.close - bar.open);
    if (!(baseline > 0) || range <= 0 || body === 0 || body / range + Number.EPSILON * 4 < options.bodyRatio
      || range + epsilon(input, range) < baseline * options.atrMultiple) continue;
    result.push({ id: identity(input, { ...options, tickSize: input.tickSize }, `displacement/${bar.time}`), index,
      confirmedAt: bar.closeTime, availableAt: arrivals[index], direction: bar.close > bar.open ? 'bullish' : 'bearish', baselineAtr: baseline });
  }
  return result;
}
