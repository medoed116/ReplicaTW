import { createDealingRangeCore } from './dealing-range-core';
import { closedPrefix, epsilon, positiveInteger, validateInput } from './contracts';
import type { EventTime, Pivot, SmcInput } from './contracts';
import { pivots } from './pivots';
export interface DealingRangeOptions {
    left?: number;
    right?: number;
    fibonacci?: readonly number[];
    ote?: {
        start?: number;
        end?: number;
        level?: number;
    };
}
export interface DealingRangeParameters {
    left: number;
    right: number;
    scale: 'swing';
    equalPolicy: 'reject';
    fibonacci: number[];
    ote: {
        start: number;
        end: number;
        level: number;
    };
}
export type DealingRangePosition = 'premium' | 'discount' | 'equilibrium' | 'above-range' | 'below-range';
export type DealingRangeEventKind = 'created' | 'superseded' | 'broken-up' | 'broken-down';
export interface DealingRangeEvent extends EventTime {
    id: string;
    rangeId: string;
    kind: DealingRangeEventKind;
    occurredAt: number;
    close: number;
    position: DealingRangePosition;
}
export interface DealingRangeVersion extends EventTime {
    id: string;
    activationId: string;
    startPivotId: string;
    endPivotId: string;
    lowPivotId: string;
    highPivotId: string;
    startIndex: number;
    endIndex: number;
    direction: 'ascending' | 'descending';
    low: number;
    high: number;
    width: number;
    eq: number;
    fibonacci: {
        ratio: number;
        price: number;
    }[];
    ote: {
        low: number;
        high: number;
        ratio: number;
        level: number;
    };
    history: DealingRangeEvent[];
}
export interface DealingRangeObservation extends EventTime {
    rangeId: string;
    price: number;
    position: DealingRangePosition;
    inOte: boolean;
}
export interface DealingRangeExclusion extends EventTime {
    pivotIds: string[];
    reason: 'ambiguous-same-index' | 'invalid-geometry' | 'outside-on-confirmation';
}
export interface DealingRangeResult {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: DealingRangeParameters;
    confirmedPivots: Pivot[];
    ranges: DealingRangeVersion[];
    events: DealingRangeEvent[];
    observations: DealingRangeObservation[];
    exclusions: DealingRangeExclusion[];
}
export function dealingRangeParameters(options: DealingRangeOptions = {}): DealingRangeParameters {
    if (!options || typeof options !== 'object' || Array.isArray(options))
        throw new RangeError('Invalid range options');
    if (options.ote !== undefined && (!options.ote || typeof options.ote !== 'object' || Array.isArray(options.ote)))
        throw new RangeError('Invalid OTE');
    for (const value of [options.left, options.right, options.ote?.start, options.ote?.end, options.ote?.level])
        if (value !== undefined && typeof value !== 'number')
            throw new RangeError('Expected number');
    if (options.fibonacci === null)
        throw new RangeError('Invalid Fibonacci');
    const coefficients = options.fibonacci ?? [0, .25, .5, .62, .705, .81, 1];
    if (!Array.isArray(coefficients))
        throw new RangeError('Invalid Fibonacci');
    const unit = (value: number) => {
        if (!Number.isFinite(value) || value < 0 || value > 1)
            throw new RangeError('Invalid retracement coefficient');
    };
    Array.from(coefficients).forEach(unit);
    const ote = { start: options.ote?.start ?? .62, end: options.ote?.end ?? .81, level: options.ote?.level ?? .705 };
    Object.values(ote).forEach(unit);
    if (ote.start >= ote.end || ote.level < ote.start || ote.level > ote.end)
        throw new RangeError('Invalid OTE interval');
    const p: DealingRangeParameters = { left: options.left ?? 2, right: options.right ?? 2, scale: 'swing', equalPolicy: 'reject',
        fibonacci: [...new Set(coefficients.map(r => r === 0 ? 0 : r))].sort((a, b) => a - b), ote };
    positiveInteger(p.left);
    positiveInteger(p.right);
    return p;
}
export function classifyDealingRangePrice(input: SmcInput, low: number, high: number, price: number): DealingRangePosition {
    if (![low, high, price, input.tickSize].every(Number.isFinite) || input.tickSize <= 0 || !(high > low) || !Number.isFinite(high - low))
        throw new RangeError('Invalid range price');
    const tol = epsilon(input, low, high), eq = low + (high - low) / 2;
    if (price > high + tol)
        return 'above-range';
    if (price < low - tol)
        return 'below-range';
    if (Math.abs(price - eq) <= tol)
        return 'equilibrium';
    return price > eq ? 'premium' : 'discount';
}
export function dealingRanges(input: SmcInput, options: DealingRangeOptions = {}): DealingRangeResult {
    validateInput(input);
    const parameters = dealingRangeParameters(options), { length, arrivals } = closedPrefix(input);
    const confirmed = pivots(input, { left: parameters.left, right: parameters.right, scale: 'swing', equalPolicy: 'reject' }).filter(p => p.status === 'confirmed');
    const core = createDealingRangeCore(input, parameters);
    let cursor = 0;
    for (let index = 0; index < length; index++) {
        const next = [];
        while (cursor < confirmed.length && confirmed[cursor].confirmationIndex === index)
            next.push(confirmed[cursor++]);
        core.push(input.bars[index], arrivals[index], next);
    }
    return core.result;
}
