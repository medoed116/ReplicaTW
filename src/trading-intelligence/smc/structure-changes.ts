import type { Pivot, StructureLevel, StructureEvent, StructureState } from './contracts';
export type StructureCoreChange = {
    kind: 'pivot';
    value: Pivot;
} | {
    kind: 'level';
    value: StructureLevel;
} | {
    kind: 'event';
    from: number;
    value: StructureEvent;
} | {
    kind: 'state';
    from: number;
    value: StructureState;
};
