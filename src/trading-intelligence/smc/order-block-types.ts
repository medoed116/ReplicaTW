import type { DisplacementOptions, EventTime, FvgZone, Impulse, PivotOptions, SmcInput, StructureEvent, StructureOptions } from './contracts';
import type { LiquidityEvent, LiquidityOptions, LiquidityParameters } from './liquidity-types';
export type ObDirection = 'bullish' | 'bearish';
export interface ObStructureStream {
    pivot: PivotOptions;
    structure?: StructureOptions;
}
export interface OrderBlockOptions {
    structures?: readonly ObStructureStream[];
    displacement?: DisplacementOptions;
    allowChoch?: boolean;
    searchBars?: number;
    maxDisplacementToStructureBars?: number;
    maxSourceAgeBars?: number;
    confirmationWaitBars?: number;
    geometry?: 'full-range' | 'body';
    minSizeTicks?: number;
    invalidation?: {
        mode?: 'close' | 'wick';
        ticks?: number;
        comparison?: 'at-least' | 'beyond';
    };
    maxAgeBars?: number;
    fvg?: {
        required?: boolean;
        minTicks?: number;
        requireActive?: boolean;
    };
    sweep?: {
        required?: boolean;
        options?: LiquidityOptions;
        maxAgeBars?: number;
        scales?: readonly ('internal' | 'swing')[];
        sources?: readonly ('single' | 'group')[];
    };
    breaker?: {
        enabled?: boolean;
        requireStructure?: boolean;
        waitBars?: number;
    };
}
export interface OrderBlockParameters {
    structures: {
        pivot: PivotOptions;
        structure: Required<StructureOptions>;
    }[];
    displacement: DisplacementOptions;
    allowChoch: boolean;
    searchBars: number;
    maxDisplacementToStructureBars: number;
    maxSourceAgeBars: number;
    confirmationWaitBars: number;
    geometry: 'full-range' | 'body';
    minSizeTicks: number;
    invalidation: {
        mode: 'close' | 'wick';
        ticks: number;
        comparison: 'at-least' | 'beyond';
    };
    maxAgeBars?: number;
    fvg: null | {
        minTicks: number;
        requireActive: boolean;
    };
    sweep: null | {
        parameters: LiquidityParameters;
        maxAgeBars: number;
        scales: ('internal' | 'swing')[];
        sources: ('single' | 'group')[];
    };
    breaker: {
        enabled: boolean;
        requireStructure: boolean;
        waitBars: number;
    };
}
export interface ObSource {
    id: string;
    index: number;
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
}
export type ObRejection = 'NO_DISPLACEMENT' | 'NO_SOURCE' | 'INVALID_SOURCE' | 'NO_SWEEP' | 'NO_FVG' | 'INACTIVE_FVG' | 'SOURCE_TOO_OLD' | 'WAIT_EXPIRED';
export interface ObCandidateEvent extends EventTime {
    id: string;
    state: 'candidate' | 'confirmed' | 'rejected' | 'expired';
    reason?: ObRejection;
    zoneId?: string;
}
export interface OrderBlockCandidate {
    id: string;
    direction: ObDirection;
    structureEvent: StructureEvent;
    impulse?: Impulse;
    source?: ObSource;
    low?: number;
    high?: number;
    createdIndex: number;
    history: ObCandidateEvent[];
}
export interface ObSweepLink {
    event: LiquidityEvent;
    zoneId: string;
    levelId: string;
    scale: 'internal' | 'swing';
    source: 'single' | 'group';
}
export type ObState = 'fresh' | 'tested' | 'partial' | 'full' | 'invalidated' | 'expired';
export interface OrderBlockEvent extends EventTime {
    id: string;
    zoneId: string;
    activationId: string;
    kind: 'confirmed' | 'tested' | 'partial' | 'full' | 'invalidated' | 'expired';
    state: ObState;
    depth: number;
    barDepth: number;
    overlap: boolean;
    gap: boolean;
    simultaneousId: string;
    intrabarOrder: 'unknown';
}
export interface ObFvgLink extends EventTime {
    id: string;
}
export interface OrderBlockZone {
    id: string;
    kind: 'order-block' | 'breaker';
    direction: ObDirection;
    candidateId: string;
    source: ObSource;
    low: number;
    high: number;
    midpoint: number;
    width: number;
    createdIndex: number;
    activation: EventTime & {
        id: string;
    };
    structureEvent?: StructureEvent;
    impulse?: Impulse;
    fvg?: ObFvgLink;
    sweep?: ObSweepLink;
    parentBlockId?: string;
    breakerEvidence?: {
        invalidationEventId: string;
        retestIndex: number;
        structureEvent?: StructureEvent;
    };
    history: OrderBlockEvent[];
}
export interface BreakerCandidateEvent extends EventTime {
    id: string;
    state: 'candidate' | 'confirmed' | 'invalidated' | 'expired';
    zoneId?: string;
}
export interface BreakerCandidate {
    id: string;
    parentBlockId: string;
    direction: ObDirection;
    low: number;
    high: number;
    createdIndex: number;
    invalidationEventId: string;
    history: BreakerCandidateEvent[];
}
export interface OrderBlockResult {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: OrderBlockParameters;
    candidates: OrderBlockCandidate[];
    zones: OrderBlockZone[];
    breakerCandidates: BreakerCandidate[];
    events: OrderBlockEvent[];
}
/** Снимок input после prepare не должен изменяться. Новые данные требуют нового prepare. */
export interface PreparedOrderBlocks {
    input: SmcInput;
    parameters: OrderBlockParameters;
    structures: StructureEvent[];
    impulses: Impulse[];
    fvgs: FvgZone[];
    sweeps: ObSweepLink[];
}
export interface OrderBlockStats {
    candidates: number;
    zones: number;
    zoneVisits: number;
    maxWatched: number;
}
