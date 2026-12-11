import type { DealingRangeOptions, DealingRangeResult } from '../smc/dealing-range';
import type { OrderBlockOptions, OrderBlockResult } from '../smc/order-block-types';
import type { DealingRangeDeltaSnapshot, DealingRangeDeltaUpdate } from '../smc/dealing-range-delta';
import type { OrderBlockDeltaSnapshot, OrderBlockDeltaUpdate } from '../smc/order-block-delta';
type StructureResult = ReturnType<typeof import('../smc/structure').structure>;
import type { LiquidityOptions, LiquidityResult } from '../smc/liquidity-types';
import type { StructureDeltaSnapshot, StructureDeltaUpdate } from '../smc/structure-delta';
import type { LiquidityDeltaSnapshot, LiquidityDeltaUpdate } from '../smc/liquidity-delta';
export interface StructureWorkerOptions {
    pivot: import('../smc/contracts').PivotOptions;
    structure?: import('../smc/contracts').StructureOptions | number;
}
import type { DisplacementSnapshot } from '../smc/incremental-displacement-core';
import type { DisplacementDeltaSnapshot, DisplacementDeltaUpdate } from '../smc/displacement-delta';
import type { PivotDeltaSnapshot, PivotDeltaUpdate } from '../smc/pivot-delta';
import type { Pivot, PivotOptions } from '../smc/contracts';
import type { Adapter } from './adapters';
import type { IfvgOptions, IfvgResult } from '../smc/ifvg';
import type { BprOptions, BprResult } from '../smc/bpr';
import type { FvgZone } from '../smc/contracts';
import type { IfvgDeltaSnapshot, IfvgDeltaUpdate } from '../smc/ifvg-delta';
import type { BprDeltaSnapshot, BprDeltaUpdate } from '../smc/bpr-delta';
export type WorkerResult<A extends Adapter> = A extends 'dealing-range' ? DealingRangeResult : A extends 'order-block' ? OrderBlockResult : A extends 'structure' ? StructureResult : A extends 'liquidity' ? LiquidityResult : A extends 'displacement' ? DisplacementSnapshot : A extends 'pivots' ? Pivot[] : A extends 'fvg' ? FvgZone[] : A extends 'ifvg' ? IfvgResult : BprResult;
export type WorkerPayload<A extends Adapter> = A extends 'dealing-range' ? DealingRangeDeltaSnapshot | DealingRangeDeltaUpdate : A extends 'order-block' ? OrderBlockDeltaSnapshot | OrderBlockDeltaUpdate : A extends 'structure' ? StructureDeltaSnapshot | StructureDeltaUpdate : A extends 'liquidity' ? LiquidityDeltaSnapshot | LiquidityDeltaUpdate : A extends 'displacement' ? DisplacementDeltaSnapshot | DisplacementDeltaUpdate : A extends 'pivots' ? PivotDeltaSnapshot | PivotDeltaUpdate : A extends 'fvg' ? FvgDeltaSnapshot | FvgDeltaUpdate : A extends 'ifvg' ? IfvgDeltaSnapshot | IfvgDeltaUpdate : BprDeltaSnapshot | BprDeltaUpdate;
import type { SmcInput, SmcBar, DisplacementOptions } from '../smc/contracts';
import type { FvgDeltaSnapshot, FvgDeltaUpdate } from '../smc/fvg-delta';
export const workerLimits = { history: 6000, packet: 512, payloadItems: 20000 } as const;
export type WorkerCommand<A extends Adapter = 'fvg'> = {
    kind: 'init' | 'reset';
    input: SmcInput;
    journalCapacity?: number;
} & (A extends 'structure' ? {
    options: StructureWorkerOptions;
} : A extends 'pivots' ? {
    options: PivotOptions;
} : A extends 'fvg' ? {
    minTicks?: number;
    displacement?: DisplacementOptions;
    options?: never;
} : {
    options?: A extends 'dealing-range' ? DealingRangeOptions : A extends 'order-block' ? OrderBlockOptions : A extends 'liquidity' ? LiquidityOptions : A extends 'displacement' ? DisplacementOptions : A extends 'ifvg' ? IfvgOptions : BprOptions;
}) | {
    kind: 'append';
    bars: readonly SmcBar[];
    asOf: number;
} | {
    kind: 'updateOpen';
    index: number;
    bar: SmcBar;
    asOf: number;
} | {
    kind: 'advance';
    asOf: number;
} | {
    kind: 'updateSnapshot';
    input: SmcInput;
} | {
    kind: 'resync' | 'dispose';
};
export interface WorkerRequest<A extends Adapter = 'fvg'> {
    protocol: 1;
    adapter: A;
    engineId: string;
    epoch: number;
    requestId: number;
    command: WorkerCommand<A>;
}
export type WorkerResponse<A extends Adapter = 'fvg'> = Pick<WorkerRequest<A>, 'protocol' | 'adapter' | 'engineId' | 'epoch' | 'requestId'> & ({
    ok: true;
    payload: WorkerPayload<A> | null;
} | {
    ok: false;
    error: {
        code: 'LIMIT' | 'PROTOCOL' | 'ENGINE';
        message: string;
        resyncRequired: true;
    };
});
