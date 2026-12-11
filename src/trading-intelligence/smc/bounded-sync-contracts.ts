import type { FvgDeltaSnapshot } from './fvg-delta';
import type { IfvgDeltaSnapshot } from './ifvg-delta';
import type { BprDeltaSnapshot } from './bpr-delta';
import type { DisplacementDeltaSnapshot } from './displacement-delta';
import type { PivotDeltaSnapshot } from './pivot-delta';
import type { StructureDeltaSnapshot } from './structure-delta';
import type { LiquidityDeltaSnapshot } from './liquidity-delta';
import type { DealingRangeDeltaSnapshot } from './dealing-range-delta';
import type { OrderBlockDeltaContext } from './order-block-delta';
import type { OrderBlockResult } from './order-block-types';
import type { DeltaHeader } from './delta-session';
/** Новый bootstrap graph, не payload старого OB Delta registry. */
export type OrderBlockGraphBootstrap = DeltaHeader<OrderBlockDeltaContext> & { kind: 'snapshot'; projection: 'order-block-graph-v1'; result: OrderBlockResult };
export interface BoundedPayloadMap {
    fvg: FvgDeltaSnapshot; ifvg: IfvgDeltaSnapshot; bpr: BprDeltaSnapshot;
    displacement: DisplacementDeltaSnapshot; pivots: PivotDeltaSnapshot;
    structure: StructureDeltaSnapshot; liquidity: LiquidityDeltaSnapshot;
    'dealing-range': DealingRangeDeltaSnapshot; 'order-block': OrderBlockGraphBootstrap;
}
export type BoundedAdapter = keyof BoundedPayloadMap;
export type BoundedContext<A extends BoundedAdapter> = BoundedPayloadMap[A]['context'];
export type BoundedPayload<A extends BoundedAdapter> = BoundedPayloadMap[A];
