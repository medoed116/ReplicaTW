import type { OrderBlockCandidate, OrderBlockZone, BreakerCandidate, OrderBlockEvent, ObCandidateEvent, BreakerCandidateEvent } from './order-block-types';
export type ObCollection = 'candidates' | 'zones' | 'breakerCandidates';
export type OrderBlockChange = {
    kind: 'candidate';
    from: number;
    value: Omit<OrderBlockCandidate, 'history'>;
} | {
    kind: 'zone';
    from: number;
    value: Omit<OrderBlockZone, 'history'>;
} | {
    kind: 'breaker';
    from: number;
    value: Omit<BreakerCandidate, 'history'>;
} | {
    kind: 'candidate-event';
    id: string;
    from: number;
    value: ObCandidateEvent;
} | {
    kind: 'breaker-event';
    id: string;
    from: number;
    value: BreakerCandidateEvent;
} | {
    kind: 'event';
    from: number;
    historyFrom: number;
    value: OrderBlockEvent;
};
