// Замороженная реализация 4f782403ec363c51cfc19b494836d1e7271e6111; переименована только точка входа и пути импортов.
import { closedPrefix, epsilon, identity, positiveInteger, validateInput } from '../../src/trading-intelligence/smc/contracts';
import type { EventTime, Pivot, SmcInput } from '../../src/trading-intelligence/smc/contracts';
import { pivots } from '../../src/trading-intelligence/smc/pivots';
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
    const unit = (value: number) => { if (!Number.isFinite(value) || value < 0 || value > 1)
        throw new RangeError('Invalid retracement coefficient'); };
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
export function referenceDealingRanges(input: SmcInput, options: DealingRangeOptions = {}): DealingRangeResult {
    validateInput(input);
    const parameters = dealingRangeParameters(options), { length, arrivals } = closedPrefix(input);
    const confirmedPivots = pivots(input, { left: parameters.left, right: parameters.right, scale: 'swing', equalPolicy: 'reject' }).filter(p => p.status === 'confirmed');
    const key = identity(input, { ...parameters, tickSize: input.tickSize }, 'dealing-range');
    const result: DealingRangeResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize, parameters, confirmedPivots, ranges: [], events: [], observations: [], exclusions: [] };
    const stamp = (index: number) => ({ index, confirmedAt: input.bars[index].closeTime, availableAt: arrivals[index] });
    const record = (range: DealingRangeVersion, kind: DealingRangeEventKind, index: number) => {
        const close = input.bars[index].close;
        const event: DealingRangeEvent = { id: `${range.activationId}/${kind}/${index}`, rangeId: range.id, kind, ...stamp(index), occurredAt: input.bars[index].time, close, position: classifyDealingRangePrice(input, range.low, range.high, close) };
        range.history.push(event);
        result.events.push(event);
    };
    const observe = (range: DealingRangeVersion, index: number) => {
        const price = input.bars[index].close, position = classifyDealingRangePrice(input, range.low, range.high, price), tol = epsilon(input, range.low, range.high);
        result.observations.push({ rangeId: range.id, ...stamp(index), price, position, inOte: position !== 'above-range' && position !== 'below-range' && price >= range.ote.low - tol && price <= range.ote.high + tol });
    };
    let cursor = 0, active: DealingRangeVersion | undefined;
    const pair: Pivot[] = [];
    for (let index = 0; index < length; index++) {
        if (active) {
            const pos = classifyDealingRangePrice(input, active.low, active.high, input.bars[index].close);
            if (pos === 'above-range' || pos === 'below-range') {
                observe(active, index);
                record(active, pos === 'above-range' ? 'broken-up' : 'broken-down', index);
                active = undefined;
            }
        }
        while (cursor < confirmedPivots.length && confirmedPivots[cursor].confirmationIndex === index) {
            const pivot = confirmedPivots[cursor++];
            if (confirmedPivots[cursor]?.index === pivot.index) {
                const other = confirmedPivots[cursor++];
                result.exclusions.push({ ...stamp(index), pivotIds: [pivot.id, other.id], reason: 'ambiguous-same-index' });
                continue;
            }
            if (pair.at(-1)?.kind === pivot.kind)
                pair[pair.length - 1] = pivot;
            else {
                pair.push(pivot);
                if (pair.length > 2)
                    pair.shift();
            }
            if (pair.length < 2)
                continue;
            if (active) {
                record(active, 'superseded', index);
                active = undefined;
            }
            const [start, end] = pair, lowPivot = start.kind === 'low' ? start : end, highPivot = start.kind === 'high' ? start : end;
            const low = lowPivot.price, high = highPivot.price, width = high - low;
            if (!(width > 0) || !Number.isFinite(width)) {
                result.exclusions.push({ ...stamp(index), pivotIds: pair.map(p => p.id), reason: 'invalid-geometry' });
                continue;
            }
            const pos = classifyDealingRangePrice(input, low, high, input.bars[index].close);
            if (pos === 'above-range' || pos === 'below-range') {
                result.exclusions.push({ ...stamp(index), pivotIds: pair.map(p => p.id), reason: 'outside-on-confirmation' });
                continue;
            }
            const direction = end.kind === 'high' ? 'ascending' : 'descending', project = (r: number) => direction === 'ascending' ? high - width * r : low + width * r;
            const a = project(parameters.ote.start), b = project(parameters.ote.end), id = `${key}/pair/${JSON.stringify([start.id, end.id])}`;
            active = { id, activationId: `${id}/activation/${index}`, ...stamp(index), startPivotId: start.id, endPivotId: end.id, lowPivotId: lowPivot.id, highPivotId: highPivot.id, startIndex: start.index, endIndex: end.index,
                direction, low, high, width, eq: low + width / 2, fibonacci: parameters.fibonacci.map(r => ({ ratio: r, price: project(r) })), ote: { low: Math.min(a, b), high: Math.max(a, b), ratio: parameters.ote.level, level: project(parameters.ote.level) }, history: [] };
            result.ranges.push(active);
            record(active, 'created', index);
        }
        if (active)
            observe(active, index);
    }
    return result;
}
