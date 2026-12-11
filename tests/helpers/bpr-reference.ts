import { closedPrefix, epsilon, identity } from '../../src/trading-intelligence/smc/contracts';
import type { SmcInput } from '../../src/trading-intelligence/smc/contracts';
import { fairValueGaps } from '../../src/trading-intelligence/smc/fvg';
import { bprParameters } from '../../src/trading-intelligence/smc/bpr';
import type { BprOptions, BprResult, BprZone, BprPosition, BprEventKind, BprState } from '../../src/trading-intelligence/smc/bpr';
// Линейный эталон: только проверенный FVG и нормализация параметров общие с production.
// Здесь нет ценовых индексов, очередей, production-поиска пар или production-переходов.
export function referenceBpr(input: SmcInput, options: BprOptions = {}): BprResult {
    const p = bprParameters(options), prefix = closedPrefix(input), sources = fairValueGaps(input, p.minFvgTicks, p.fvgDisplacement ?? undefined);
    const key = identity(input, { ...p, tickSize: input.tickSize }, 'bpr');
    const out: BprResult = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize, parameters: p, sourceFvgs: sources, zones: [], events: [] };
    const memory = new Map<string, {
        position: BprPosition | null;
        overlap: boolean;
        low: boolean;
        high: boolean;
        span: boolean;
    }>();
    function record(z: BprZone, i: number, kind: BprEventKind, state: BprState, position: BprPosition | null, overlap = false, gap = false, touchesLow = false, touchesHigh = false, coversRange = false) {
        const event = { id: `${z.activationId}/${kind}/${i}`, zoneId: z.id, pairId: z.pairId, activationId: z.activationId, index: i, confirmedAt: input.bars[i].closeTime, availableAt: prefix.arrivals[i], occurredAt: input.bars[i].time, kind, state, position, overlap, gap, touchesLow, touchesHigh, coversRange, simultaneousId: `${key}/bar/${i}`, intrabarOrder: 'unknown' as const };
        z.history.push(event);
        out.events.push(event);
    }
    for (let i = 0; i < prefix.length; i++) {
        const bar = input.bars[i], prior = out.zones.filter(z => z.history.at(-1)!.state !== 'expired').sort((a, b) => a.id.localeCompare(b.id, 'en'));
        for (const z of prior)
            if (p.maxAgeBars !== undefined && i > z.index + p.maxAgeBars)
                record(z, i, 'expired', 'expired', null);
        for (const z of prior) {
            if (z.history.at(-1)!.state === 'expired')
                continue;
            const old = memory.get(z.id)!, e = epsilon(input, z.low, z.high);
            const position: BprPosition = bar.close > z.high + e ? 'above' : bar.close < z.low - e ? 'below' : bar.close > z.low + e && bar.close < z.high - e ? 'inside' : 'boundary';
            const overlap = bar.high >= z.low - e && bar.low <= z.high + e, gap = !overlap;
            const low = bar.low <= z.low + e && bar.high >= z.low - e, high = bar.low <= z.high + e && bar.high >= z.high - e, span = low && high;
            const changed = position !== old.position, enter = overlap && !old.overlap, leave = !overlap && old.overlap;
            if (changed || enter || leave || low && !old.low || high && !old.high || span && !old.span) {
                const state: BprState = position === 'boundary' ? 'touched' : position;
                const kind: BprEventKind = gap ? (position === 'above' ? 'gap-up' : 'gap-down') : position === 'above' ? 'exit-up' : position === 'below' ? 'exit-down' : position === 'boundary' ? 'touch' : changed || enter ? 'enter' : span && !old.span ? 'range-span' : 'touch';
                record(z, i, kind, state, position, overlap, gap, low, high, span);
            }
            memory.set(z.id, { position, overlap, low, high, span });
        }
        for (const source of sources.filter(s => s.transitions[0].index === i)) {
            const eligible = sources.filter(s => s.direction !== source.direction && s.transitions[0].index < i && (p.maxFormationDistanceBars === undefined || i - s.transitions[0].index <= p.maxFormationDistanceBars) && !['filled', 'invalidated'].includes(s.transitions.filter(t => t.index <= i).at(-1)!.state)).sort((a, b) => a.id.localeCompare(b.id, 'en'));
            for (const parent of eligible) {
                const bull = source.direction === 'bullish' ? source : parent, bear = source.direction === 'bearish' ? source : parent;
                const low = Math.max(bull.low, bear.low), high = Math.min(bull.high, bear.high), width = high - low;
                if (width <= 0 || width + epsilon(input, low, high) < p.minWidthTicks * input.tickSize)
                    continue;
                const pairId = `${key}/pair/${JSON.stringify([bull.id, bear.id])}`, id = `${pairId}/zone`;
                const z: BprZone = { id, pairId, activationId: `${id}/activation/${i}`, index: i, confirmedAt: bar.closeTime, availableAt: prefix.arrivals[i], confirmationIndex: i, createdAt: bar.time, bullishFvgId: bull.id, bearishFvgId: bear.id, firstParentId: parent.id, lastParentId: source.id, parentConfirmationIndices: [bull.transitions[0].index, bear.transitions[0].index], direction: 'neutral', lastParentDirection: source.direction, low, high, width, ce: low + width / 2, history: [] };
                out.zones.push(z);
                memory.set(id, { position: null, overlap: false, low: false, high: false, span: false });
                record(z, i, 'created', 'fresh', null);
            }
        }
    }
    return out;
}
