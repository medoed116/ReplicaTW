import { closedPrefix, epsilon, identity, nonnegative } from './contracts';
import type { Pivot, PivotOptions, SmcInput, StructureEvent, StructureOptions, StructureState } from './contracts';
import { pivots } from './pivots';

export function structure(input: SmcInput, pivotOptions: PivotOptions, supplied: StructureOptions | number = {}) {
  pivotOptions = { left: pivotOptions.left, right: pivotOptions.right, scale: pivotOptions.scale, equalPolicy: pivotOptions.equalPolicy };
  // Числовая сигнатура PR80 сохраняет строгое превышение прежнего порога.
  const options = typeof supplied === 'number'
    ? { equalToleranceTicks: supplied, breakTicks: supplied, breakComparison: 'beyond' as const, changeLevel: 'last' as const }
    : { equalToleranceTicks: 1, breakTicks: 1, breakComparison: 'at-least' as const, changeLevel: 'last' as const, ...supplied };
  nonnegative(options.equalToleranceTicks);
  nonnegative(options.breakTicks);
  nonnegative(options.equalToleranceTicks * input.tickSize);
  nonnegative(options.breakTicks * input.tickSize);
  if (!['at-least', 'beyond'].includes(options.breakComparison) || !['last', 'protected'].includes(options.changeLevel)) throw new RangeError('Invalid structure options');
  const confirmed = pivots(input, pivotOptions).filter(p => p.status === 'confirmed')
    .sort((a, b) => a.confirmationIndex! - b.confirmationIndex! || a.index - b.index);
  const { length, arrivals } = closedPrefix(input);
  const events: StructureEvent[] = [], states: StructureState[] = [];
  let high: Pivot | undefined, low: Pivot | undefined, protectedHigh: Pivot | undefined, protectedLow: Pivot | undefined;
  let highLabel = '', lowLabel = '', trend: StructureState['trend'] = 'unknown', cursor = 0;
  const broken = new Set<string>();
  const append = (pivot: Pivot, kind: StructureEvent['kind'], direction: StructureEvent['direction'], index: number) => {
    events.push({ id: identity(input, { pivotOptions, ...options, tickSize: input.tickSize }, `${pivot.id}/${kind}`), kind, direction, index,
      confirmedAt: input.bars[index].closeTime, availableAt: arrivals[index], price: pivot.price, pivotId: pivot.id, pivotTime: pivot.time });
  };
  for (let index = 0; index < length; index++) {
    const bar = input.bars[index];
    while (cursor < confirmed.length && confirmed[cursor].confirmationIndex! <= index) {
      const pivot = confirmed[cursor++], previous = pivot.kind === 'high' ? high : low;
      if (previous) {
        const delta = pivot.price - previous.price;
        const equal = Math.abs(delta) <= options.equalToleranceTicks * input.tickSize + epsilon(input, pivot.price, previous.price);
        const kind = pivot.kind === 'high' ? (equal ? 'EH' : delta > 0 ? 'HH' : 'LH') : (equal ? 'EL' : delta > 0 ? 'HL' : 'LL');
        append(pivot, kind, 'neutral', index);
        if (pivot.kind === 'high') highLabel = kind; else lowLabel = kind;
      }
      if (pivot.kind === 'high') high = pivot; else low = pivot;
      if (trend === 'unknown' && highLabel === 'HH' && lowLabel === 'HL') { trend = 'bullish'; protectedLow = low; }
      if (trend === 'unknown' && highLabel === 'LH' && lowLabel === 'LL') { trend = 'bearish'; protectedHigh = high; }
    }
    for (const direction of ['bullish', 'bearish'] as const) {
      const opposite = trend !== 'unknown' && trend !== direction;
      const pivot = options.changeLevel === 'protected' && opposite
        ? (direction === 'bullish' ? protectedHigh : protectedLow)
        : (direction === 'bullish' ? high : low);
      if (!pivot || broken.has(pivot.id)) continue;
      const distance = direction === 'bullish' ? bar.close - pivot.price : pivot.price - bar.close;
      const tolerance = epsilon(input, bar.close, pivot.price), minimum = options.breakTicks * input.tickSize;
      const crosses = distance > tolerance && (options.breakComparison === 'beyond' ? distance > minimum + tolerance : distance + tolerance >= minimum);
      if (!crosses) continue;
      broken.add(pivot.id);
      if (trend === 'unknown') continue;
      append(pivot, direction === trend ? 'BOS' : 'CHoCH', direction, index);
      trend = direction;
      if (direction === 'bullish') { protectedLow = low; protectedHigh = undefined; }
      else { protectedHigh = high; protectedLow = undefined; }
    }
    states.push({ index, confirmedAt: bar.closeTime, availableAt: arrivals[index], trend, high, low, protectedHigh, protectedLow });
  }
  return { events, states, trend, protectedHigh, protectedLow };
}
