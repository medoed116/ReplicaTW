import type {LiquidityCoreChange} from './liquidity-changes';
import { epsilon, identity, nonnegative } from './contracts';
import type { Pivot, SmcInput, SmcBar } from './contracts';
import { PriceQueue } from './price-queue';
import { LiquidityIndex } from './liquidity-index';
import { liquidityParameters } from './liquidity-options';
import type { LiquidityActivation, LiquidityEvent, LiquidityGeometry, LiquidityOptions, LiquidityResult, LiquiditySide, LiquidityState, LiquidityStats, LiquidityZone } from './liquidity-types';
interface Group {
    id: string;
    stream: string;
    seed: Pivot;
    last: Pivot;
    cap: number;
    low: number;
    high: number;
    mean: number;
    count: number;
    initial: Pivot[];
    open: boolean;
    deadline?: number;
    runtime?: Runtime;
}
interface Runtime {
    zone: LiquidityZone;
    geometry: LiquidityGeometry;
    activation: LiquidityActivation;
    state: LiquidityState;
    contact: boolean;
    swept: boolean;
    wick: boolean;
    gap: boolean;
    group?: Group;
}
interface Timer {
    at: number;
    id: string;
    levelId?: string;
    group?: Group;
}
const timerBefore = (a: Timer, b: Timer) => a.at < b.at || a.at === b.at && a.id < b.id;
export function createLiquidityCore(input: SmcInput, supplied: LiquidityOptions = {}, stats?: LiquidityStats, notify?: (change:LiquidityCoreChange)=>void) {
    const parameters = liquidityParameters(supplied);
    let current: SmcBar, arrival = 0, count = 0, previousAtr: number | undefined;
    for (const value of [parameters.penetrationTicks, parameters.sweepReturnTicks, parameters.runTicks, parameters.invalidationTicks])
        nonnegative(value * input.tickSize);
    const key = identity(input, { ...parameters, tickSize: input.tickSize }, 'liquidity');
    const result: LiquidityResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize, parameters, zones: [], events: [] };
    // Точечные фронты разнесены по направлению выборки. Смешение полупрямых
    // в одном дереве лишало бы поддеревья возможности отсечения по min/max.
    const upward = new LiquidityIndex<Runtime>(), downward = new LiquidityIndex<Runtime>();
    const resetUpper = new LiquidityIndex<Runtime>(), resetLower = new LiquidityIndex<Runtime>();
    const groupIndices = new Map<string, LiquidityIndex<Group>>(), runtimes = new Map<string, Runtime>(), contacts = new Map<string, Runtime>();
    const expirations = new PriceQueue<Timer>(timerBefore), groupDeadlines = new PriceQueue<Timer>(timerBefore), resets = new PriceQueue<Timer>(timerBefore);
    if (stats)
        Object.assign(stats, { zones: 0, maxWatched: 0, zoneVisits: 0, groupVisits: 0, contactChecks: 0 });
    const time = (index: number) => ({ index, confirmedAt: current.closeTime, availableAt: arrival });
    const tolerance = (pivot: Pivot, index: number): number | undefined => {
        let value: number | undefined;
        if (parameters.tolerance.mode === 'ticks')
            value = parameters.tolerance.value * input.tickSize;
        else if (parameters.tolerance.mode === 'percent')
            value = Math.abs(pivot.price) * (parameters.tolerance.value / 100);
        else {
            const baseline = previousAtr;
            value = baseline === undefined ? undefined : baseline * parameters.tolerance.value;
        }
        if (value !== undefined)
            nonnegative(value);
        return value;
    };
    const indexFor = (stream: string) => {
        let index = groupIndices.get(stream);
        if (!index) {
            index = new LiquidityIndex<Group>();
            groupIndices.set(stream, index);
        }
        return index;
    };
    const seal = (group?: Group, index?: number): void => {
        if (group?.open) {
            group.open = false;
            indexFor(group.stream).delete(group.id);
            if (group.runtime && index !== undefined)
                emit(group.runtime, 'sealed', index);
        }
    };
    const emit = (runtime: Runtime, kind: LiquidityEvent['kind'], index: number, overlap = false, gap = false) => {
        const event: LiquidityEvent = { id: `${runtime.activation.id}/${kind}/${index}`, zoneId: runtime.zone.id, levelId: runtime.activation.id,
            geometryId: runtime.geometry.id, sourceIndex: runtime.zone.originIndex, occurredAt: current.time,
            ...time(index), side: runtime.zone.side, state: runtime.state, kind, overlap, gap, simultaneousId: `${key}/bar/${index}`, intrabarOrder: 'unknown' };
        runtime.zone.history.push(event);
        result.events.push(event);
        notify?.({kind:'event',from:result.events.length-1,historyFrom:runtime.zone.history.length-1,value:event});
    };
    const watch = (runtime: Runtime) => {
        const { low, high } = runtime.geometry, tol = epsilon(input, low, high), upper = runtime.zone.side === 'BSL';
        const returning = runtime.state === 'broken' || runtime.state === 'retested';
        const above = upper !== returning;
        upward.delete(runtime.zone.id);
        downward.delete(runtime.zone.id);
        const frontier = above ? low - tol : high + tol;
        (above ? upward : downward).set(runtime.zone.id, frontier, frontier, runtime);
        if (stats)
            stats.maxWatched = Math.max(stats.maxWatched, upward.size + downward.size);
    };
    const activate = (runtime: Runtime, index: number, reason: LiquidityActivation['reason']) => {
        const previous = runtime.zone.activations.at(-1);
        runtime.activation = { id: `${runtime.zone.id}/activation/${index}/${runtime.geometry.revision}`, zoneId: runtime.zone.id,
            geometryId: runtime.geometry.id, previousId: previous?.id, reason, ...time(index) };
        runtime.zone.activations.push(runtime.activation);
        notify?.({kind:'activation',zoneId:runtime.zone.id,from:runtime.zone.activations.length-1,value:runtime.activation});
        runtime.state = 'active';
        runtime.contact = false;
        runtime.swept = false;
        runtime.wick = false;
        runtime.gap = false;
        contacts.delete(runtime.zone.id);
        resetUpper.delete(runtime.zone.id);
        resetLower.delete(runtime.zone.id);
        watch(runtime);
    };
    const geometry = (zone: LiquidityZone, index: number, low: number, high: number, mean: number, count: number, added: readonly Pivot[], cap: number): LiquidityGeometry => {
        const exact = high - low <= epsilon(input, low, high);
        return { id: `${zone.id}/geometry/${index}`, revision: zone.geometries.length, ...time(index), low, high, referencePrice: mean, memberCount: count,
            addedPivots: added.slice(), toleranceUsed: cap, classification: zone.source === 'single' ? 'single' : zone.side === 'BSL' ? (exact ? 'EQH' : 'RELATIVE_EQH') : (exact ? 'EQL' : 'RELATIVE_EQL') };
    };
    const create = (pivot: Pivot, index: number, source: 'single' | 'group', low: number, high: number, mean: number, count: number, added: readonly Pivot[], cap: number, group?: Group) => {
        const zone: LiquidityZone = { id: `${key}/${source}/${pivot.id}`, side: pivot.kind === 'high' ? 'BSL' : 'SSL', scale: pivot.options.scale, source,
            originIndex: pivot.index, originTime: pivot.time, createdIndex: index, geometries: [], activations: [], history: [] };
        notify?.({kind:'zone',from:result.zones.length,value:{id:zone.id,side:zone.side,scale:zone.scale,source:zone.source,originIndex:zone.originIndex,originTime:zone.originTime,createdIndex:zone.createdIndex,originPivotId:pivot.id}});
        const geom = geometry(zone, index, low, high, mean, count, added, cap);
        zone.geometries.push(geom);
        notify?.({kind:'geometry',zoneId:zone.id,from:0,value:geom});
        // activate присваивает метаданные до первого использования runtime.
        const runtime = { zone, geometry: geom, group } as Runtime;
        activate(runtime, index, 'created');
        runtimes.set(zone.id, runtime);
        result.zones.push(zone);
        emit(runtime, 'created', index);
        emit(runtime, 'activated', index);
        if (parameters.maxAgeBars !== undefined)
            expirations.push({ at: index + parameters.maxAgeBars + 1, id: zone.id });
        if (stats)
            stats.zones++;
        return runtime;
    };
    const finish = (runtime: Runtime, index: number, state: 'expired' | 'invalidated', overlap = false, gap = false) => {
        runtime.state = state;
        emit(runtime, state, index, overlap, gap);
        upward.delete(runtime.zone.id);
        downward.delete(runtime.zone.id);
        contacts.delete(runtime.zone.id);
        resetUpper.delete(runtime.zone.id);
        resetLower.delete(runtime.zone.id);
        seal(runtime.group);
    };
    const scheduleGroup = (group: Group) => {
        const deadlines: number[] = [];
        if (parameters.maxGroupAgeBars !== undefined)
            deadlines.push(group.seed.index + parameters.maxGroupAgeBars + group.seed.options.right + 1);
        if (parameters.maxDistanceBars !== undefined)
            deadlines.push(group.last.index + parameters.maxDistanceBars + group.seed.options.right + 1);
        if (deadlines.length) {
            group.deadline = Math.min(...deadlines);
            groupDeadlines.push({ at: group.deadline, id: group.id, group });
        }
    };
    return { result, push(bar: SmcBar, availableAt: number, confirmed: readonly Pivot[], baselineAtr?: number): void {
            current = bar;
            arrival = availableAt;
            previousAtr = baselineAtr;
            const index = count++;
            while (expirations.peek() && expirations.peek()!.at <= index) {
                const timer = expirations.pop()!, runtime = runtimes.get(timer.id)!;
                if (runtime.state !== 'expired' && runtime.state !== 'invalidated')
                    finish(runtime, index, 'expired');
            }
            while (groupDeadlines.peek() && groupDeadlines.peek()!.at <= index) {
                const timer = groupDeadlines.pop()!;
                if (timer.group!.open && timer.group!.deadline === timer.at)
                    seal(timer.group, index);
            }
            while (resets.peek() && resets.peek()!.at <= index) {
                const timer = resets.pop()!, runtime = runtimes.get(timer.id)!;
                if (runtime.state !== 'swept' || runtime.activation.id !== timer.levelId)
                    continue;
                const { low, high } = runtime.geometry, tol = epsilon(input, low, high);
                if (runtime.zone.side === 'BSL')
                    resetUpper.set(runtime.zone.id, low - tol, low - tol, runtime);
                else
                    resetLower.set(runtime.zone.id, high + tol, high + tol, runtime);
            }
            for (const runtime of contacts.values()) {
                if (stats)
                    stats.contactChecks++;
                const g = runtime.geometry, tol = epsilon(input, g.low, g.high);
                if (bar.low > g.high + tol || bar.high < g.low - tol) {
                    runtime.contact = false;
                    contacts.delete(runtime.zone.id);
                }
            }
            const selected = [...upward.query(-Infinity, bar.high), ...downward.query(bar.low, Infinity)]
                .sort((a, b) => a.zone.id.localeCompare(b.zone.id, 'en'));
            for (const runtime of selected) {
                if (stats)
                    stats.zoneVisits++;
                const g = runtime.geometry, tol = epsilon(input, g.low, g.high), upper = runtime.zone.side === 'BSL';
                const overlap = bar.low <= g.high + tol && bar.high >= g.low - tol;
                const gap = !overlap && (bar.low > g.high + tol || bar.high < g.low - tol);
                const entered = overlap && !runtime.contact;
                runtime.contact = overlap;
                if (overlap)
                    contacts.set(runtime.zone.id, runtime);
                const close = upper ? bar.close : -bar.close, outer = upper ? g.high : -g.low, near = upper ? g.low : -g.high, extreme = upper ? bar.high : -bar.low;
                const passes = (distance: number, ticks: number, inclusive = true) => distance > tol && (inclusive ? distance + tol >= ticks * input.tickSize : distance > ticks * input.tickSize + tol);
                if (runtime.state === 'broken' || runtime.state === 'retested') {
                    if (close < near - parameters.invalidationTicks * input.tickSize - tol) {
                        finish(runtime, index, 'invalidated', overlap, gap);
                        continue;
                    }
                    if (runtime.state === 'broken' && overlap && close >= outer - tol) {
                        runtime.state = 'retested';
                        emit(runtime, 'retest', index, overlap, gap);
                    }
                    else if (entered)
                        emit(runtime, 'touch', index, overlap, gap);
                }
                else if (passes(close - outer, parameters.runTicks, parameters.runComparison === 'at-least')) {
                    runtime.state = 'broken';
                    emit(runtime, 'run', index, overlap, gap);
                    seal(runtime.group);
                    resetUpper.delete(runtime.zone.id);
                    resetLower.delete(runtime.zone.id);
                    watch(runtime);
                }
                else if (!runtime.swept && passes(extreme - outer, parameters.penetrationTicks) && close <= near - parameters.sweepReturnTicks * input.tickSize + tol) {
                    runtime.state = 'swept';
                    runtime.swept = true;
                    emit(runtime, 'sweep', index, overlap, gap);
                    seal(runtime.group);
                    if (parameters.reactivateAfterSweepBars !== undefined)
                        resets.push({ at: index + parameters.reactivateAfterSweepBars, id: runtime.zone.id, levelId: runtime.activation.id });
                }
                else if (gap && !runtime.gap) {
                    runtime.gap = true;
                    emit(runtime, 'gap', index, false, true);
                }
                else if (overlap && passes(extreme - outer, parameters.penetrationTicks) && !runtime.wick) {
                    runtime.wick = true;
                    if (runtime.state !== 'swept')
                        runtime.state = 'touched';
                    emit(runtime, 'wick', index, true, false);
                }
                else if (entered) {
                    if (runtime.state !== 'swept')
                        runtime.state = 'touched';
                    emit(runtime, 'touch', index, true, false);
                }
            }
            const resetCandidates = [...resetUpper.query(bar.high, Infinity), ...resetLower.query(-Infinity, bar.low)].sort((a, b) => a.zone.id.localeCompare(b.zone.id, 'en'));
            for (const runtime of resetCandidates) {
                const g = runtime.geometry, tol = epsilon(input, g.low, g.high);
                const separate = runtime.zone.side === 'BSL' ? bar.high < g.low - tol : bar.low > g.high + tol;
                if (runtime.state === 'swept' && separate) {
                    activate(runtime, index, 'reset');
                    emit(runtime, 'activated', index);
                }
            }
            for (const pivot of confirmed) {
                notify?.({kind:'pivot',value:pivot});
                create(pivot, index, 'single', pivot.price, pivot.price, pivot.price, 1, [pivot], 0);
                const cap = tolerance(pivot, index);
                if (cap === undefined)
                    continue;
                // Предварительная выборка использует верхнюю границу epsilon. Точная
                // проверка всей группы ниже может иметь больший epsilon, чем новая цена.
                const stream = JSON.stringify(pivot.options) + '/' + pivot.kind, tree = indexFor(stream), tol = input.tickSize * 1e-6;
                const candidates = tree.query(pivot.price - tol, pivot.price + tol);
                let match: Group | undefined;
                for (const group of candidates) {
                    if (stats)
                        stats.groupVisits++;
                    const distance = pivot.index - group.last.index, span = Math.max(group.high, pivot.price) - Math.min(group.low, pivot.price);
                    if (distance < parameters.minDistanceBars || parameters.maxDistanceBars !== undefined && distance > parameters.maxDistanceBars
                        || parameters.maxGroupAgeBars !== undefined && pivot.index - group.seed.index > parameters.maxGroupAgeBars
                        || span > Math.min(group.cap, cap) + epsilon(input, group.low, group.high, pivot.price))
                        continue;
                    if (!match || Math.abs(group.mean - pivot.price) < Math.abs(match.mean - pivot.price)
                        || Math.abs(group.mean - pivot.price) === Math.abs(match.mean - pivot.price) && (group.seed.index < match.seed.index || group.seed.index === match.seed.index && group.id < match.id))
                        match = group;
                }
                if (!match) {
                    if (!Number.isFinite(pivot.price - cap) || !Number.isFinite(pivot.price + cap))
                        throw new RangeError('Tolerance band overflow');
                    const group: Group = { id: `${key}/candidate/${pivot.id}`, stream, seed: pivot, last: pivot, cap, low: pivot.price, high: pivot.price, mean: pivot.price, count: 1, initial: [pivot], open: true };
                    tree.set(group.id, pivot.price - cap, pivot.price + cap, group);
                    scheduleGroup(group);
                    continue;
                }
                match.last = pivot;
                match.count++;
                match.low = Math.min(match.low, pivot.price);
                match.high = Math.max(match.high, pivot.price);
                match.mean += (pivot.price - match.mean) / match.count;
                scheduleGroup(match);
                if (!match.runtime) {
                    match.initial.push(pivot);
                    if (match.count >= parameters.minMembers) {
                        match.runtime = create(match.seed, index, 'group', match.low, match.high, match.mean, match.count, match.initial, Math.min(match.cap, cap), match);
                        match.initial = [];
                    }
                }
                else {
                    const runtime = match.runtime;
                    const g = geometry(runtime.zone, index, match.low, match.high, match.mean, match.count, [pivot], Math.min(match.cap, cap));
                    runtime.zone.geometries.push(g);
                    notify?.({kind:'geometry',zoneId:runtime.zone.id,from:runtime.zone.geometries.length-1,value:g});
                    runtime.geometry = g;
                    activate(runtime, index, 'expanded');
                    emit(runtime, 'expanded', index);
                    emit(runtime, 'activated', index);
                }
            }
        } };
}
