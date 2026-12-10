import { atr } from '../../src/trading-intelligence/math';
import { pivots } from '../../src/trading-intelligence/smc/pivots';
import { closedPrefix, epsilon, identity } from '../../src/trading-intelligence/smc/contracts';
import type { Pivot, SmcInput } from '../../src/trading-intelligence/smc/contracts';
import type { LiquidityOptions, LiquidityParameters, LiquidityResult, LiquidityZone, LiquidityState, LiquidityEvent, LiquidityGeometry, LiquidityActivation } from '../../src/trading-intelligence/smc/liquidity-types';
/** Отдельный последовательный эталон по спецификации. Перебирает все живые
 * зоны и все кандидаты. Не использует Liquidity Engine, его индекс и options helper.
 * Проверенные Pivot, ATR и временной контракт используются как входной слой. */
export function referenceLiquidity(input: SmcInput, options: LiquidityOptions = {}): LiquidityResult {
    const p: LiquidityParameters = { pivots: (options.pivots ?? [{ left: 2, right: 2, scale: 'swing', equalPolicy: 'reject' }]).map(x => ({ left: x.left, right: x.right, scale: x.scale, equalPolicy: x.equalPolicy })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en')),
        tolerance: { mode: options.tolerance?.mode ?? 'ticks', value: options.tolerance?.value ?? 1, atrPeriod: options.tolerance?.atrPeriod ?? 14 },
        minMembers: options.minMembers ?? 2, minDistanceBars: options.minDistanceBars ?? 2, maxDistanceBars: options.maxDistanceBars, maxGroupAgeBars: options.maxGroupAgeBars, maxAgeBars: options.maxAgeBars,
        penetrationTicks: options.penetrationTicks ?? 1, sweepReturnTicks: options.sweepReturnTicks ?? 0, runTicks: options.runTicks ?? 1, runComparison: options.runComparison ?? 'at-least', invalidationTicks: options.invalidationTicks ?? 0, reactivateAfterSweepBars: options.reactivateAfterSweepBars };
    const output: LiquidityResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize, parameters: p, zones: [], events: [] };
    const key = identity(input, { ...p, tickSize: input.tickSize }, 'liquidity'), { length, arrivals } = closedPrefix(input), maxTol = input.tickSize * 1e-6;
    const points = p.pivots.flatMap(x => pivots(input, x).filter(v => v.status === 'confirmed')).sort((a, b) => a.confirmationIndex! - b.confirmationIndex! || a.id.localeCompare(b.id, 'en'));
    const atrValues = p.tolerance.mode === 'atr' ? new Map(atr(input.bars.slice(0, length), p.tolerance.atrPeriod).map(v => [v.time, v.value])) : undefined;
    interface R {
        z: LiquidityZone;
        g: LiquidityGeometry;
        a: LiquidityActivation;
        state: LiquidityState;
        contact: boolean;
        sweep: boolean;
        wick: boolean;
        gap: boolean;
        resetAt?: number;
        candidate?: C;
    }
    interface C {
        seed: Pivot;
        last: Pivot;
        id: string;
        stream: string;
        cap: number;
        lo: number;
        hi: number;
        mean: number;
        n: number;
        initial: Pivot[];
        sealed: boolean;
        r?: R;
    }
    let live: R[] = [], candidates: C[] = [];
    let cursor = 0;
    const stamp = (index: number) => ({ index, confirmedAt: input.bars[index].closeTime, availableAt: arrivals[index] });
    const event = (r: R, kind: LiquidityEvent['kind'], i: number, overlap = false, gap = false) => {
        const e: LiquidityEvent = { id: `${r.a.id}/${kind}/${i}`, zoneId: r.z.id, levelId: r.a.id, geometryId: r.g.id, sourceIndex: r.z.originIndex, occurredAt: input.bars[i].time, ...stamp(i), side: r.z.side, state: r.state, kind, overlap, gap, simultaneousId: `${key}/bar/${i}`, intrabarOrder: 'unknown' };
        output.events.push(e);
        r.z.history.push(e);
    };
    const start = (r: R, i: number, reason: LiquidityActivation['reason']) => {
        const previous = r.z.activations.at(-1);
        r.a = { id: `${r.z.id}/activation/${i}/${r.g.revision}`, zoneId: r.z.id, geometryId: r.g.id, previousId: previous?.id, reason, ...stamp(i) };
        r.z.activations.push(r.a);
        r.state = 'active';
        r.contact = false;
        r.sweep = false;
        r.wick = false;
        r.gap = false;
        r.resetAt = undefined;
    };
    const makeGeometry = (z: LiquidityZone, i: number, lo: number, hi: number, mean: number, n: number, added: readonly Pivot[], cap: number): LiquidityGeometry => ({ id: `${z.id}/geometry/${i}`, revision: z.geometries.length, ...stamp(i), low: lo, high: hi, referencePrice: mean, memberCount: n, addedPivots: [...added], toleranceUsed: cap,
        classification: z.source === 'single' ? 'single' : z.side === 'BSL' ? (hi - lo <= epsilon(input, lo, hi) ? 'EQH' : 'RELATIVE_EQH') : (hi - lo <= epsilon(input, lo, hi) ? 'EQL' : 'RELATIVE_EQL') });
    const publish = (seed: Pivot, i: number, group?: C) => {
        const z: LiquidityZone = { id: `${key}/${group ? 'group' : 'single'}/${seed.id}`, side: seed.kind === 'high' ? 'BSL' : 'SSL', scale: seed.options.scale, source: group ? 'group' : 'single', originIndex: seed.index, originTime: seed.time, createdIndex: i, geometries: [], activations: [], history: [] };
        const g = makeGeometry(z, i, group?.lo ?? seed.price, group?.hi ?? seed.price, group?.mean ?? seed.price, group?.n ?? 1, group?.initial ?? [seed], group ? Math.min(group.cap, tolerance(group.last, i)!) : 0);
        z.geometries.push(g);
        const r = { z, g, candidate: group } as R;
        start(r, i, 'created');
        output.zones.push(z);
        live.push(r);
        event(r, 'created', i);
        event(r, 'activated', i);
        return r;
    };
    const tolerance = (pivot: Pivot, i: number): number | undefined => {
        if (p.tolerance.mode === 'ticks')
            return p.tolerance.value * input.tickSize;
        if (p.tolerance.mode === 'percent')
            return Math.abs(pivot.price) * (p.tolerance.value / 100);
        const value = i > 0 ? atrValues!.get(input.bars[i - 1].time) : undefined;
        return value === undefined ? undefined : value * p.tolerance.value;
    };
    for (let i = 0; i < length; i++) {
        const b = input.bars[i];
        const expires = p.maxAgeBars === undefined ? [] : live.filter(r => r.state !== 'expired' && r.state !== 'invalidated' && i - r.z.createdIndex > p.maxAgeBars!).sort((a, b) => a.z.id.localeCompare(b.z.id, 'en'));
        for (const r of expires) {
            r.state = 'expired';
            if (r.candidate)
                r.candidate.sealed = true;
            event(r, 'expired', i);
        }
        if (p.maxDistanceBars !== undefined || p.maxGroupAgeBars !== undefined) {
            const deadline = (c: C) => Math.min(p.maxDistanceBars === undefined ? Infinity : c.last.index + p.maxDistanceBars + c.seed.options.right + 1, p.maxGroupAgeBars === undefined ? Infinity : c.seed.index + p.maxGroupAgeBars + c.seed.options.right + 1);
            const ended = candidates.filter(c => !c.sealed && deadline(c) <= i).sort((a, b) => deadline(a) - deadline(b) || a.id.localeCompare(b.id, 'en'));
            for (const c of ended) {
                c.sealed = true;
                if (c.r)
                    event(c.r, 'sealed', i);
            }
        }
        const toObserve: R[] = [];
        for (const r of live) {
            if (r.state === 'expired' || r.state === 'invalidated')
                continue;
            const upper = r.z.side === 'BSL', returning = r.state === 'broken' || r.state === 'retested';
            if (!returning ? (upper ? b.high < r.g.low - maxTol : b.low > r.g.high + maxTol) : (upper ? b.low > r.g.high + maxTol : b.high < r.g.low - maxTol)) {
                r.contact = false;
                continue;
            }
            const e = epsilon(input, r.g.low, r.g.high);
            if (!returning ? (upper ? b.high < r.g.low - e : b.low > r.g.high + e) : (upper ? b.low > r.g.high + e : b.high < r.g.low - e)) {
                r.contact = false;
                continue;
            }
            toObserve.push(r);
        }
        toObserve.sort((a, b) => a.z.id.localeCompare(b.z.id, 'en'));
        for (const r of toObserve) {
            const e = epsilon(input, r.g.low, r.g.high), upper = r.z.side === 'BSL';
            const overlap = b.low <= r.g.high + e && b.high >= r.g.low - e, gap = !overlap && (b.low > r.g.high + e || b.high < r.g.low - e), entry = overlap && !r.contact;
            r.contact = overlap;
            let kind: LiquidityEvent['kind'] | undefined;
            const closeDistance = upper ? b.close - r.g.high : r.g.low - b.close;
            const penetrate = upper ? b.high - r.g.high : r.g.low - b.low;
            const run = closeDistance > e && (p.runComparison === 'at-least' ? closeDistance + e >= p.runTicks * input.tickSize : closeDistance > p.runTicks * input.tickSize + e);
            const wick = penetrate > e && penetrate + e >= p.penetrationTicks * input.tickSize;
            if (r.state === 'broken' || r.state === 'retested') {
                const failed = upper ? b.close < r.g.low - p.invalidationTicks * input.tickSize - e : b.close > r.g.high + p.invalidationTicks * input.tickSize + e;
                if (failed) {
                    r.state = 'invalidated';
                    kind = 'invalidated';
                    if (r.candidate)
                        r.candidate.sealed = true;
                }
                else if (r.state === 'broken' && overlap && (upper ? b.close >= r.g.high - e : b.close <= r.g.low + e)) {
                    r.state = 'retested';
                    kind = 'retest';
                }
                else if (entry)
                    kind = 'touch';
            }
            else if (run) {
                r.state = 'broken';
                kind = 'run';
                if (r.candidate)
                    r.candidate.sealed = true;
            }
            else if (!r.sweep && wick && (upper ? b.close <= r.g.low - p.sweepReturnTicks * input.tickSize + e : b.close >= r.g.high + p.sweepReturnTicks * input.tickSize - e)) {
                r.state = 'swept';
                r.sweep = true;
                kind = 'sweep';
                if (r.candidate)
                    r.candidate.sealed = true;
                if (p.reactivateAfterSweepBars !== undefined)
                    r.resetAt = i + p.reactivateAfterSweepBars;
            }
            else if (gap && !r.gap) {
                kind = 'gap';
                r.gap = true;
            }
            else if (overlap && wick && !r.wick) {
                kind = 'wick';
                r.wick = true;
                if (r.state !== 'swept')
                    r.state = 'touched';
            }
            else if (entry) {
                kind = 'touch';
                if (r.state !== 'swept')
                    r.state = 'touched';
            }
            if (kind)
                event(r, kind, i, overlap, gap);
        }
        const reset = p.reactivateAfterSweepBars === undefined ? [] : live.filter(r => r.state === 'swept' && r.resetAt !== undefined && r.resetAt <= i && (r.z.side === 'BSL' ? b.high < r.g.low - epsilon(input, r.g.low, r.g.high) : b.low > r.g.high + epsilon(input, r.g.low, r.g.high))).sort((a, b) => a.z.id.localeCompare(b.z.id, 'en'));
        for (const r of reset) {
            start(r, i, 'reset');
            event(r, 'activated', i);
        }
        while (cursor < points.length && points[cursor].confirmationIndex! <= i) {
            const pivot = points[cursor++];
            publish(pivot, i);
            const cap = tolerance(pivot, i);
            if (cap === undefined)
                continue;
            const stream = JSON.stringify(pivot.options) + '/' + pivot.kind;
            let chosen: C | undefined;
            for (const c of candidates) {
                if (c.sealed || c.stream !== stream || Math.abs(pivot.price - c.seed.price) > c.cap + maxTol)
                    continue;
                const distance = pivot.index - c.last.index;
                if (distance < p.minDistanceBars || p.maxDistanceBars !== undefined && distance > p.maxDistanceBars || p.maxGroupAgeBars !== undefined && pivot.index - c.seed.index > p.maxGroupAgeBars)
                    continue;
                if (Math.max(c.hi, pivot.price) - Math.min(c.lo, pivot.price) > Math.min(c.cap, cap) + epsilon(input, c.lo, c.hi, pivot.price))
                    continue;
                if (!chosen || Math.abs(c.mean - pivot.price) < Math.abs(chosen.mean - pivot.price) || Math.abs(c.mean - pivot.price) === Math.abs(chosen.mean - pivot.price) && (c.seed.index < chosen.seed.index || c.seed.index === chosen.seed.index && c.id < chosen.id))
                    chosen = c;
            }
            if (!chosen) {
                candidates.push({ id: `${key}/candidate/${pivot.id}`, stream, seed: pivot, last: pivot, cap, lo: pivot.price, hi: pivot.price, mean: pivot.price, n: 1, initial: [pivot], sealed: false });
                continue;
            }
            chosen.last = pivot;
            chosen.n++;
            chosen.lo = Math.min(chosen.lo, pivot.price);
            chosen.hi = Math.max(chosen.hi, pivot.price);
            chosen.mean += (pivot.price - chosen.mean) / chosen.n;
            if (!chosen.r) {
                chosen.initial.push(pivot);
                if (chosen.n >= p.minMembers) {
                    chosen.r = publish(chosen.seed, i, chosen);
                    chosen.initial = [];
                }
            }
            else {
                const r = chosen.r;
                r.g = makeGeometry(r.z, i, chosen.lo, chosen.hi, chosen.mean, chosen.n, [pivot], Math.min(chosen.cap, cap));
                r.z.geometries.push(r.g);
                start(r, i, 'expanded');
                event(r, 'expanded', i);
                event(r, 'activated', i);
            }
        }
        // История остаётся в output; рабочие списки чистятся только при завершениях.
        if (expires.length || toObserve.some(r => r.state === 'invalidated'))
            live = live.filter(r => r.state !== 'expired' && r.state !== 'invalidated');
        if (p.maxDistanceBars !== undefined || p.maxGroupAgeBars !== undefined || expires.length || toObserve.some(r => r.candidate?.sealed))
            candidates = candidates.filter(c => !c.sealed);
    }
    return output;
}
