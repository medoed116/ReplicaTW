import { closedPrefix, epsilon, identity, nonnegative, validateInput } from '../smc/contracts';
import type { EventTime, Pivot, PivotOptions, SmcInput, StructureEvent, StructureState } from '../smc/contracts';
import { pivots } from '../smc/pivots';
import { createStructureCore } from '../smc/structure-core';
import { pivotParameters } from '../smc/pivot-core';
export const patternKinds = ['pin', 'inside', 'outside', 'railroad', 'reversal', 'engulfing', 'false-breakout'] as const;
export type PatternKind = typeof patternKinds[number];
export type Direction = 'bullish' | 'bearish' | 'neutral';
export interface PriceActionOptions {
    patterns?: readonly PatternKind[];
    pivot?: PivotOptions;
    pin?: {
        minTailBody: number;
        maxNoseFraction: number;
        bodyZoneFraction: number;
    } | null;
    railroad?: {
        minBodyFraction: number;
        endpointTicks: number;
    } | null;
    breakTicks?: number;
    trend?: 'annotate' | 'with' | 'against';
    proximityTicks?: number | null;
}
export function priceActionParameters(options: PriceActionOptions = {}, tickSize = 1) {
    if (!options || typeof options !== 'object' || !Number.isFinite(tickSize) || tickSize <= 0)
        throw new RangeError('Invalid Price Action context');
    const requested = options.patterns ?? ['inside', 'outside', 'reversal', 'engulfing', 'false-breakout'];
    if (!Array.isArray(requested) || requested.some(k => !patternKinds.includes(k)) || new Set(requested).size !== requested.length)
        throw new RangeError('Invalid patterns');
    const patterns = patternKinds.filter(k => requested.includes(k));
    const pivot = pivotParameters(options.pivot ?? { left: 2, right: 2, scale: 'swing', equalPolicy: 'reject' });
    const fraction = (n: number) => { if (!Number.isFinite(n) || n < 0 || n > 1)
        throw new RangeError('Expected fraction 0..1'); return n; };
    const pin = options.pin == null ? null : { minTailBody: options.pin.minTailBody, maxNoseFraction: fraction(options.pin.maxNoseFraction), bodyZoneFraction: fraction(options.pin.bodyZoneFraction) };
    if (pin && (!Number.isFinite(pin.minTailBody) || pin.minTailBody < 1 || pin.bodyZoneFraction <= 0 || pin.bodyZoneFraction >= .5 || pin.maxNoseFraction >= .5))
        throw new RangeError('Invalid pin geometry');
    const railroad = options.railroad == null ? null : { minBodyFraction: fraction(options.railroad.minBodyFraction), endpointTicks: options.railroad.endpointTicks };
    if (railroad) {
        if (railroad.minBodyFraction <= 0)
            throw new RangeError('Railroad body fraction must be positive');
        nonnegative(railroad.endpointTicks);
        nonnegative(railroad.endpointTicks * tickSize);
    }
    if (patterns.includes('pin') && !pin)
        throw new RangeError('Pin Bar: задайте геометрию хвоста, носа и зоны тела');
    if (patterns.includes('railroad') && !railroad)
        throw new RangeError('Рельсы: задайте долю тела и допуск концов в тиках');
    const breakTicks = options.breakTicks ?? 0, proximityTicks = options.proximityTicks ?? null, trend = options.trend ?? 'annotate';
    nonnegative(breakTicks);
    nonnegative(breakTicks * tickSize);
    if (proximityTicks !== null) {
        nonnegative(proximityTicks);
        nonnegative(proximityTicks * tickSize);
    }
    if (!['annotate', 'with', 'against'].includes(trend))
        throw new RangeError('Invalid trend filter');
    return { patterns, pivot, pin, railroad, breakTicks, trend, proximityTicks };
}
export interface PatternContext {
    trend: StructureState['trend'];
    support?: Pivot;
    resistance?: Pivot;
    structureEvent?: StructureEvent;
}
export interface PriceActionSignal extends EventTime {
    id: string;
    kind: PatternKind;
    direction: Direction;
    time: number;
    price: number;
    sourceIndices: number[];
    context: PatternContext;
    levelId?: string;
}
export function priceAction(input: SmcInput, supplied: PriceActionOptions = {}) {
    validateInput(input);
    const parameters = priceActionParameters(supplied, input.tickSize), { length, arrivals } = closedPrefix(input);
    const config = { tickSize: input.tickSize, ...parameters };
    const confirmed = pivots(input, parameters.pivot).filter(p => p.status === 'confirmed');
    confirmed.sort((a, b) => a.confirmationIndex! - b.confirmationIndex! || a.index - b.index || (a.kind === 'high' ? -1 : 1));
    const core = createStructureCore(input, parameters.pivot);
    let cursor = 0, support: Pivot | undefined, resistance: Pivot | undefined, trend: StructureState['trend'] = 'unknown', structureEvent: StructureEvent | undefined;
    const signals: PriceActionSignal[] = [];
    for (let i = 0; i < length; i++) {
        const b = input.bars[i], a = input.bars[i - 1], e = epsilon(input, b.open, b.high, b.low, b.close, a?.high ?? 0, a?.low ?? 0);
        const body = Math.abs(b.close - b.open), range = b.high - b.low, top = Math.max(b.open, b.close), bottom = Math.min(b.open, b.close), upper = b.high - top, lower = bottom - b.low;
        const context = { trend, support, resistance, structureEvent };
        const emit = (kind: PatternKind, direction: Direction, level?: Pivot) => {
            if (!parameters.patterns.includes(kind))
                return;
            if (parameters.trend !== 'annotate' && (trend === 'unknown' || direction === 'neutral' || (parameters.trend === 'with' ? direction !== trend : direction === trend)))
                return;
            if (parameters.proximityTicks !== null) {
                const levels = direction === 'bullish' ? [support] : direction === 'bearish' ? [resistance] : [support, resistance];
                const distance = parameters.proximityTicks * input.tickSize;
                if (!levels.some(p => p && b.low <= p.price + distance + e && b.high >= p.price - distance - e))
                    return;
            }
            signals.push({ id: identity(input, config, `pa/${kind}/${direction}/${b.time}/${level?.id ?? ''}`), kind, direction, index: i, time: b.time, confirmedAt: b.closeTime, availableAt: arrivals[i], price: direction === 'bullish' ? b.low : b.high, sourceIndices: kind === 'pin' ? [i] : kind === 'false-breakout' ? [level!.index, i] : [i - 1, i], context, ...(level ? { levelId: level.id } : {}) });
        };
        if (range > e && body > e && parameters.pin) {
            const p = parameters.pin;
            if (lower + e >= p.minTailBody * body && upper <= p.maxNoseFraction * range + e && b.high - bottom <= p.bodyZoneFraction * range + e)
                emit('pin', 'bullish');
            if (upper + e >= p.minTailBody * body && lower <= p.maxNoseFraction * range + e && top - b.low <= p.bodyZoneFraction * range + e)
                emit('pin', 'bearish');
        }
        if (a) {
            if (b.high < a.high - e && b.low > a.low + e)
                emit('inside', 'neutral');
            if (b.high > a.high + e && b.low < a.low - e)
                emit('outside', 'neutral');
            const bull = b.close > b.open + e, bear = b.close < b.open - e, prevBull = a.close > a.open + e, prevBear = a.close < a.open - e;
            if (bull && b.low < a.low - e && b.close > a.close + e)
                emit('reversal', 'bullish');
            if (bear && b.high > a.high + e && b.close < a.close - e)
                emit('reversal', 'bearish');
            const aTop = Math.max(a.open, a.close), aBottom = Math.min(a.open, a.close);
            if (bottom <= aBottom + e && top >= aTop - e && (bottom < aBottom - e || top > aTop + e)) {
                if (bull && prevBear)
                    emit('engulfing', 'bullish');
                if (bear && prevBull)
                    emit('engulfing', 'bearish');
            }
            const p = parameters.railroad, aRange = a.high - a.low;
            if (p && range > e && aRange > e && body + e >= p.minBodyFraction * range && Math.abs(a.close - a.open) + e >= p.minBodyFraction * aRange && Math.abs(a.open - b.close) <= p.endpointTicks * input.tickSize + e && Math.abs(a.close - b.open) <= p.endpointTicks * input.tickSize + e) {
                if (bull && prevBear)
                    emit('railroad', 'bullish');
                if (bear && prevBull)
                    emit('railroad', 'bearish');
            }
            const distance = parameters.breakTicks * input.tickSize;
            if (support && a.close >= support.price - e && b.open >= support.price - e && support.price - b.low > e && support.price - b.low + e >= distance && b.close >= support.price - e)
                emit('false-breakout', 'bullish', support);
            if (resistance && a.close <= resistance.price + e && b.open <= resistance.price + e && b.high - resistance.price > e && b.high - resistance.price + e >= distance && b.close <= resistance.price + e)
                emit('false-breakout', 'bearish', resistance);
        }
        // Закрытие расходует прежний уровень; подтверждения текущего бара доступны лишь следующему паттерну.
        if (support && b.close < support.price - e)
            support = undefined;
        if (resistance && b.close > resistance.price + e)
            resistance = undefined;
        const next: Pivot[] = [];
        while (cursor < confirmed.length && confirmed[cursor].confirmationIndex === i) {
            const p = confirmed[cursor++];
            next.push(p);
            if (p.kind === 'high')
                resistance = b.close <= p.price + e ? p : undefined;
            else
                support = b.close >= p.price - e ? p : undefined;
        }
        const from = core.result.events.length;
        core.push(b, arrivals[i], next);
        trend = core.result.trend;
        for (let j = from; j < core.result.events.length; j++)
            if (['BOS', 'CHoCH'].includes(core.result.events[j].kind))
                structureEvent = core.result.events[j];
    }
    return { parameters, processedBars: length, signals };
}
