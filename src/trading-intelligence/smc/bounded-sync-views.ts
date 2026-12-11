import { SyncArrayView, SyncObjectView } from './bounded-sync';
import type { SyncCheckpoint } from './bounded-sync';
import type { Pivot } from './contracts';
import type { LiquidityResult, LiquidityGeometry } from './liquidity-types';
export function boundedDeltaHeader(c: Readonly<SyncCheckpoint>) {
    return { apiVersion: 1 as const, sessionId: c.sessionId, generation: c.generation, sequence: c.sequence, context: c.context, processedBars: c.processedBars, asOf: c.asOf, kind: 'snapshot' as const };
}
/** Точная прежняя Liquidity Delta-проекция, но по одной зоне/геометрии/ссылке. */
export function liquiditySyncView(c: Readonly<SyncCheckpoint>, pivots: ReadonlyMap<string, Pivot>, result: LiquidityResult) {
    const geometry = (g: LiquidityGeometry) => new SyncObjectView(function* () {
        for (const key in g) if (Object.hasOwn(g, key) && key !== 'addedPivots') yield [key, (g as any)[key]];
        yield ['addedPivotIds', new SyncArrayView(g.addedPivots.length, function* () { for (const p of g.addedPivots) yield p.id; })];
    });
    const zones = new SyncArrayView(result.zones.length, function* () {
        for (const z of result.zones) yield new SyncObjectView(function* () {
            for (const key in z) if (Object.hasOwn(z, key) && !['history', 'geometries', 'activations'].includes(key)) yield [key, (z as any)[key]];
            yield ['originPivotId', z.geometries[0].addedPivots[0].id];
            yield ['geometries', new SyncArrayView(z.geometries.length, function* () { for (const g of z.geometries) yield geometry(g); })];
            yield ['activations', z.activations];
        });
    });
    return { ...boundedDeltaHeader(c), pivots: new SyncArrayView(pivots.size, () => pivots.values()), zones, events: result.events };
}

import type { StructureLevel, StructureState } from './contracts';
import type { DealingRangeResult } from './dealing-range';
export function structureSyncView(c: Readonly<SyncCheckpoint>, pivots: ReadonlyMap<string, Pivot>, levels: ReadonlyMap<string, StructureLevel>, events: unknown[], states: StructureState[]) {
    return { ...boundedDeltaHeader(c), pivots: new SyncArrayView(pivots.size, () => pivots.values()),
        levels: new SyncArrayView(levels.size, function* () { for (const l of levels.values()) yield new SyncObjectView(function* () { for (const key in l) if (Object.hasOwn(l, key) && key !== 'pivot') yield [key, (l as any)[key]]; yield ['pivotId', l.pivot.id]; }); }),
        events, states: new SyncArrayView(states.length, function* () { for (const s of states) yield { index: s.index, confirmedAt: s.confirmedAt, availableAt: s.availableAt, trend: s.trend, high: s.high?.id, low: s.low?.id, protectedHigh: s.protectedHigh?.id, protectedLow: s.protectedLow?.id, highLevel: s.highLevel?.id, lowLevel: s.lowLevel?.id, protectedHighLevel: s.protectedHighLevel?.id, protectedLowLevel: s.protectedLowLevel?.id }; }) };
}
export function dealingRangeSyncView(c: Readonly<SyncCheckpoint>, r: DealingRangeResult) {
    return { ...boundedDeltaHeader(c), confirmedPivots: r.confirmedPivots, ranges: new SyncArrayView(r.ranges.length, function* () { for (const range of r.ranges) yield new SyncObjectView(function* () { for (const key in range) if (Object.hasOwn(range, key) && key !== 'history') yield [key, (range as any)[key]]; }); }), events: r.events, observations: r.observations, exclusions: r.exclusions };
}
