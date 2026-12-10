import type { EventTime, Pivot, PivotOptions } from './contracts';
export type LiquiditySide = 'BSL' | 'SSL';
export type LiquidityState = 'active' | 'touched' | 'swept' | 'broken' | 'retested' | 'invalidated' | 'expired';
export interface LiquidityOptions {
    pivots?: readonly PivotOptions[];
    tolerance?: {
        mode: 'ticks' | 'percent' | 'atr';
        value: number;
        atrPeriod?: number;
    };
    minMembers?: number;
    minDistanceBars?: number;
    maxDistanceBars?: number;
    maxGroupAgeBars?: number;
    maxAgeBars?: number;
    penetrationTicks?: number;
    sweepReturnTicks?: number;
    runTicks?: number;
    runComparison?: 'at-least' | 'beyond';
    invalidationTicks?: number;
    reactivateAfterSweepBars?: number;
}
export interface LiquidityParameters {
    pivots: readonly PivotOptions[];
    tolerance: {
        mode: 'ticks' | 'percent' | 'atr';
        value: number;
        atrPeriod: number;
    };
    minMembers: number;
    minDistanceBars: number;
    maxDistanceBars?: number;
    maxGroupAgeBars?: number;
    maxAgeBars?: number;
    penetrationTicks: number;
    sweepReturnTicks: number;
    runTicks: number;
    runComparison: 'at-least' | 'beyond';
    invalidationTicks: number;
    reactivateAfterSweepBars?: number;
}
export interface LiquidityGeometry extends EventTime {
    id: string;
    revision: number;
    low: number;
    high: number;
    referencePrice: number;
    memberCount: number;
    classification: 'single' | 'EQH' | 'EQL' | 'RELATIVE_EQH' | 'RELATIVE_EQL';
    addedPivots: readonly Pivot[];
    toleranceUsed: number;
}
export interface LiquidityActivation extends EventTime {
    id: string;
    zoneId: string;
    geometryId: string;
    previousId?: string;
    reason: 'created' | 'expanded' | 'reset';
}
export interface LiquidityEvent extends EventTime {
    id: string;
    zoneId: string;
    levelId: string;
    geometryId: string;
    sourceIndex: number;
    occurredAt: number;
    side: LiquiditySide;
    state: LiquidityState;
    overlap: boolean;
    gap: boolean;
    kind: 'created' | 'expanded' | 'activated' | 'touch' | 'wick' | 'sweep' | 'run' | 'retest' | 'invalidated' | 'expired' | 'gap' | 'sealed';
    simultaneousId: string;
    intrabarOrder: 'unknown';
}
export interface LiquidityZone {
    id: string;
    side: LiquiditySide;
    scale: PivotOptions['scale'];
    source: 'single' | 'group';
    originIndex: number;
    originTime: number;
    createdIndex: number;
    geometries: LiquidityGeometry[];
    activations: LiquidityActivation[];
    history: LiquidityEvent[];
}
export interface LiquidityResult {
    symbol: string;
    timeframe: string;
    version: string;
    /** Шаг цены, использованный для порогов, epsilon и контекста идентичности. */
    tickSize: number;
    parameters: LiquidityParameters;
    zones: LiquidityZone[];
    events: LiquidityEvent[];
}
export interface LiquidityStats {
    zones: number;
    maxWatched: number;
    zoneVisits: number;
    groupVisits: number;
    contactChecks: number;
}
