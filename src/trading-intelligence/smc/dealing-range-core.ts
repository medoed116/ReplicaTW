import type {DealingRangeChange} from './dealing-range-changes';
import { identity, epsilon } from './contracts';
import type { SmcInput, SmcBar, Pivot } from './contracts';
import { classifyDealingRangePrice } from './dealing-range';
import type { DealingRangeParameters, DealingRangeResult, DealingRangeVersion, DealingRangeEventKind, DealingRangeEvent } from './dealing-range';
export function createDealingRangeCore(input: SmcInput, parameters: DealingRangeParameters, notify?: (change:DealingRangeChange)=>void) {
    const confirmedPivots: Pivot[] = [];
    let current: SmcBar, arrival = 0, count = 0;
    const key = identity(input, { ...parameters, tickSize: input.tickSize }, 'dealing-range');
    const result: DealingRangeResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize, parameters, confirmedPivots, ranges: [], events: [], observations: [], exclusions: [] };
    const stamp = (index: number) => ({ index, confirmedAt: current.closeTime, availableAt: arrival });
    const record = (range: DealingRangeVersion, kind: DealingRangeEventKind, index: number) => {
        const close = current.close;
        const event: DealingRangeEvent = { id: `${range.activationId}/${kind}/${index}`, rangeId: range.id, kind, ...stamp(index), occurredAt: current.time, close, position: classifyDealingRangePrice(input, range.low, range.high, close) };
        range.history.push(event);
        result.events.push(event);
        notify?.({kind:'event',from:result.events.length-1,historyFrom:range.history.length-1,value:event});
    };
    const observe = (range: DealingRangeVersion, index: number) => {
        const price = current.close, position = classifyDealingRangePrice(input, range.low, range.high, price), tol = epsilon(input, range.low, range.high);
        result.observations.push({ rangeId: range.id, ...stamp(index), price, position, inOte: position !== 'above-range' && position !== 'below-range' && price >= range.ote.low - tol && price <= range.ote.high + tol });
        notify?.({kind:'observation',from:result.observations.length-1,value:result.observations.at(-1)!});
    };
    let active: DealingRangeVersion | undefined;
    const pair: Pivot[] = [];
    return { result, push(bar: SmcBar, availableAt: number, incoming: readonly Pivot[]): void {
            current = bar;
            arrival = availableAt;
            const index = count++;
            const from=confirmedPivots.length;
            confirmedPivots.push(...incoming);
            incoming.forEach((value,i)=>notify?.({kind:'pivot',from:from+i,value}));
            let cursor = 0;
            if (active) {
                const pos = classifyDealingRangePrice(input, active.low, active.high, current.close);
                if (pos === 'above-range' || pos === 'below-range') {
                    observe(active, index);
                    record(active, pos === 'above-range' ? 'broken-up' : 'broken-down', index);
                    active = undefined;
                }
            }
            while (cursor < incoming.length) {
                const pivot = incoming[cursor++];
                if (incoming[cursor]?.index === pivot.index) {
                    const other = incoming[cursor++];
                    result.exclusions.push({ ...stamp(index), pivotIds: [pivot.id, other.id], reason: 'ambiguous-same-index' });
                    notify?.({kind:'exclusion',from:result.exclusions.length-1,value:result.exclusions.at(-1)!});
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
                    notify?.({kind:'exclusion',from:result.exclusions.length-1,value:result.exclusions.at(-1)!});
                    continue;
                }
                const pos = classifyDealingRangePrice(input, low, high, current.close);
                if (pos === 'above-range' || pos === 'below-range') {
                    result.exclusions.push({ ...stamp(index), pivotIds: pair.map(p => p.id), reason: 'outside-on-confirmation' });
                    notify?.({kind:'exclusion',from:result.exclusions.length-1,value:result.exclusions.at(-1)!});
                    continue;
                }
                const direction = end.kind === 'high' ? 'ascending' : 'descending', project = (r: number) => direction === 'ascending' ? high - width * r : low + width * r;
                const a = project(parameters.ote.start), b = project(parameters.ote.end), id = `${key}/pair/${JSON.stringify([start.id, end.id])}`;
                active = { id, activationId: `${id}/activation/${index}`, ...stamp(index), startPivotId: start.id, endPivotId: end.id, lowPivotId: lowPivot.id, highPivotId: highPivot.id, startIndex: start.index, endIndex: end.index,
                    direction, low, high, width, eq: low + width / 2, fibonacci: parameters.fibonacci.map(r => ({ ratio: r, price: project(r) })), ote: { low: Math.min(a, b), high: Math.max(a, b), ratio: parameters.ote.level, level: project(parameters.ote.level) }, history: [] };
                result.ranges.push(active);
                if(notify){const {history,...value}=active;notify({kind:'range',from:result.ranges.length-1,value});}
                record(active, 'created', index);
            }
            if (active)
                observe(active, index);
        } };
}
