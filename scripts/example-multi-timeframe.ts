import { structure, dealingRanges, classifyDealingRangePrice } from '../src/trading-intelligence/smc';
import { createMtfTimeline, synchronizeTimeframes } from '../src/trading-intelligence/smc/multi-timeframe';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
// Независимые ручные OHLC-ряды. Никакого пересчёта HTF из периода LTF.
export function multiTimeframeContextExample() {
    const points = [150, 100, 160, 200, 160, 150, 130, 120, 170, 210, 170];
    const base = { symbol: 'MTF-EXAMPLE', tickSize: .1, version: 'example-v1', asOf: 40000 };
    const htf: SmcInput = { ...base, timeframe: 'HTF', bars: points.map((p, i) => ({ time: i * 3600, closeTime: (i + 1) * 3600, availableAt: (i + 1) * 3600, closed: true, open: p, high: p, low: p, close: p, volume: 1 })) };
    const ltf: SmcInput = { ...base, timeframe: 'LTF', bars: Array.from({ length: 132 }, (_, i) => ({ time: i * 300, closeTime: (i + 1) * 300, availableAt: (i + 1) * 300, closed: true, open: 145, high: 146, low: 144, close: 145, volume: 1 })) };
    const pivot = { left: 1, right: 1, scale: 'swing' as const, equalPolicy: 'reject' as const };
    const structureOptions = { equalToleranceTicks: 1, breakTicks: 1, breakComparison: 'at-least' as const, changeLevel: 'last' as const };
    const s = structure(htf, pivot, structureOptions), r = dealingRanges(htf, { left: 1, right: 1 }), geometry = new Map(r.ranges.map(z => [z.id, z]));
    const st = createMtfTimeline(htf, { key: 'structure', calculator: 'structure', parameters: { pivot, options: structureOptions } }, s.states, e => ({ trend: e.trend }));
    const rt = createMtfTimeline(htf, { key: 'range-context', calculator: 'dealingRanges', parameters: r.parameters }, r.events, e => {
        const zone = geometry.get(e.rangeId)!;
        return { rangeId: zone.id, active: e.kind === 'created', low: zone.low, high: zone.high, eq: zone.eq };
    });
    const sr = synchronizeTimeframes(ltf, htf, st), rr = synchronizeTimeframes(ltf, htf, rt);
    return rr.decisions.map((decision, i) => ({ ltfIndex: i, decisionAt: decision.decisionAt, structure: sr.decisions[i].record?.value ?? null, range: decision.record?.value ?? null,
        position: decision.status === 'known' && decision.record?.value.active ? classifyDealingRangePrice(ltf, decision.record.value.low, decision.record.value.high, ltf.bars[i].close) : null }));
}
if (import.meta.main)
    console.log(JSON.stringify(multiTimeframeContextExample().slice(-1)));
