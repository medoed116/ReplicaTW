import type { Pivot } from './contracts';
import type { DealingRangeVersion, DealingRangeEvent, DealingRangeObservation, DealingRangeExclusion } from './dealing-range';
export type DealingRangeData = Omit<DealingRangeVersion, 'history'>;
export type DealingRangeChange = {
    kind: 'pivot';
    from: number;
    value: Pivot;
} | {
    kind: 'range';
    from: number;
    value: DealingRangeData;
} | {
    kind: 'event';
    from: number;
    historyFrom: number;
    value: DealingRangeEvent;
} | {
    kind: 'observation';
    from: number;
    value: DealingRangeObservation;
} | {
    kind: 'exclusion';
    from: number;
    value: DealingRangeExclusion;
};
