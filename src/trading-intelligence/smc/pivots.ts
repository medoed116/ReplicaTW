import { closedPrefix, identity, positiveInteger, validateInput } from './contracts';
import type { Pivot, PivotOptions, SmcInput } from './contracts';
export function pivots(input: SmcInput, options: PivotOptions): Pivot[] {
  options = { left: options.left, right: options.right, scale: options.scale, equalPolicy: options.equalPolicy };
  validateInput(input);
  positiveInteger(options.left);
  positiveInteger(options.right);
  if (options.equalPolicy !== 'reject' || !['internal', 'swing'].includes(options.scale)) throw new RangeError('Invalid pivot options');
  const { length, arrivals } = closedPrefix(input);
  const next = input.bars[length];
  const visible = length + (next && next.time <= input.asOf && next.availableAt <= input.asOf ? 1 : 0);
  const result: Pivot[] = [];
  for (let index = options.left; index < visible; index++) {
    const center = input.bars[index];
    for (const kind of ['high', 'low'] as const) {
      let extreme = true;
      for (let other = index - options.left; other <= Math.min(visible - 1, index + options.right); other++) {
        if (other === index) continue;
        if (kind === 'high' ? center.high <= input.bars[other].high : center.low >= input.bars[other].low) {
          extreme = false;
          break;
        }
      }
      if (!extreme) continue;
      const confirmationIndex = index + options.right;
      const confirmed = confirmationIndex < length;
      const lastIndex = Math.min(visible - 1, confirmationIndex);
      result.push({ id: identity(input, options, `${kind}/${center.time}`), kind, price: center[kind], index, time: center.time,
        confirmationIndex: confirmed ? confirmationIndex : undefined,
        confirmedAt: confirmed ? input.bars[confirmationIndex].closeTime : undefined,
        availableAt: Math.max(arrivals[Math.min(lastIndex, length - 1)] ?? -Infinity,
          lastIndex >= length ? input.bars[lastIndex].availableAt : -Infinity),
        status: confirmed ? 'confirmed' : 'preliminary', options: { ...options } });
    }
  }
  return result;
}
