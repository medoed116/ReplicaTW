import { fairValueGaps } from '../../src/trading-intelligence/smc/fvg';
import { ifvgParameters } from '../../src/trading-intelligence/smc/ifvg';
import type { IfvgOptions, IfvgResult, IfvgEvent, IfvgState, IfvgCandidate, IfvgZone, IfvgObservation, IfvgDirection } from '../../src/trading-intelligence/smc/ifvg';
import type { SmcInput, FvgZone } from '../../src/trading-intelligence/smc/contracts';
import { closedPrefix, epsilon, identity } from '../../src/trading-intelligence/smc/contracts';
/** Независимый линейный replay. Доверенные слои: canonical options, FVG и общие время/epsilon.
 * Production IFVG, его наблюдатели, индексы и переходы не вызываются. */
export function referenceIfvg(input: SmcInput, options: IfvgOptions = {}): IfvgResult {
    const p = ifvgParameters(options), { length, arrivals } = closedPrefix(input), key = identity(input, { ...p, tickSize: input.tickSize }, 'ifvg');
    const result: IfvgResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize, parameters: p, sourceFvgs: fairValueGaps(input, p.minFvgTicks, p.fvgDisplacement ?? undefined), observations: [], candidates: [], zones: [] };
    const observers: {
        source: FvgZone;
        owner: IfvgObservation;
        active: boolean;
    }[] = [], pending: IfvgCandidate[] = [];
    const live: {
        zone: IfvgZone;
        depth: number;
        state: IfvgState;
        contact: boolean;
        active: boolean;
    }[] = [];
    const push = (owner: {
        id: string;
        history: IfvgEvent[];
    }, state: IfvgState, i: number, depth = 0, barDepth = 0, overlap = false, gap = false, kind: IfvgState = state) => {
        const e: IfvgEvent = { id: `${owner.id}/${kind}/${i}`, ownerId: owner.id, index: i, confirmedAt: input.bars[i].closeTime, availableAt: arrivals[i], occurredAt: input.bars[i].time, state, kind, depth, barDepth, overlap, gap, simultaneousId: `${key}/bar/${i}`, intrabarOrder: 'unknown' };
        owner.history.push(e);
        return e;
    };
    const invalid = (direction: IfvgDirection, lo: number, hi: number, i: number) => {
        const d = direction === 'bullish' ? lo - input.bars[i].close : input.bars[i].close - hi, e = epsilon(input, lo, hi);
        return d > e && (p.breakComparison === 'at-least' ? d + e >= p.breakTicks * input.tickSize : d > p.breakTicks * input.tickSize + e);
    };
    for (let i = 0; i < length; i++) {
        const b = input.bars[i];
        const expired = [...observers.filter(o => o.active && p.sourceMaxAgeBars !== undefined && i > o.owner.confirmationIndex + p.sourceMaxAgeBars).map(o => ({ id: o.owner.id, at: o.owner.confirmationIndex + p.sourceMaxAgeBars! + 1, source: o })),
            ...live.filter(r => r.active && p.maxAgeBars !== undefined && i > r.zone.createdIndex + p.maxAgeBars).map(r => ({ id: r.zone.id, at: r.zone.createdIndex + p.maxAgeBars! + 1, zone: r }))].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'));
        for (const item of expired) {
            if ('source' in item) {
                item.source.active = false;
                push(item.source.owner, 'expired', i);
            }
            else if ('zone' in item) {
                item.zone.active = false;
                push(item.zone.zone, 'expired', i, item.zone.depth);
            }
        }
        for (const o of observers.filter(o => o.active).sort((a, b) => a.owner.id.localeCompare(b.owner.id, 'en'))) {
            const s = o.source;
            if (!invalid(s.direction, s.low, s.high, i))
                continue;
            const e = epsilon(input, s.low, s.high), overlap = b.low <= s.high + e && b.high >= s.low - e, gap = !overlap && (s.direction === 'bullish' ? b.high < s.low - e : b.low > s.high + e);
            const inv = push(o.owner, 'invalidated', i, 0, 0, overlap, gap);
            o.active = false;
            const c: IfvgCandidate = { id: `${o.owner.id}/candidate/${i}`, sourceFvgId: s.id, sourceInvalidationId: inv.id, direction: s.direction === 'bullish' ? 'bearish' : 'bullish', low: s.low, high: s.high, ce: s.midpoint, createdIndex: i, history: [] };
            push(c, 'candidate', i);
            pending.push(c);
            result.candidates.push(c);
        }
        for (const r of live.filter(r => r.active).sort((a, b) => a.zone.id.localeCompare(b.zone.id, 'en'))) {
            const z = r.zone, e = epsilon(input, z.low, z.high), w = z.high - z.low, overlap = b.low <= z.high + e && b.high >= z.low - e, gap = !overlap && (z.direction === 'bullish' ? b.high < z.low - e : b.low > z.high + e), entered = overlap && !r.contact;
            r.contact = overlap;
            const extreme = z.direction === 'bullish' ? b.low : b.high, far = z.direction === 'bullish' ? z.low : z.high;
            let current = Math.max(0, Math.min(1, z.direction === 'bullish' ? (z.high - b.low) / w : (b.high - z.low) / w));
            if (Math.abs(extreme - far) <= e)
                current = 1;
            if (current < 1 && current * w <= e)
                current = 0;
            let depth = Math.max(current, r.depth);
            if (depth < 1 && (depth - r.depth) * w <= e)
                depth = r.depth;
            const increase = depth > r.depth;
            r.depth = depth;
            if (invalid(z.direction, z.low, z.high, i)) {
                push(z, 'invalidated', i, depth, current, overlap, gap);
                r.active = false;
            }
            else if (increase) {
                r.state = depth === 1 ? 'full' : 'partial';
                push(z, r.state, i, depth, current, overlap, gap);
            }
            else if (entered) {
                if (r.state === 'fresh')
                    r.state = 'tested';
                push(z, r.state, i, depth, current, true, false, 'tested');
            }
        }
        for (const c of pending.filter(c => c.history.at(-1)!.state === 'candidate' && c.createdIndex < i).sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
            if (i > c.createdIndex + p.candidateWaitBars) {
                push(c, 'expired', i);
                continue;
            }
            const e = epsilon(input, c.low, c.high), overlap = b.low <= c.high + e && b.high >= c.low - e, gap = !overlap && (c.direction === 'bullish' ? b.high < c.low - e : b.low > c.high + e);
            if (invalid(c.direction, c.low, c.high, i)) {
                push(c, 'invalidated', i, 0, 0, overlap, gap);
                continue;
            }
            const prev = input.bars[i - 1].close, penetration = c.direction === 'bullish' ? c.high - b.low : b.high - c.low;
            if (!overlap || penetration + e < p.retestDepthTicks * input.tickSize)
                continue;
            const holds = c.direction === 'bullish' ? prev > c.high + e && b.open >= c.high - e && b.close >= c.high - e : prev < c.low - e && b.open <= c.low + e && b.close <= c.low + e;
            if (!holds)
                continue;
            const id = `${c.id}/zone`, zone: IfvgZone = { ...c, id, candidateId: c.id, activationId: `${id}/activation/${i}`, createdIndex: i, history: [] };
            push(c, 'confirmed', i);
            push(zone, 'fresh', i);
            result.zones.push(zone);
            live.push({ zone, depth: 0, state: 'fresh', contact: false, active: true });
        }
        for (const s of result.sourceFvgs.filter(s => s.transitions[0].index === i)) {
            const owner: IfvgObservation = { id: `${key}/source/${s.id}`, sourceFvgId: s.id, confirmationIndex: i, history: [] };
            push(owner, 'active', i);
            result.observations.push(owner);
            observers.push({ source: s, owner, active: true });
        }
    }
    return result;
}
