import type { StructureCoreChange } from './structure-changes';
import { epsilon, identity, nonnegative } from './contracts';
import type { Pivot, PivotOptions, SmcInput, SmcBar, StructureEvent, StructureLevel, StructureOptions, StructureState } from './contracts';
export function structureParameters(input: SmcInput, supplied: StructureOptions | number = {}) {
    // Числовая сигнатура PR80 сохраняет строгое превышение прежнего порога.
    const options = typeof supplied === 'number'
        ? { equalToleranceTicks: supplied, breakTicks: supplied, breakComparison: 'beyond' as const, changeLevel: 'last' as const }
        : { equalToleranceTicks: 1, breakTicks: 1, breakComparison: 'at-least' as const, changeLevel: 'last' as const, ...supplied };
    nonnegative(options.equalToleranceTicks);
    nonnegative(options.breakTicks);
    nonnegative(options.equalToleranceTicks * input.tickSize);
    nonnegative(options.breakTicks * input.tickSize);
    if (!['at-least', 'beyond'].includes(options.breakComparison) || !['last', 'protected'].includes(options.changeLevel))
        throw new RangeError('Invalid structure options');
    return options;
}
export function createStructureCore(input: SmcInput, pivotOptions: PivotOptions, supplied: StructureOptions | number = {}, notify?: (change: StructureCoreChange) => void) {
    const options = structureParameters(input, supplied);
    let current: SmcBar, arrival = 0, count = 0;
    const config = { pivotOptions, ...options, tickSize: input.tickSize };
    const events: StructureEvent[] = [], states: StructureState[] = [];
    let high: Pivot | undefined, low: Pivot | undefined;
    let highLevel: StructureLevel | undefined, lowLevel: StructureLevel | undefined;
    let protectedHighLevel: StructureLevel | undefined, protectedLowLevel: StructureLevel | undefined;
    let highLabel = '', lowLabel = '', trend: StructureState['trend'] = 'unknown';
    // Пробой расходует активацию, а не сам экстремум навсегда.
    const broken = new Set<string>();
    const activate = (pivot: Pivot, role: StructureLevel['role'], index: number): StructureLevel => {
        const level: StructureLevel = { id: identity(input, config, `level/${role}/${pivot.id}/${index}`), pivot, role, index, confirmedAt: current.closeTime, availableAt: arrival };
        notify?.({ kind: 'level', value: level });
        return level;
    };
    const protect = (pivot: Pivot | undefined, previous: StructureLevel | undefined, index: number): StructureLevel | undefined => {
        if (!pivot)
            return undefined;
        const close = current.close, tolerance = epsilon(input, close, pivot.price);
        // Защита должна находиться на удерживаемой стороне текущего закрытия.
        if (pivot.kind === 'high' ? close > pivot.price + tolerance : close < pivot.price - tolerance)
            return undefined;
        if (previous?.pivot.id === pivot.id && !broken.has(previous.id))
            return previous;
        return activate(pivot, 'protected', index);
    };
    const append = (pivot: Pivot, kind: StructureEvent['kind'], direction: StructureEvent['direction'], index: number, level?: StructureLevel) => {
        events.push({ id: identity(input, config, `${level?.id ?? pivot.id}/${kind}`), kind, direction, index,
            confirmedAt: current.closeTime, availableAt: arrival, price: pivot.price, pivotId: pivot.id, pivotTime: pivot.time,
            ...(level ? { levelId: level.id } : {}),
        });
        notify?.({ kind: 'event', from: events.length - 1, value: events[events.length - 1] });
    };
    const crosses = (level: StructureLevel | undefined, close: number): level is StructureLevel => {
        if (!level || broken.has(level.id))
            return false;
        const pivot = level.pivot;
        const distance = pivot.kind === 'high' ? close - pivot.price : pivot.price - close;
        const tolerance = epsilon(input, close, pivot.price), minimum = options.breakTicks * input.tickSize;
        return distance > tolerance && (options.breakComparison === 'beyond' ? distance > minimum + tolerance : distance + tolerance >= minimum);
    };
    return { push(bar: SmcBar, availableAt: number, confirmed: readonly Pivot[]): void {
            current = bar;
            arrival = availableAt;
            const index = count++;
            for (const pivot of confirmed) {
                notify?.({ kind: 'pivot', value: pivot });
                const previous = pivot.kind === 'high' ? high : low;
                if (previous) {
                    const delta = pivot.price - previous.price;
                    const equal = Math.abs(delta) <= options.equalToleranceTicks * input.tickSize + epsilon(input, pivot.price, previous.price);
                    const kind = pivot.kind === 'high' ? (equal ? 'EH' : delta > 0 ? 'HH' : 'LH') : (equal ? 'EL' : delta > 0 ? 'HL' : 'LL');
                    append(pivot, kind, 'neutral', index);
                    if (pivot.kind === 'high')
                        highLabel = kind;
                    else
                        lowLabel = kind;
                }
                if (pivot.kind === 'high') {
                    high = pivot;
                    highLevel = activate(pivot, 'structural', index);
                }
                else {
                    low = pivot;
                    lowLevel = activate(pivot, 'structural', index);
                }
                if (trend === 'unknown' && highLabel === 'HH' && lowLabel === 'HL') {
                    trend = 'bullish';
                    protectedLowLevel = protect(low, protectedLowLevel, index);
                }
                if (trend === 'unknown' && highLabel === 'LH' && lowLabel === 'LL') {
                    trend = 'bearish';
                    protectedHighLevel = protect(high, protectedHighLevel, index);
                }
            }
            // Оба кандидата определяются по одному состоянию до применения пробоя.
            const upLevel: StructureLevel | undefined = options.changeLevel === 'protected' && trend === 'bearish' ? protectedHighLevel : highLevel;
            const downLevel: StructureLevel | undefined = options.changeLevel === 'protected' && trend === 'bullish' ? protectedLowLevel : lowLevel;
            const up: StructureLevel | undefined = crosses(upLevel, bar.close) ? upLevel : undefined;
            const down: StructureLevel | undefined = crosses(downLevel, bar.close) ? downLevel : undefined;
            // CHoCH имеет приоритет перед BOS при пересечённой геометрии уровней.
            const selected: StructureLevel | undefined = trend === 'bullish' ? down ?? up : up ?? down;
            // Каждый обычный уровень расходуется при первом закрытом пробое, даже если
            // режим protected не использовал его для CHoCH. Позднего BOS по нему не будет.
            if (crosses(highLevel, bar.close)) {
                broken.add(highLevel.id);
                highLevel = undefined;
            }
            if (crosses(lowLevel, bar.close)) {
                broken.add(lowLevel.id);
                lowLevel = undefined;
            }
            // Даже в режиме last пересечённая защита перестаёт быть действующей.
            if (crosses(protectedHighLevel, bar.close)) {
                broken.add(protectedHighLevel.id);
                protectedHighLevel = undefined;
            }
            if (crosses(protectedLowLevel, bar.close)) {
                broken.add(protectedLowLevel.id);
                protectedLowLevel = undefined;
            }
            if (selected && trend !== 'unknown') {
                const direction: 'bullish' | 'bearish' = selected.pivot.kind === 'high' ? 'bullish' : 'bearish';
                broken.add(selected.id);
                append(selected.pivot, direction === trend ? 'BOS' : 'CHoCH', direction, index, selected);
                trend = direction;
                if (direction === 'bullish') {
                    protectedLowLevel = protect(low, protectedLowLevel, index);
                    protectedHighLevel = undefined;
                }
                else {
                    protectedHighLevel = protect(high, protectedHighLevel, index);
                    protectedLowLevel = undefined;
                }
            }
            states.push({ index, confirmedAt: bar.closeTime, availableAt: arrival, trend, high, low,
                protectedHigh: protectedHighLevel?.pivot, protectedLow: protectedLowLevel?.pivot,
                highLevel, lowLevel, protectedHighLevel, protectedLowLevel,
            });
            notify?.({ kind: 'state', from: states.length - 1, value: states[states.length - 1] });
        },
        get result() { return { events, states, trend, protectedHigh: protectedHighLevel?.pivot, protectedLow: protectedLowLevel?.pivot }; }
    };
}
