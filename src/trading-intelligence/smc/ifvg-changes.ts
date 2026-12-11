import type { IfvgObservation, IfvgCandidate, IfvgZone, IfvgEvent } from './ifvg';
export interface IfvgHistoryObjects {
    observations: IfvgObservation;
    candidates: IfvgCandidate;
    zones: IfvgZone;
}
export type IfvgHistoryCollection = keyof IfvgHistoryObjects;
export type IfvgCoreChange = {
    [K in IfvgHistoryCollection]: {
        kind: 'create';
        collection: K;
        value: IfvgHistoryObjects[K];
    };
}[IfvgHistoryCollection] | {
    kind: 'append';
    collection: IfvgHistoryCollection;
    id: string;
    from: number;
    event: IfvgEvent;
};
