import type { BprZone, BprEvent } from './bpr';
export type BprZoneData = Omit<BprZone, 'history'>;
export type BprCoreChange = {
    kind: 'zone';
    value: BprZoneData;
} | {
    kind: 'event';
    from: number;
    historyFrom: number;
    event: BprEvent;
};
