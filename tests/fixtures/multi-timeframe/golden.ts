import type { SmcInput, EventTime } from '../../../src/trading-intelligence/smc/contracts';
import { createMtfTimeline } from '../../../src/trading-intelligence/smc/multi-timeframe';
export function input(timeframe: string, rows: readonly (readonly number[])[], asOf = 20000): SmcInput {
    return { symbol: 'MTF-GOLD', timeframe, version: timeframe + '-v1', tickSize: .1, asOf, bars: rows.map(([time, closeTime, availableAt], i) => ({ time, closeTime, availableAt, closed: true, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i, volume: 1 })) };
}
export const htf = input('HTF', [[0, 3600, 3660], [3600, 7200, 7200], [7200, 10800, 11000]]);
export const ltf = input('LTF', [[3300, 3600, 3600], [3600, 3900, 3900], [6900, 7200, 7300], [7200, 7500, 7500], [9800, 10100, 10100], [10700, 11000, 11100]]);
export interface StateEvent extends EventTime {
    id: string;
    state: string;
}
export function timeline(source: SmcInput = htf, extraDelay: Record<number, number> = {}) {
    let received = -Infinity;
    const events: StateEvent[] = source.bars.map((bar, index) => { received = Math.max(received, bar.availableAt); return { id: `origin-${index}`, index, confirmedAt: bar.closeTime, availableAt: extraDelay[index] ?? received, state: ['active', 'invalidated', 'new-activation'][index] ?? 'active' }; });
    return createMtfTimeline(source, { key: 'zone/activation-A', calculator: 'manual-zone', parameters: { rule: 'closed' } }, events, e => ({ state: e.state, active: e.state === 'active' }));
}
// Независимые ручные ожидания default decisionTime=ltf-availability:
export const expected = [['missing', null, 3600], ['known', 'origin-0', 3900], ['known', 'origin-1', 7300], ['known', 'origin-1', 7500], ['known', 'origin-1', 10100], ['known', 'origin-2', 11100]] as const;
