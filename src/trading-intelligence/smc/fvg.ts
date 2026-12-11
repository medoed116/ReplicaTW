import { closedPrefix, epsilon, identity, nonnegative, validateInput } from './contracts';
import type { DisplacementOptions, FvgZone, SmcInput } from './contracts';
import { displacement } from './displacement';
import { PriceQueue } from './price-queue';

export interface FvgStats { created: number; maxActive: number; visited: number }
interface Frontier { zone: FvgZone; price: number; threshold: number }

export function fairValueGaps(input: SmcInput, minTicks = 1, impulseOptions?: DisplacementOptions, stats?: FvgStats): FvgZone[] {
  impulseOptions = impulseOptions ? { period: impulseOptions.period, bodyRatio: impulseOptions.bodyRatio, atrMultiple: impulseOptions.atrMultiple } : undefined;
  validateInput(input);
  nonnegative(minTicks);
  nonnegative(minTicks * input.tickSize);
  const impulses = new Set(impulseOptions ? displacement(input, impulseOptions).map(event => event.index) : []);
  const { length, arrivals } = closedPrefix(input);
  const config = { minTicks, tickSize: input.tickSize, displacement: impulseOptions ?? null };
  const zones: FvgZone[] = [];
  const bullish = new PriceQueue<Frontier>((a, b) => a.threshold > b.threshold);
  const bearish = new PriceQueue<Frontier>((a, b) => a.threshold > b.threshold);
  let active = 0;
  if (stats) Object.assign(stats, { created: 0, maxActive: 0, visited: 0 });
  for (let index = 0; index < length; index++) {
    const bar = input.bars[index];
    for (const [queue, sign] of [[bullish, 1], [bearish, -1]] as const) {
      const probe = sign === 1 ? bar.low : -bar.high;
      const pending: Frontier[] = [];
      while (queue.peek() && probe <= queue.peek()!.threshold) {
        const item = queue.pop()!, zone = item.zone, previous = zone.transitions.at(-1)!;
        if (stats) stats.visited++;
        const tol = epsilon(input, zone.low, zone.high);
        const overlap = bar.low <= zone.high + tol && bar.high >= zone.low - tol;
        const gap = !overlap && (sign === 1 ? bar.high < zone.low - tol : bar.low > zone.high + tol);
        const frontier = Math.min(item.price, probe);
        let depth = Math.max(previous.depth, Math.min(1, Math.max(0,
          sign === 1 ? (zone.high - frontier) / (zone.high - zone.low) : (-frontier - zone.low) / (zone.high - zone.low))));
        if (Math.abs(probe - (sign === 1 ? zone.low : -zone.high)) <= tol) depth = 1;
        if (depth < 1 && depth * (zone.high - zone.low) <= tol) depth = 0;
        if (depth < 1 && (depth - previous.depth) * (zone.high - zone.low) <= tol) depth = previous.depth;
        const invalid = sign === 1 ? bar.close < zone.low - tol : bar.close > zone.high + tol;
        const state = invalid ? 'invalidated' : depth === 1 ? 'filled' : depth > 0 ? 'partial' : overlap ? 'touched' : previous.state;
        if (state !== previous.state || depth > previous.depth) {
          zone.transitions.push({ index, confirmedAt: bar.closeTime, availableAt: arrivals[index], state, depth, overlap, gap });
        }
        if (state === 'filled' || state === 'invalidated') active--;
        else {
          // После первого касания повтор того же экстремума не требует проверки зоны.
          const nextFrontier = depth > previous.depth ? frontier : item.price;
          pending.push({ zone, price: nextFrontier, threshold: Math.max(nextFrontier - epsilon(input, zone.low, zone.high, nextFrontier), (sign === 1 ? zone.low : -zone.high) + tol) });
        }
      }
      for (const item of pending) queue.push(item);
    }
    if (index < 2 || (impulseOptions && !impulses.has(index - 1))) continue;
    const first = input.bars[index - 2];
    const bull = bar.low > first.high, bear = bar.high < first.low;
    if (!bull && !bear) continue;
    const low = bull ? first.high : bar.high, high = bull ? bar.low : first.low;
    if (high - low + epsilon(input, high, low) < minTicks * input.tickSize) continue;
    const zone: FvgZone = { id: identity(input, config, `fvg/${bull ? 'bullish' : 'bearish'}/${bar.time}`),
      direction: bull ? 'bullish' : 'bearish', low, high, midpoint: low + (high - low) / 2,
      createdAt: bar.time, confirmedAt: bar.closeTime, availableAt: arrivals[index],
      transitions: [{ index, confirmedAt: bar.closeTime, availableAt: arrivals[index], state: 'active', depth: 0, overlap: false, gap: false }] };
    zones.push(zone);
    const price = bull ? high : -low;
    (bull ? bullish : bearish).push({ zone, price, threshold: price + epsilon(input, high, low) });
    active++;
    if (stats) { stats.created++; stats.maxActive = Math.max(stats.maxActive, active); }
  }
  return zones;
}
