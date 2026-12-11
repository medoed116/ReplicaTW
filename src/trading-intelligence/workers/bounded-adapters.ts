import { FvgDeltaConsumer } from '../smc/fvg-delta';
import { IfvgDeltaConsumer } from '../smc/ifvg-delta';
import { BprDeltaConsumer } from '../smc/bpr-delta';
import { DisplacementDeltaConsumer } from '../smc/displacement-delta';
import { PivotDeltaConsumer } from '../smc/pivot-delta';
import { StructureDeltaConsumer } from '../smc/structure-delta';
import { LiquidityDeltaConsumer } from '../smc/liquidity-delta';
import { DealingRangeDeltaConsumer } from '../smc/dealing-range-delta';
import { OrderBlockDeltaConsumer } from '../smc/order-block-delta';
import type { Adapter } from './adapters';
import type { BoundedPayload } from '../smc/bounded-sync-contracts';
const consumers = { fvg: FvgDeltaConsumer, ifvg: IfvgDeltaConsumer, bpr: BprDeltaConsumer, displacement: DisplacementDeltaConsumer, pivots: PivotDeltaConsumer, structure: StructureDeltaConsumer, liquidity: LiquidityDeltaConsumer, 'dealing-range': DealingRangeDeltaConsumer, 'order-block': OrderBlockDeltaConsumer };
export function adoptBounded<A extends Adapter>(adapter: A, payload: BoundedPayload<A>) { return consumers[adapter].adoptBounded(payload as never); }
