import { epsilon, identity } from './contracts';
import type { SmcInput, SmcBar, FvgZone, DisplacementOptions, FvgTransition } from './contracts';
import { PriceQueue } from './price-queue';
export interface FvgStats {
    created: number;
    maxActive: number;
    visited: number;
}
export interface FvgChange {
    source: FvgZone;
    state: FvgTransition['state'];
}
interface Frontier {
    zone: FvgZone;
    price: number;
    threshold: number;
}
/** Общее состояние batch/incremental; формулы перенесены без изменения. */
export class FvgCore {
    readonly zones: FvgZone[] = [];
    private bullish = new PriceQueue<Frontier>((a, b) => a.threshold > b.threshold);
    private bearish = new PriceQueue<Frontier>((a, b) => a.threshold > b.threshold);
    private active = 0;
    private count = 0;
    private recent: SmcBar[] = [];
    private config: unknown;
    constructor(private input: SmcInput, private minTicks: number, impulseOptions?: DisplacementOptions, private stats?: FvgStats) {
        this.config = { minTicks, tickSize: input.tickSize, displacement: impulseOptions ?? null };
        if (stats)
            Object.assign(stats, { created: 0, maxActive: 0, visited: 0 });
    }
    push(bar: SmcBar, availableAt: number, canCreate = true, notify?: (change: FvgChange) => void): void {
        const index = this.count++;
        try {
            this.step(bar, index, availableAt, canCreate, notify);
        }
        finally {
            this.recent.push(bar);
            if (this.recent.length > 2)
                this.recent.shift();
        }
    }
    private step(bar: SmcBar, index: number, availableAt: number, canCreate: boolean, notify?: (change: FvgChange) => void): void {
        const { input, minTicks, stats, config, zones, bullish, bearish } = this;
        let active = this.active;
        try {
            for (const [queue, sign] of [[bullish, 1], [bearish, -1]] as const) {
                const probe = sign === 1 ? bar.low : -bar.high;
                const pending: Frontier[] = [];
                while (queue.peek() && probe <= queue.peek()!.threshold) {
                    const item = queue.pop()!, zone = item.zone, previous = zone.transitions.at(-1)!;
                    if (stats)
                        stats.visited++;
                    const tol = epsilon(input, zone.low, zone.high);
                    const overlap = bar.low <= zone.high + tol && bar.high >= zone.low - tol;
                    const gap = !overlap && (sign === 1 ? bar.high < zone.low - tol : bar.low > zone.high + tol);
                    const frontier = Math.min(item.price, probe);
                    let depth = Math.max(previous.depth, Math.min(1, Math.max(0, sign === 1 ? (zone.high - frontier) / (zone.high - zone.low) : (-frontier - zone.low) / (zone.high - zone.low))));
                    if (Math.abs(probe - (sign === 1 ? zone.low : -zone.high)) <= tol)
                        depth = 1;
                    if (depth < 1 && depth * (zone.high - zone.low) <= tol)
                        depth = 0;
                    if (depth < 1 && (depth - previous.depth) * (zone.high - zone.low) <= tol)
                        depth = previous.depth;
                    const invalid = sign === 1 ? bar.close < zone.low - tol : bar.close > zone.high + tol;
                    const state = invalid ? 'invalidated' : depth === 1 ? 'filled' : depth > 0 ? 'partial' : overlap ? 'touched' : previous.state;
                    if (state !== previous.state || depth > previous.depth) {
                        zone.transitions.push({ index, confirmedAt: bar.closeTime, availableAt: availableAt, state, depth, overlap, gap });
                        notify?.({ source: zone, state });
                    }
                    if (state === 'filled' || state === 'invalidated')
                        active--;
                    else {
                        // После первого касания повтор того же экстремума не требует проверки зоны.
                        const nextFrontier = depth > previous.depth ? frontier : item.price;
                        pending.push({ zone, price: nextFrontier, threshold: Math.max(nextFrontier - epsilon(input, zone.low, zone.high, nextFrontier), (sign === 1 ? zone.low : -zone.high) + tol) });
                    }
                }
                for (const item of pending)
                    queue.push(item);
            }
            if (index < 2 || !canCreate)
                return;
            const first = this.recent[0];
            const bull = bar.low > first.high, bear = bar.high < first.low;
            if (!bull && !bear)
                return;
            const low = bull ? first.high : bar.high, high = bull ? bar.low : first.low;
            if (high - low + epsilon(input, high, low) < minTicks * input.tickSize)
                return;
            const zone: FvgZone = { id: identity(input, config, `fvg/${bull ? 'bullish' : 'bearish'}/${bar.time}`),
                direction: bull ? 'bullish' : 'bearish', low, high, midpoint: low + (high - low) / 2,
                createdAt: bar.time, confirmedAt: bar.closeTime, availableAt: availableAt,
                transitions: [{ index, confirmedAt: bar.closeTime, availableAt: availableAt, state: 'active', depth: 0, overlap: false, gap: false }] };
            zones.push(zone);
            notify?.({ source: zone, state: 'active' });
            const price = bull ? high : -low;
            (bull ? bullish : bearish).push({ zone, price, threshold: price + epsilon(input, high, low) });
            active++;
            if (stats) {
                stats.created++;
                stats.maxActive = Math.max(stats.maxActive, active);
            }
        }
        finally {
            this.active = active;
        }
    }
}
