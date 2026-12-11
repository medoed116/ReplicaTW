import { SyncArrayView, SyncObjectView } from './bounded-sync';
import type { SyncCheckpoint } from './bounded-sync';
import type { Pivot } from './contracts';
import type { LiquidityResult, LiquidityGeometry } from './liquidity-types';
export function boundedDeltaHeader(c: Readonly<SyncCheckpoint>) {
    return { apiVersion: 1, sessionId: c.sessionId, generation: c.generation, sequence: c.sequence, context: c.context, processedBars: c.processedBars, asOf: c.asOf, kind: 'snapshot' };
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
