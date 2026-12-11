import type { IfvgCoreChange, IfvgHistoryCollection } from './ifvg-changes';
import { epsilon, identity } from './contracts';
import type { SmcInput, SmcBar, FvgZone } from './contracts';
import type { IfvgParameters, IfvgResult, IfvgObservation, IfvgCandidate, IfvgZone, IfvgState, IfvgEvent, IfvgDirection } from './ifvg';
import { LiquidityIndex } from './liquidity-index';
import { PriceQueue } from './price-queue';
/** Одно stateful ядро batch/incremental: неизменённый порядок и predicates IFVG. */
export function createIfvgCore(input: SmcInput, p: IfvgParameters, sources: FvgZone[], notify?: (change: IfvgCoreChange) => void) {
    let current: SmcBar, previous: SmcBar | undefined, arrival = 0, count = 0;
    const key = identity(input, { ...p, tickSize: input.tickSize }, 'ifvg');
    const result: IfvgResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version,
        tickSize: input.tickSize, parameters: p, sourceFvgs: sources, observations: [], candidates: [], zones: [] };
    interface Watch {
        source: FvgZone;
        observation: IfvgObservation;
    }
    interface Live {
        zone: IfvgZone;
        depth: number;
        state: IfvgState;
        contact: boolean;
    }
    const sourceUp = new LiquidityIndex<Watch>(), sourceDown = new LiquidityIndex<Watch>();
    // Отдельные фронты: глубина, отмена по close, вход и окончание контакта.
    // Постоянный контакт без новых событий не требует повторного обхода всех зон.
    const depthUp = new LiquidityIndex<Live>(), depthDown = new LiquidityIndex<Live>();
    const closeUp = new LiquidityIndex<Live>(), closeDown = new LiquidityIndex<Live>();
    const contactEntry = new LiquidityIndex<Live>(), contactLow = new LiquidityIndex<Live>(), contactHigh = new LiquidityIndex<Live>();
    const watched = new Map<string, Watch>(), live = new Map<string, Live>();
    const pending = new Map<string, IfvgCandidate>();
    const timers = new PriceQueue<{
        at: number;
        id: string;
        kind: 'source' | 'zone';
    }>((a, b) => a.at < b.at || a.at === b.at && a.id.localeCompare(b.id, 'en') < 0);
    const owners = notify ? new WeakMap<object, IfvgHistoryCollection>() : undefined;
    const stamp = (i: number) => ({ index: i, confirmedAt: current.closeTime, availableAt: arrival });
    const emit = (owner: {
        id: string;
        history: IfvgEvent[];
    }, state: IfvgState, i: number, depth = 0, barDepth = 0, overlap = false, gap = false, kind: IfvgState = state) => {
        const e: IfvgEvent = { id: `${owner.id}/${kind}/${i}`, ownerId: owner.id, ...stamp(i), occurredAt: current.time,
            state, kind, depth, barDepth, overlap, gap, simultaneousId: `${key}/bar/${i}`, intrabarOrder: 'unknown' };
        owner.history.push(e);
        const collection = owners?.get(owner);
        if (collection)
            notify!({ kind: 'append', collection, id: owner.id, from: owner.history.length - 1, event: e });
        return e;
    };
    const crossed = (direction: IfvgDirection, low: number, high: number, i: number) => {
        const distance = direction === 'bullish' ? low - current.close : current.close - high;
        const tol = epsilon(input, low, high);
        return distance > tol && (p.breakComparison === 'at-least' ? distance + tol >= p.breakTicks * input.tickSize : distance > p.breakTicks * input.tickSize + tol);
    };
    const flags = (low: number, high: number, direction: IfvgDirection, i: number) => {
        const b = current, tol = epsilon(input, low, high);
        const overlap = b.low <= high + tol && b.high >= low - tol;
        return { overlap, gap: !overlap && (direction === 'bullish' ? b.high < low - tol : b.low > high + tol) };
    };
    const removeSource = (w: Watch) => { watched.delete(w.observation.id); sourceUp.delete(w.observation.id); sourceDown.delete(w.observation.id); };
    const removeZone = (r: Live) => {
        const id = r.zone.id;
        live.delete(id);
        for (const index of [depthUp, depthDown, closeUp, closeDown, contactEntry, contactLow, contactHigh])
            index.delete(id);
    };
    const watchDepth = (r: Live) => {
        const z = r.zone, tol = epsilon(input, z.low, z.high), width = z.high - z.low;
        depthUp.delete(z.id);
        depthDown.delete(z.id);
        if (r.depth === 1)
            return;
        // Окно far±epsilon включается даже при приросте меньше epsilon.
        const point = z.direction === 'bullish'
            ? Math.max(z.high - r.depth * width - tol, z.low + tol)
            : Math.min(z.low + r.depth * width + tol, z.high - tol);
        (z.direction === 'bullish' ? depthDown : depthUp).set(z.id, point, point, r);
    };
    const watchContact = (r: Live, overlap: boolean) => {
        const z = r.zone, tol = epsilon(input, z.low, z.high);
        r.contact = overlap;
        contactEntry.delete(z.id);
        contactLow.delete(z.id);
        contactHigh.delete(z.id);
        if (overlap) {
            contactLow.set(z.id, z.low - tol, z.low - tol, r);
            contactHigh.set(z.id, z.high + tol, z.high + tol, r);
        }
        else
            contactEntry.set(z.id, z.low - tol, z.high + tol, r);
    };
    let cursor = 0;
    return { result, push(bar: SmcBar, availableAt: number): void {
            current = bar;
            arrival = availableAt;
            const i = count++;
            const b = current;
            while (timers.peek() && timers.peek()!.at <= i) {
                const t = timers.pop()!;
                if (t.kind === 'source') {
                    const w = watched.get(t.id);
                    if (w) {
                        emit(w.observation, 'expired', i);
                        removeSource(w);
                    }
                }
                else {
                    const r = live.get(t.id);
                    if (r) {
                        emit(r.zone, 'expired', i, r.depth);
                        removeZone(r);
                    }
                }
            }
            const broken = [...sourceUp.query(-Infinity, b.close), ...sourceDown.query(b.close, Infinity)].sort((a, b) => a.observation.id.localeCompare(b.observation.id, 'en'));
            for (const w of broken) {
                const s = w.source;
                if (!crossed(s.direction, s.low, s.high, i))
                    continue;
                const f = flags(s.low, s.high, s.direction, i), e = emit(w.observation, 'invalidated', i, 0, 0, f.overlap, f.gap);
                const c: IfvgCandidate = { id: `${w.observation.id}/candidate/${i}`, sourceFvgId: s.id, sourceInvalidationId: e.id,
                    direction: s.direction === 'bullish' ? 'bearish' : 'bullish', low: s.low, high: s.high, ce: s.midpoint, createdIndex: i, history: [] };
                emit(c, 'candidate', i);
                result.candidates.push(c);
                if (notify) {
                    owners!.set(c, 'candidates');
                    notify({ kind: 'create', collection: 'candidates', value: c });
                }
                pending.set(c.id, c);
                removeSource(w);
            }
            // Включительная выборка границы безопасна: точный predicate сохраняет overlap.
            const exits = [...contactLow.query(b.high, Infinity), ...contactHigh.query(-Infinity, b.low)];
            for (const r of exits)
                if (!flags(r.zone.low, r.zone.high, r.zone.direction, i).overlap)
                    watchContact(r, false);
            const affected = [...depthUp.query(-Infinity, b.high), ...depthDown.query(b.low, Infinity),
                ...closeUp.query(-Infinity, b.close), ...closeDown.query(b.close, Infinity), ...contactEntry.query(b.low, b.high)];
            const selected = [...new Map(affected.map(r => [r.zone.id, r])).values()].sort((a, b) => a.zone.id.localeCompare(b.zone.id, 'en'));
            for (const r of selected) {
                const z = r.zone, f = flags(z.low, z.high, z.direction, i), tol = epsilon(input, z.low, z.high), width = z.high - z.low;
                const entered = f.overlap && !r.contact;
                watchContact(r, f.overlap);
                const extreme = z.direction === 'bullish' ? b.low : b.high, far = z.direction === 'bullish' ? z.low : z.high;
                let barDepth = Math.min(1, Math.max(0, z.direction === 'bullish' ? (z.high - extreme) / width : (extreme - z.low) / width));
                if (Math.abs(extreme - far) <= tol)
                    barDepth = 1;
                if (barDepth < 1 && barDepth * width <= tol)
                    barDepth = 0;
                let depth = Math.max(r.depth, barDepth);
                if (depth < 1 && (depth - r.depth) * width <= tol)
                    depth = r.depth;
                const increased = depth > r.depth;
                r.depth = depth;
                if (crossed(z.direction, z.low, z.high, i)) {
                    emit(z, 'invalidated', i, depth, barDepth, f.overlap, f.gap);
                    removeZone(r);
                }
                else if (increased) {
                    r.state = depth === 1 ? 'full' : 'partial';
                    emit(z, r.state, i, depth, barDepth, f.overlap, f.gap);
                }
                else if (entered) {
                    if (r.state === 'fresh')
                        r.state = 'tested';
                    emit(z, r.state, i, depth, barDepth, true, false, 'tested');
                }
                if (live.has(z.id))
                    watchDepth(r);
            }
            for (const c of [...pending.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
                if (c.createdIndex >= i)
                    continue;
                if (i - c.createdIndex > p.candidateWaitBars) {
                    emit(c, 'expired', i);
                    pending.delete(c.id);
                    continue;
                }
                const f = flags(c.low, c.high, c.direction, i);
                if (crossed(c.direction, c.low, c.high, i)) {
                    emit(c, 'invalidated', i, 0, 0, f.overlap, f.gap);
                    pending.delete(c.id);
                    continue;
                }
                const tol = epsilon(input, c.low, c.high), prev = previous!.close;
                const penetration = c.direction === 'bullish' ? c.high - b.low : b.high - c.low;
                const retest = f.overlap && penetration + tol >= p.retestDepthTicks * input.tickSize && (c.direction === 'bullish'
                    ? prev > c.high + tol && b.open >= c.high - tol && b.close >= c.high - tol
                    : prev < c.low - tol && b.open <= c.low + tol && b.close <= c.low + tol);
                if (!retest)
                    continue;
                const id = `${c.id}/zone`, z: IfvgZone = { ...c, id, candidateId: c.id, activationId: `${id}/activation/${i}`, createdIndex: i, history: [] };
                emit(c, 'confirmed', i);
                emit(z, 'fresh', i);
                result.zones.push(z);
                if (notify) {
                    owners!.set(z, 'zones');
                    notify({ kind: 'create', collection: 'zones', value: z });
                }
                pending.delete(c.id);
                const r: Live = { zone: z, depth: 0, state: 'fresh', contact: false };
                live.set(id, r);
                watchDepth(r);
                watchContact(r, false);
                const point = c.direction === 'bullish' ? c.low - p.breakTicks * input.tickSize + tol : c.high + p.breakTicks * input.tickSize - tol;
                (c.direction === 'bullish' ? closeDown : closeUp).set(id, point, point, r);
                if (p.maxAgeBars !== undefined)
                    timers.push({ at: i + p.maxAgeBars + 1, id, kind: 'zone' });
            }
            while (cursor < sources.length && sources[cursor].transitions[0].index <= i) {
                const s = sources[cursor++], o: IfvgObservation = { id: `${key}/source/${s.id}`, sourceFvgId: s.id, confirmationIndex: i, history: [] };
                emit(o, 'active', i);
                result.observations.push(o);
                if (notify) {
                    owners!.set(o, 'observations');
                    notify({ kind: 'create', collection: 'observations', value: o });
                }
                const w = { source: s, observation: o };
                watched.set(o.id, w);
                const tol = epsilon(input, s.low, s.high), point = s.direction === 'bullish' ? s.low - p.breakTicks * input.tickSize + tol : s.high + p.breakTicks * input.tickSize - tol;
                (s.direction === 'bullish' ? sourceDown : sourceUp).set(o.id, point, point, w);
                if (p.sourceMaxAgeBars !== undefined)
                    timers.push({ at: i + p.sourceMaxAgeBars + 1, id: o.id, kind: 'source' });
            }
            previous = current;
        } };
}
