import { closedPrefix, nonnegative, positiveInteger, validateInput } from './contracts';
import type { DisplacementOptions, EventTime, FvgZone, SmcInput } from './contracts';
import { fairValueGaps } from './fvg';
import { createBprCore } from './bpr-core';
import type { FvgChange } from './fvg-core';
export interface BprOptions {
    minFvgTicks?: number;
    fvgDisplacement?: DisplacementOptions;
    minWidthTicks?: number;
    maxFormationDistanceBars?: number;
    maxAgeBars?: number;
    membershipMode?: 'simultaneously-active';
    parentPolicy?: 'independent';
}
export interface BprParameters {
    minFvgTicks: number;
    fvgDisplacement: DisplacementOptions | null;
    minWidthTicks: number;
    maxFormationDistanceBars?: number;
    maxAgeBars?: number;
    membershipMode: 'simultaneously-active';
    parentPolicy: 'independent';
}
export type BprPosition = 'above' | 'below' | 'inside' | 'boundary';
export type BprState = 'fresh' | 'touched' | 'inside' | 'above' | 'below' | 'expired';
export type BprEventKind = 'created' | 'touch' | 'enter' | 'exit-up' | 'exit-down' | 'gap-up' | 'gap-down' | 'range-span' | 'expired';
export interface BprEvent extends EventTime {
    id: string;
    zoneId: string;
    pairId: string;
    activationId: string;
    occurredAt: number;
    state: BprState;
    kind: BprEventKind;
    position: BprPosition | null;
    overlap: boolean;
    gap: boolean;
    touchesLow: boolean;
    touchesHigh: boolean;
    coversRange: boolean;
    simultaneousId: string;
    intrabarOrder: 'unknown';
}
export interface BprZone extends EventTime {
    id: string;
    pairId: string;
    activationId: string;
    confirmationIndex: number;
    createdAt: number;
    bullishFvgId: string;
    bearishFvgId: string;
    firstParentId: string;
    lastParentId: string;
    parentConfirmationIndices: [
        number,
        number
    ];
    direction: 'neutral';
    lastParentDirection: FvgZone['direction'];
    low: number;
    high: number;
    width: number;
    ce: number;
    history: BprEvent[];
}
export interface BprResult {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: BprParameters;
    sourceFvgs: FvgZone[];
    zones: BprZone[];
    events: BprEvent[];
}
export function bprParameters(options: BprOptions = {}): BprParameters {
    if (!options || typeof options !== 'object' || Array.isArray(options))
        throw new RangeError('Invalid BPR options');
    for (const value of [options.minFvgTicks, options.minWidthTicks, options.maxFormationDistanceBars, options.maxAgeBars]) {
        if (value !== undefined && typeof value !== 'number')
            throw new RangeError('Expected numeric option');
    }
    const d = options.fvgDisplacement;
    if (d !== undefined && (!d || typeof d !== 'object' || Array.isArray(d)))
        throw new RangeError('Invalid displacement');
    if (options.membershipMode !== undefined && options.membershipMode !== 'simultaneously-active')
        throw new RangeError('Unsupported membership mode');
    if (options.parentPolicy !== undefined && options.parentPolicy !== 'independent')
        throw new RangeError('Unsupported parent policy');
    const p: BprParameters = { minFvgTicks: options.minFvgTicks ?? 1,
        fvgDisplacement: d ? { period: d.period, bodyRatio: d.bodyRatio, atrMultiple: d.atrMultiple } : null,
        minWidthTicks: options.minWidthTicks ?? 1, maxFormationDistanceBars: options.maxFormationDistanceBars,
        maxAgeBars: options.maxAgeBars, membershipMode: 'simultaneously-active', parentPolicy: 'independent' };
    nonnegative(p.minFvgTicks);
    nonnegative(p.minWidthTicks);
    if (p.maxAgeBars !== undefined)
        positiveInteger(p.maxAgeBars);
    if (p.maxFormationDistanceBars !== undefined && (!Number.isSafeInteger(p.maxFormationDistanceBars) || p.maxFormationDistanceBars < 0))
        throw new RangeError('Invalid formation distance');
    return p;
}
export function balancedPriceRanges(input: SmcInput, options: BprOptions = {}): BprResult {
    validateInput(input);
    const p = bprParameters(options), { length, arrivals } = closedPrefix(input);
    nonnegative(p.minFvgTicks * input.tickSize);
    nonnegative(p.minWidthTicks * input.tickSize);
    const sources = fairValueGaps(input, p.minFvgTicks, p.fvgDisplacement ?? undefined), steps = new Map<number, FvgChange[]>();
    for (const source of sources)
        for (const t of source.transitions) {
            const changes = steps.get(t.index) ?? [];
            changes.push({ source, state: t.state });
            steps.set(t.index, changes);
        }
    const core = createBprCore(input, p, sources);
    for (let i = 0; i < length; i++)
        core.push(input.bars[i], arrivals[i], steps.get(i) ?? []);
    return core.result;
}
