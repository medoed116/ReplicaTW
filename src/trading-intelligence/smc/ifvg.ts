import { closedPrefix, nonnegative, positiveInteger, validateInput } from './contracts';
import type { DisplacementOptions, EventTime, FvgZone, SmcInput } from './contracts';
import { fairValueGaps } from './fvg';
import { createIfvgCore } from './ifvg-core';
export interface IfvgOptions {
    minFvgTicks?: number;
    fvgDisplacement?: DisplacementOptions;
    breakTicks?: number;
    breakComparison?: 'at-least' | 'beyond';
    retestDepthTicks?: number;
    sourceMaxAgeBars?: number;
    candidateWaitBars?: number;
    maxAgeBars?: number;
}
export interface IfvgParameters {
    minFvgTicks: number;
    fvgDisplacement: DisplacementOptions | null;
    breakTicks: number;
    breakComparison: 'at-least' | 'beyond';
    retestDepthTicks: number;
    sourceMaxAgeBars?: number;
    candidateWaitBars: number;
    maxAgeBars?: number;
}
export type IfvgDirection = 'bullish' | 'bearish';
export type IfvgState = 'active' | 'candidate' | 'confirmed' | 'fresh' | 'tested' | 'partial' | 'full' | 'invalidated' | 'expired';
export interface IfvgEvent extends EventTime {
    id: string;
    ownerId: string;
    occurredAt: number;
    state: IfvgState;
    kind: IfvgState;
    depth: number;
    barDepth: number;
    overlap: boolean;
    gap: boolean;
    simultaneousId: string;
    intrabarOrder: 'unknown';
}
export interface IfvgObservation {
    id: string;
    sourceFvgId: string;
    confirmationIndex: number;
    history: IfvgEvent[];
}
export interface IfvgCandidate {
    id: string;
    sourceFvgId: string;
    sourceInvalidationId: string;
    direction: IfvgDirection;
    low: number;
    high: number;
    ce: number;
    createdIndex: number;
    history: IfvgEvent[];
}
export interface IfvgZone extends IfvgCandidate {
    candidateId: string;
    activationId: string;
}
export interface IfvgResult {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: IfvgParameters;
    sourceFvgs: FvgZone[];
    observations: IfvgObservation[];
    candidates: IfvgCandidate[];
    zones: IfvgZone[];
}
export function ifvgParameters(options: IfvgOptions = {}): IfvgParameters {
    if (!options || typeof options !== 'object' || Array.isArray(options))
        throw new RangeError('Invalid IFVG options');
    for (const value of [options.minFvgTicks, options.breakTicks, options.retestDepthTicks,
        options.sourceMaxAgeBars, options.candidateWaitBars, options.maxAgeBars]) {
        if (value !== undefined && typeof value !== 'number')
            throw new RangeError('Expected numeric option');
    }
    if (options.fvgDisplacement !== undefined && (!options.fvgDisplacement || typeof options.fvgDisplacement !== 'object'))
        throw new RangeError('Invalid displacement options');
    if (options.breakComparison !== undefined && !['at-least', 'beyond'].includes(options.breakComparison))
        throw new RangeError('Invalid break comparison');
    const d = options.fvgDisplacement;
    const p: IfvgParameters = { minFvgTicks: options.minFvgTicks ?? 1,
        fvgDisplacement: d ? { period: d.period, bodyRatio: d.bodyRatio, atrMultiple: d.atrMultiple } : null,
        breakTicks: options.breakTicks ?? 0, breakComparison: options.breakComparison ?? 'at-least',
        retestDepthTicks: options.retestDepthTicks ?? 0, sourceMaxAgeBars: options.sourceMaxAgeBars,
        candidateWaitBars: options.candidateWaitBars ?? 10, maxAgeBars: options.maxAgeBars };
    for (const n of [p.minFvgTicks, p.breakTicks, p.retestDepthTicks])
        nonnegative(n);
    for (const n of [p.candidateWaitBars, p.sourceMaxAgeBars, p.maxAgeBars])
        if (n !== undefined)
            positiveInteger(n);
    if (!['at-least', 'beyond'].includes(p.breakComparison))
        throw new RangeError('Invalid break comparison');
    return p;
}
/** Отдельное наблюдение, использующее общее последовательное ядро. */
export function inverseFairValueGaps(input: SmcInput, options: IfvgOptions = {}): IfvgResult {
    validateInput(input);
    const p = ifvgParameters(options), { length, arrivals } = closedPrefix(input);
    for (const n of [p.breakTicks, p.retestDepthTicks, p.minFvgTicks])
        nonnegative(n * input.tickSize);
    const sources = fairValueGaps(input, p.minFvgTicks, p.fvgDisplacement ?? undefined), core = createIfvgCore(input, p, sources);
    for (let i = 0; i < length; i++)
        core.push(input.bars[i], arrivals[i]);
    return core.result;
}
