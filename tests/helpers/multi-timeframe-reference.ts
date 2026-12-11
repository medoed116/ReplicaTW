import { closedPrefix, identity } from '../../src/trading-intelligence/smc/contracts';
import type { SmcInput } from '../../src/trading-intelligence/smc/contracts';
import { mtfCanonical } from '../../src/trading-intelligence/smc/multi-timeframe';
import type { MtfTimeline, MtfOptions, MtfResult } from '../../src/trading-intelligence/smc/multi-timeframe';
/** Полный линейный поиск на каждом LTF баре; production join/heap не вызывается.
 * Общие доверенные части: closedPrefix, canonical JSON/identity и готовый timeline. */
export function referenceMtf<T>(ltf: SmcInput, htf: SmcInput, timeline: MtfTimeline<T>, options: MtfOptions = {}): MtfResult<T> {
    const meta = (x: SmcInput) => ({ symbol: x.symbol, timeframe: x.timeframe, version: x.version, tickSize: x.tickSize });
    const low = meta(ltf), high = meta(htf), asOf = Math.min(ltf.asOf, htf.asOf), l = closedPrefix({ ...ltf, asOf }), h = closedPrefix({ ...htf, asOf });
    const parameters = { decisionTime: options.decisionTime ?? 'ltf-availability' as const, maxAge: options.maxAge, ltfContext: mtfCanonical(options.ltfContext === undefined ? {} : options.ltfContext) };
    const id = identity(ltf, { ltf: low, htf: high, timelineId: timeline.id, parameters }, 'multi-timeframe');
    const result: MtfResult<T> = { id, asOf, ltf: low, htf: high, timelineId: timeline.id, parameters, decisions: [] };
    const published = new Set<string>();
    for (let index = 0; index < l.length; index++) {
        const bar = ltf.bars[index], decisionAt = parameters.decisionTime === 'ltf-availability' ? l.arrivals[index] : bar.closeTime;
        const eligible = timeline.records.filter(r => r.index < h.length && r.confirmedAt <= bar.closeTime && r.availableAt <= decisionAt);
        const record = eligible.at(-1) ?? null, age = record ? bar.closeTime - record.confirmedAt : null, updates = eligible.filter(r => !published.has(r.id));
        updates.forEach(r => published.add(r.id));
        result.decisions.push({ id: `${id}/decision/${bar.time}`, index, confirmedAt: bar.closeTime, availableAt: l.arrivals[index], decisionAt, status: !record ? 'missing' : parameters.maxAge !== undefined && age! > parameters.maxAge ? 'stale' : 'known', record, age, updates });
    }
    return result;
}
