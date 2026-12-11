import { identity, epsilon } from './contracts';
import { validateFvgBoundedSnapshot } from './fvg-delta';
import { IfvgDeltaConsumer } from './ifvg-delta';
import { BprDeltaConsumer } from './bpr-delta';
import { requireBusiness as check, unique, resultContext, stampRegistry } from './bounded-business-common';
function sources(r: any, h: any, clock: () => void, stamp: (v: any, o?: boolean) => void) {
    const p = h.context.parameters;
    validateFvgBoundedSnapshot({ ...h, context: { ...h.context, minTicks: p.minFvgTicks, displacement: p.fvgDisplacement }, zones: r.sourceFvgs }, clock);
    let prev: any;
    for (const f of r.sourceFvgs) {
        const first = f.transitions[0];
        check(!prev || first.index > prev.transitions[0].index && f.createdAt > prev.createdAt && f.confirmedAt > prev.confirmedAt && f.availableAt >= prev.availableAt, 'FVG source order');
        for (const t of f.transitions)
            stamp(t);
        stamp({ ...first, occurredAt: f.createdAt }, true);
        prev = f;
    }
    return unique<any>(r.sourceFvgs, clock);
}
export function validateIfvgBusiness(h: any, clock: () => void): IfvgDeltaConsumer {
    const consumer=IfvgDeltaConsumer.validateBounded(h, clock);
    const r = h.result, c = h.context, p = c.parameters;
    resultContext(r, c);
    const stamp = stampRegistry(h, clock), ss = sources(r, h, clock, stamp), obs = unique<any>(r.observations, clock), candidates = unique<any>(r.candidates, clock), zones = unique<any>(r.zones, clock);
    const key = identity({ ...c, bars: [], asOf: 0 }, { ...p, tickSize: c.tickSize }, 'ifvg');
    const events = new Set<string>(), invalidations = new Map<string, any>(), confirmed = new Map<string, any>();
    const history = (owner: any, type: 'source' | 'candidate' | 'zone', start: number) => {
        check(Array.isArray(owner.history) && owner.history.length, 'IFVG history');
        let prev: any;
        for (const e of owner.history) {
            stamp(e, true);
            check(!events.has(e.id) && e.id === `${owner.id}/${e.kind}/${e.index}` && e.ownerId === owner.id && e.simultaneousId === `${key}/bar/${e.index}` && e.intrabarOrder === 'unknown', 'IFVG event identity');
            events.add(e.id);
            check([e.depth, e.barDepth].every(n => Number.isFinite(n) && n >= 0 && n <= 1) && typeof e.overlap === 'boolean' && typeof e.gap === 'boolean' && !(e.overlap && e.gap), 'IFVG flags/depth');
            if (!prev) {
                const state = type === 'source' ? 'active' : type === 'candidate' ? 'candidate' : 'fresh';
                check(e.index === start && e.kind === state && e.state === state && e.depth === 0 && e.barDepth === 0 && !e.overlap && !e.gap, 'IFVG initial history');
            }
            else {
                check(e.index > prev.index && e.confirmedAt > prev.confirmedAt && e.availableAt >= prev.availableAt && !['invalidated', 'expired', 'confirmed'].includes(prev.state), 'IFVG terminal/order');
                if (type !== 'zone') {
                    check((type === 'source' ? ['invalidated', 'expired'] : ['invalidated', 'expired', 'confirmed']).includes(e.kind) && e.state === e.kind && owner.history.length === 2 && e.depth === 0 && e.barDepth === 0, 'IFVG observer/candidate lifecycle');
                    if (e.kind === 'expired') {
                        const age = type === 'source' ? p.sourceMaxAgeBars : p.candidateWaitBars;
                        check(age !== undefined && e.index === start + age + 1 && !e.overlap && !e.gap, 'IFVG expiry');
                    }
                    else {
                        const age = type === 'source' ? p.sourceMaxAgeBars : p.candidateWaitBars;
                        check(age === undefined || e.index <= start + age, 'IFVG event after expiry');
                        if (e.kind === 'invalidated')
                            check(e.overlap || e.gap, 'IFVG invalidation flags');
                        else
                            check(!e.overlap && !e.gap, 'IFVG confirmed flags');
                    }
                }
                else {
                    check(e.depth >= prev.depth && ['tested', 'partial', 'full', 'invalidated', 'expired'].includes(e.kind), 'IFVG zone lifecycle');
                    if (e.kind === 'tested')
                        check(e.depth === prev.depth && e.overlap && !e.gap && e.state === (prev.state === 'fresh' ? 'tested' : prev.state), 'IFVG test');
                    else if (e.kind === 'partial' || e.kind === 'full')
                        check(e.state === e.kind && e.depth > prev.depth && (e.kind === 'full' ? e.depth === 1 : e.depth > 0 && e.depth < 1) && (e.kind === 'full' ? (e.overlap || e.gap) : e.overlap && !e.gap), 'IFVG mitigation');
                    else if (e.kind === 'expired')
                        check(e.state === 'expired' && p.maxAgeBars !== undefined && e.index === start + p.maxAgeBars + 1 && e.depth === prev.depth && e.barDepth === 0 && !e.overlap && !e.gap, 'IFVG zone expiry');
                    else
                        check(e.state === 'invalidated' && (e.overlap || e.gap), 'IFVG zone invalidation');
                    if (e.kind !== 'expired')
                        check(p.maxAgeBars === undefined || e.index <= start + p.maxAgeBars, 'IFVG late interaction');
                }
            }
            prev = e;
        }
        const age = type === 'source' ? p.sourceMaxAgeBars : type === 'candidate' ? p.candidateWaitBars : p.maxAgeBars;
        if (!['confirmed', 'expired', 'invalidated'].includes(prev.state))
            check(age === undefined || h.processedBars - 1 <= start + age, 'IFVG missing expiry');
        return prev;
    };
    check(r.observations.length === r.sourceFvgs.length, 'IFVG observer coverage');
    for (let i = 0; i < r.observations.length; i++) {
        const o = r.observations[i], s = r.sourceFvgs[i];
        check(o.id === `${key}/source/${s.id}` && o.sourceFvgId === s.id && o.confirmationIndex === s.transitions[0].index, 'IFVG observer/source');
        const last = history(o, 'source', o.confirmationIndex);
        check(o.history[0].confirmedAt === s.confirmedAt && o.history[0].availableAt === s.availableAt, 'IFVG source times');
        if (last.state === 'invalidated')
            invalidations.set(last.id, o);
    }
    for (const list of [r.candidates, r.zones])
        for (let i = 1; i < list.length; i++)
            check(list[i].createdIndex >= list[i - 1].createdIndex && (list[i].createdIndex !== list[i - 1].createdIndex || list[i - 1].id.localeCompare(list[i].id, 'en') < 0), 'IFVG collection order');
    const byInvalidation = new Set<string>();
    for (const a of r.candidates) {
        const o = invalidations.get(a.sourceInvalidationId), s = ss.get(a.sourceFvgId);
        check(o && s && o.sourceFvgId === s.id && !byInvalidation.has(a.sourceInvalidationId) && a.id === `${o.id}/candidate/${a.createdIndex}` && a.createdIndex === o.history.at(-1).index, 'IFVG candidate origin');
        byInvalidation.add(a.sourceInvalidationId);
        geometry(a, s);
        const last = history(a, 'candidate', a.createdIndex);
        if (last.state === 'confirmed')
            confirmed.set(a.id, last);
    }
    check(byInvalidation.size === invalidations.size, 'IFVG candidate coverage');
    const byCandidate = new Set<string>();
    for (const z of r.zones) {
        const a = candidates.get(z.candidateId), e = confirmed.get(z.candidateId), s = ss.get(z.sourceFvgId);
        check(a && e && s && !byCandidate.has(a.id) && z.id === `${a.id}/zone` && z.activationId === `${z.id}/activation/${z.createdIndex}` && z.createdIndex === e.index && z.sourceInvalidationId === a.sourceInvalidationId && z.direction === a.direction, 'IFVG activation/candidate');
        byCandidate.add(a.id);
        geometry(z, s);
        history(z, 'zone', z.createdIndex);
    }
    check(byCandidate.size === confirmed.size, 'IFVG zone coverage');
    function geometry(v: any, s: any) { check(v.low === s.low && v.high === s.high && v.ce === s.midpoint && v.direction === (s.direction === 'bullish' ? 'bearish' : 'bullish'), 'IFVG geometry/direction'); }
    return consumer;
}
export function validateBprBusiness(h: any, clock: () => void): BprDeltaConsumer {
    const consumer=BprDeltaConsumer.validateBounded(h, clock);
    const r = h.result, c = h.context, p = c.parameters;
    resultContext(r, c);
    const stamp = stampRegistry(h, clock), ss = sources(r, h, clock, stamp), key = identity({ ...c, bars: [], asOf: 0 }, { ...p, tickSize: c.tickSize }, 'bpr');
    let globalIndex = -1;
    for (const e of r.events) {
        stamp(e, true);
        check(e.index >= globalIndex, 'BPR global chronology');
        globalIndex = e.index;
    }
    for (const z of r.zones) {
        clock();
        const bull: any = ss.get(z.bullishFvgId), bear: any = ss.get(z.bearishFvgId);
        check(bull && bear, 'BPR parents');
        const low = Math.max(bull.low, bear.low), high = Math.min(bull.high, bear.high), width = high - low;
        check(z.direction === 'neutral' && z.low === low && z.high === high && width > 0 && z.width === width && z.ce === low + width / 2 && width + epsilon({ ...c, bars: [], asOf: 0 }, low, high) >= p.minWidthTicks * c.tickSize && z.parentConfirmationIndices.length === 2, 'BPR geometry');
        const last: any = ss.get(z.lastParentId), first: any = ss.get(z.firstParentId);
        check(z.createdAt === last.createdAt && z.confirmedAt === last.confirmedAt && z.availableAt === last.availableAt && Number.isFinite(z.createdAt) && z.createdAt < z.confirmedAt, 'BPR confirmation');
        check(p.maxFormationDistanceBars === undefined || z.index - first.transitions[0].index <= p.maxFormationDistanceBars, 'BPR formation age');
        for (const parent of [bull, bear]) {
            let state: any;
            for (const t of parent.transitions) {
                clock();
                if (t.index > z.index)
                    break;
                state = t.state;
            }
            check(['active', 'touched', 'partial'].includes(state), 'BPR historical parent inactive');
        }
        let prev: any;
        for (const e of z.history) {
            stamp(e, true);
            check(e.simultaneousId === `${key}/bar/${e.index}` && e.intrabarOrder === 'unknown', 'BPR simultaneous identity');
            check(['overlap', 'gap', 'touchesLow', 'touchesHigh', 'coversRange'].every(k => typeof e[k] === 'boolean') && !(e.overlap && e.gap) && e.coversRange === (e.touchesLow && e.touchesHigh) && (!(e.touchesLow || e.touchesHigh) || e.overlap), 'BPR interaction flags');
            if (!prev)
                check(e.kind === 'created' && e.state === 'fresh' && e.position === null && !e.overlap && !e.gap && !e.touchesLow && !e.touchesHigh, 'BPR creation');
            else {
                check(prev.state !== 'expired' && e.index > prev.index && e.confirmedAt > prev.confirmedAt && e.availableAt >= prev.availableAt, 'BPR history order/terminal');
                if (e.kind === 'expired')
                    check(e.state === 'expired' && e.position === null && p.maxAgeBars !== undefined && e.index === z.index + p.maxAgeBars + 1 && !e.overlap && !e.gap && !e.touchesLow && !e.touchesHigh, 'BPR expiry');
                else {
                    check(p.maxAgeBars === undefined || e.index <= z.index + p.maxAgeBars, 'BPR late interaction');
                    check(['above', 'below', 'inside', 'boundary'].includes(e.position) && e.state === (e.position === 'boundary' ? 'touched' : e.position) && (e.overlap || e.gap), 'BPR position/state');
                    if (e.gap)
                        check(e.kind === (e.position === 'above' ? 'gap-up' : e.position === 'below' ? 'gap-down' : ''), 'BPR gap direction');
                    else if (e.position === 'above' || e.position === 'below')
                        check(e.kind === (e.position === 'above' ? 'exit-up' : 'exit-down'), 'BPR exit direction');
                    else
                        check(e.position === 'boundary' ? e.kind === 'touch' : ['enter', 'touch', 'range-span'].includes(e.kind) && (e.kind !== 'range-span' || e.coversRange), 'BPR interior kind');
                }
            }
            prev = e;
        }
        if (prev.state !== 'expired')
            check(p.maxAgeBars === undefined || h.processedBars - 1 <= z.index + p.maxAgeBars, 'BPR missing expiry');
    }
    return consumer;
}
