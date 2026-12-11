import type { Pivot } from './contracts';
import type { LiquidityZone, LiquidityGeometry, LiquidityActivation, LiquidityEvent } from './liquidity-types';
export type LiquidityZoneData = Omit<LiquidityZone, 'geometries' | 'activations' | 'history'> & {
    originPivotId: string;
};
export type LiquidityCoreChange = {
    kind: 'pivot';
    value: Pivot;
} | {
    kind: 'zone';
    from: number;
    value: LiquidityZoneData;
} | {
    kind: 'geometry';
    zoneId: string;
    from: number;
    value: LiquidityGeometry;
} | {
    kind: 'activation';
    zoneId: string;
    from: number;
    value: LiquidityActivation;
} | {
    kind: 'event';
    from: number;
    historyFrom: number;
    value: LiquidityEvent;
};
