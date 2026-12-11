import { expect, test } from 'bun:test';
import { orderBlocks, prepareOrderBlocks, replayOrderBlocks } from '../src/trading-intelligence/smc/order-block';
import type { OrderBlockOptions, OrderBlockResult } from '../src/trading-intelligence/smc/order-block-types';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
import { referenceOrderBlocks } from './helpers/order-block-reference';
import { obCandles, obDelayedFilters, obGap, obImpulse, obLifecycle, obMirror, obNoBreak, obNoOpposite, obPivot, obSeveralBreaks, obSeveralImpulses, obSeveralOpposite, obViolatedBeforeConfirmation, expectedObLifecycle } from './fixtures/order-block/golden';
const base: OrderBlockOptions = { structures: [{ pivot: obPivot }], displacement: obImpulse };
const originalZone = (result: OrderBlockResult) => result.zones.find(zone => zone.kind === 'order-block' && zone.structureEvent?.index === 6)!;
function truncated(full: OrderBlockResult, length: number): OrderBlockResult {
    return {
        ...full,
        candidates: full.candidates.filter(c => c.createdIndex < length).map(c => ({ ...c, history: c.history.filter(e => e.index < length) })),
        zones: full.zones.filter(z => z.createdIndex < length).map(z => ({ ...z, history: z.history.filter(e => e.index < length) })),
        breakerCandidates: full.breakerCandidates.filter(c => c.createdIndex < length).map(c => ({ ...c, history: c.history.filter(e => e.index < length) })),
        events: full.events.filter(e => e.index < length),
    };
}
function everyPrefix(input: SmcInput, options: OrderBlockOptions) {
    const full = orderBlocks(input, options);
    expect(full).toEqual(referenceOrderBlocks(prepareOrderBlocks(input, options)));
    for (let length = 0; length <= input.bars.length; length++) {
        const prefix = { ...input, bars: input.bars.slice(0, length) };
        const actual = orderBlocks(prefix, options);
        expect(actual).toEqual(referenceOrderBlocks(prepareOrderBlocks(prefix, options)));
        expect(actual).toEqual(truncated(full, length));
    }
    expect(new Set(full.events.map(event => event.id)).size).toBe(full.events.length);
    return full;
}
test('Независимый полный эталон на всех исходных фикстурах, зеркалах и каждом префиксе', () => {
    const inputs = [obLifecycle, obDelayedFilters, obNoOpposite(), obNoBreak(), obGap(), obSeveralOpposite, obSeveralImpulses, obSeveralBreaks, obViolatedBeforeConfirmation];
    const settings: OrderBlockOptions[] = [
        base, { ...base, geometry: 'body' }, { ...base, allowChoch: true },
        { ...base, invalidation: { mode: 'wick' } }, { ...base, maxAgeBars: 2 },
        { ...base, fvg: { required: true } },
        { ...base, fvg: { required: true }, confirmationWaitBars: 0 },
        { ...base, sweep: { required: true, options: { pivots: [obPivot] } } },
        { ...base, breaker: { requireStructure: true }, allowChoch: true },
    ];
    for (const source of inputs)
        for (const input of [source, obMirror(source)])
            for (const options of settings)
                everyPrefix(input, options);
});
test('Подготовленный снимок воспроизводится независимо и повторяется без изменения источника', () => {
    const snapshot = structuredClone(obLifecycle), copy = structuredClone(snapshot);
    const prepared = prepareOrderBlocks(snapshot, base);
    const first = replayOrderBlocks(prepared);
    expect(first).toEqual(referenceOrderBlocks(prepared));
    expect(replayOrderBlocks(prepared)).toEqual(first);
    expect(orderBlocks(copy, base)).toEqual(first);
    expect(snapshot).toEqual(copy);
});
test('Канонические настройки и зависимости входят в пространство идентичности', () => {
    const canonical: OrderBlockOptions = {
        ...base, structures: [{ pivot: obPivot, structure: { changeLevel: 'protected', breakTicks: 1 } }, { pivot: { ...obPivot, scale: 'internal' } }],
        sweep: { required: true, options: { pivots: [obPivot, { ...obPivot, scale: 'internal' }] }, sources: ['single', 'group'], scales: ['swing', 'internal'] },
    };
    const ordered: OrderBlockOptions = {
        sweep: { scales: ['internal', 'swing'], sources: ['group', 'single'], options: { pivots: [{ equalPolicy: 'reject', scale: 'internal', right: 1, left: 1 }, { equalPolicy: 'reject', scale: 'swing', right: 1, left: 1 }] }, required: true },
        displacement: { atrMultiple: 0.3, bodyRatio: 0.5, period: 1 },
        structures: [{ pivot: { equalPolicy: 'reject', scale: 'internal', right: 1, left: 1 } }, { structure: { breakTicks: 1, changeLevel: 'protected' }, pivot: { equalPolicy: 'reject', scale: 'swing', right: 1, left: 1 } }],
    };
    expect(orderBlocks(obDelayedFilters, canonical)).toEqual(orderBlocks(obDelayedFilters, ordered));
    const original = orderBlocks(obLifecycle, base);
    const changed: OrderBlockOptions[] = [
        { ...base, displacement: { ...obImpulse, atrMultiple: 0.2 } },
        { ...base, structures: [{ pivot: obPivot, structure: { equalToleranceTicks: 2 } }] },
        { ...base, geometry: 'body' }, { ...base, invalidation: { ticks: 1 } },
    ];
    for (const options of changed) {
        const other = orderBlocks(obLifecycle, options);
        expect(other.candidates[0].id).not.toBe(original.candidates[0].id);
        expect(other.parameters).not.toEqual(original.parameters);
    }
    expect(orderBlocks(obLifecycle, { ...base, fvg: { required: false, minTicks: 99 }, sweep: { required: false, maxAgeBars: 99 } })).toEqual(original);
});
test('Различающиеся tickSize меняют ID/порог отмены при одинаковых OHLC, настройках и версии', () => {
    const rows = obLifecycle.bars.slice(0, 7).map(b => [b.open, b.high, b.low, b.close]);
    const source = obCandles([...rows, [12.8, 13.0, 12.7, 12.7]]);
    const options: OrderBlockOptions = { ...base, structures: [{ pivot: obPivot, structure: { breakTicks: 0 } }], invalidation: { ticks: 1 } };
    for (const original of [source, obMirror(source)]) {
        const fine = everyPrefix({ ...original, tickSize: 0.1 }, options);
        const coarse = everyPrefix({ ...original, tickSize: 0.2 }, options);
        const a = originalZone(fine), b = originalZone(coarse);
        expect(a.history.at(-1)!.state).toBe('invalidated');
        expect(b.history.at(-1)!.state).toBe('full');
        expect(fine.tickSize).toBe(0.1);
        expect(coarse.tickSize).toBe(0.2);
        expect(a.source.id).toBe(b.source.id);
        expect(a.id).not.toBe(b.id);
        expect(a.activation.id).not.toBe(b.activation.id);
        const previous = new Set(coarse.events.map(e => e.id));
        expect(fine.events.some(e => previous.has(e.id))).toBe(false);
    }
});
test('Одинаковый availableAt и задержанные данные сохраняют биржевой порядок', () => {
    const full = orderBlocks(obLifecycle, base);
    const packet = { ...obLifecycle, asOf: 10000, bars: obLifecycle.bars.map(bar => ({ ...bar, availableAt: 10000 })) };
    const received = everyPrefix(packet, base);
    expect(received.events.map(event => [event.kind, event.index, event.confirmedAt])).toEqual(full.events.map(event => [event.kind, event.index, event.confirmedAt]));
    expect(received.events.every(event => event.availableAt === 10000)).toBe(true);
    const delayed = structuredClone(obLifecycle);
    delayed.bars[5].availableAt = 5000;
    expect(orderBlocks({ ...delayed, asOf: 1000 }, base)).toEqual(orderBlocks({ ...obLifecycle, asOf: 1000, bars: obLifecycle.bars.slice(0, 5) }, base));
    const known = everyPrefix({ ...delayed, asOf: 6000 }, base);
    expect(known.events.every(event => event.index < 5 || event.availableAt >= 5000)).toBe(true);
    for (let length = 0; length <= obLifecycle.bars.length; length++) {
        expect(orderBlocks({ ...obLifecycle, asOf: length * 60 }, base)).toEqual(truncated(full, length));
    }
});
test('Открытая свеча и неизвестная правая часть не подтверждают блоки и переходы', () => {
    const input = structuredClone(obLifecycle);
    input.bars[7].closed = false;
    const before = orderBlocks(input, base);
    expect(before).toEqual(orderBlocks({ ...input, bars: input.bars.slice(0, 7) }, base));
    input.bars[7] = { ...input.bars[7], open: 13, high: 100, low: 0, close: 80 };
    expect(orderBlocks(input, base)).toEqual(before);
    expect(orderBlocks({ ...obLifecycle, bars: obLifecycle.bars.slice(0, 2) }, base).zones).toEqual([]);
    const revision = structuredClone(obLifecycle);
    revision.version = 'ob-corrected-2';
    revision.bars[5].low = 12.75;
    const corrected = everyPrefix(revision, base);
    expect(originalZone(corrected).id).not.toBe(originalZone(orderBlocks(obLifecycle, base)).id);
    expect(originalZone(corrected).low).toBe(12.75);
});
test('FVG оценивается на баре подтверждения, а не по его будущему терминальному состоянию', () => {
    const source = obCandles([...obDelayedFilters.bars.map(b => [b.open, b.high, b.low, b.close]), [14, 14.2, 13.3, 14]]);
    const settings: OrderBlockOptions = { ...base, fvg: { required: true, requireActive: true } };
    for (const input of [source, obMirror(source)]) {
        const out = everyPrefix(input, settings);
        const zone = out.zones.find(z => z.kind === 'order-block' && z.structureEvent?.index === 10)!;
        expect(zone.createdIndex).toBe(11);
        expect(zone.fvg!.index).toBe(11);
        expect(zone.history[0].index).toBe(11);
        const dep = prepareOrderBlocks(input, settings).fvgs.find(fvg => fvg.id === zone.fvg!.id)!;
        expect(dep.transitions.at(-1)!.state).toBe('filled');
    }
});
test('Будущий sweep не подтверждает прежний BOS, масштаб/источник фильтра учитываются', () => {
    const input = structuredClone(obDelayedFilters);
    input.bars[9].low = 12.1;
    input.bars[12].low = 11.9;
    const settings: OrderBlockOptions = { ...base, sweep: { required: true, options: { pivots: [obPivot] }, sources: ['single'], scales: ['swing'] } };
    for (const source of [input, obMirror(input)]) {
        const prepared = prepareOrderBlocks(source, settings);
        expect(prepared.sweeps.some(link => link.event.index === 12)).toBe(true);
        const out = everyPrefix(source, settings);
        expect(out.candidates.find(candidate => candidate.structureEvent.index === 10)!.history.at(-1)!.reason).toBe('NO_SWEEP');
        expect(out.zones.some(zone => zone.structureEvent?.index === 10)).toBe(false);
    }
    const internalOnly = orderBlocks(obDelayedFilters, { ...settings, sweep: { ...settings.sweep, scales: ['internal'] } });
    expect(internalOnly.zones).toEqual([]);
});
test('Breaker требует последующего удержанного ретеста, может отмениться или истечь и не инвертируется бесконечно', () => {
    const baseOut = everyPrefix(obLifecycle, base);
    const candidate = baseOut.breakerCandidates.find(c => c.createdIndex === 13)!;
    expect(candidate.history.map(event => [event.state, event.index])).toEqual([['candidate', 13], ['confirmed', 14]]);
    expect(baseOut.zones.filter(zone => zone.kind === 'breaker')).toHaveLength(1);
    const requiresBos = everyPrefix(obLifecycle, { ...base, breaker: { requireStructure: true } });
    expect(requiresBos.zones.filter(zone => zone.kind === 'breaker')).toEqual([]);
    const allowsChange = everyPrefix(obLifecycle, { ...base, allowChoch: true, breaker: { requireStructure: true } });
    expect(allowsChange.zones.find(zone => zone.kind === 'breaker')!.breakerEvidence!.structureEvent!.kind).toBe('CHoCH');
    const expired = structuredClone(obLifecycle);
    expired.bars[14] = { ...expired.bars[14], open: 12.6, high: 12.7, low: 12.5, close: 12.6 };
    expired.bars[15] = { ...expired.bars[15], open: 12.6, high: 12.7, low: 12.5, close: 12.6 };
    const expiring = everyPrefix(expired, { ...base, breaker: { waitBars: 1 } });
    expect(expiring.breakerCandidates.find(c => c.createdIndex === 13)!.history.at(-1)!.state).toBe('expired');
    const cancelled = structuredClone(obLifecycle);
    cancelled.bars[14] = { ...cancelled.bars[14], open: 12.6, high: 13.4, low: 12.6, close: 13.4 };
    const invalidated = everyPrefix(cancelled, base);
    expect(invalidated.breakerCandidates.find(c => c.createdIndex === 13)!.history.at(-1)!.state).toBe('invalidated');
});
test('Несколько независимых структурных событий создают перекрывающиеся блоки с отдельными ID', () => {
    const input = obCandles([...obSeveralBreaks.bars.map(b => [b.open, b.high, b.low, b.close]), [13.3, 13.4, 13, 13.3]]);
    const out = everyPrefix(input, base), zones = out.zones.filter(z => z.kind === 'order-block');
    expect(zones).toHaveLength(2);
    expect(zones[0].source.id).toBe(zones[1].source.id);
    expect(zones[0].impulse!.id).toBe(zones[1].impulse!.id);
    expect(zones[0].structureEvent!.id).not.toBe(zones[1].structureEvent!.id);
    expect(zones[0].structureEvent!.levelId).not.toBe(zones[1].structureEvent!.levelId);
    expect(zones[0].id).not.toBe(zones[1].id);
    const events = out.events.filter(event => event.index === 9);
    expect(events).toHaveLength(2);
    expect(new Set(events.map(e => e.simultaneousId)).size).toBe(1);
    expect(events.every(e => e.intrabarOrder === 'unknown')).toBe(true);
});
test('Недопустимые параметры, OHLC и шаг цены отклоняются', () => {
    const settings: OrderBlockOptions[] = [
        { searchBars: 0 }, { maxDisplacementToStructureBars: -1 }, { maxSourceAgeBars: 0 }, { confirmationWaitBars: -1 },
        { minSizeTicks: -1 }, { maxAgeBars: 0 }, { structures: [] }, { structures: [{ pivot: obPivot }, { pivot: obPivot }] },
        { invalidation: { ticks: Infinity } }, { displacement: { ...obImpulse, period: 0 } },
        { fvg: { required: true, minTicks: -1 } }, { sweep: { required: true, scales: [] } },
        { breaker: { waitBars: 0 } },
    ];
    for (const options of settings)
        expect(() => orderBlocks(obLifecycle, options)).toThrow();
    expect(() => orderBlocks({ ...obLifecycle, tickSize: 0 }, base)).toThrow();
    const bad = structuredClone(obLifecycle);
    bad.bars[2].close = NaN;
    expect(() => orderBlocks(bad, base)).toThrow();
    const badTime = structuredClone(obLifecycle);
    badTime.bars[2].availableAt = 0;
    expect(() => orderBlocks(badTime, base)).toThrow();
});
test('Граничные правила ширины, источника, прогрева и инвалидирования проверены численно', () => {
    const cold = orderBlocks(obLifecycle, { ...base, displacement: { ...obImpulse, period: 100 } });
    expect(cold.zones).toEqual([]);
    expect(cold.candidates.every(candidate => candidate.history.at(-1)!.reason === 'NO_DISPLACEMENT')).toBe(true);
    const tooNarrow = orderBlocks(obLifecycle, { ...base, minSizeTicks: 5 });
    expect(tooNarrow.candidates.find(candidate => candidate.structureEvent.index === 6)!.history.at(-1)!.reason).toBe('NO_SOURCE');
    expect(originalZone(orderBlocks(obLifecycle, { ...base, minSizeTicks: 4 })).width).toBeCloseTo(0.4, 12);
    const window = orderBlocks(obSeveralImpulses, { ...base, searchBars: 1 });
    expect(window.candidates[0].history.at(-1)!.reason).toBe('NO_SOURCE');
    const old = everyPrefix(obDelayedFilters, { ...base, fvg: { required: true }, maxSourceAgeBars: 1 });
    expect(old.candidates.find(candidate => candidate.structureEvent.index === 10)!.history.at(-1)!.reason).toBe('SOURCE_TOO_OLD');
    const rows = obLifecycle.bars.slice(0, 7).map(bar => [bar.open, bar.high, bar.low, bar.close]);
    for (const source of [obCandles([...rows, [13, 13.1, 12.8, 12.8]]), obMirror(obCandles([...rows, [13, 13.1, 12.8, 12.8]]))]) {
        const result = everyPrefix(source, base);
        expect(originalZone(result).history.at(-1)!.state).toBe('full');
    }
    const boundary = obCandles([...rows, [12.8, 13, 12.7, 12.7]]);
    for (const source of [boundary, obMirror(boundary)]) {
        const inclusive = everyPrefix(source, { ...base, invalidation: { ticks: 1, comparison: 'at-least' } });
        const strict = everyPrefix(source, { ...base, invalidation: { ticks: 1, comparison: 'beyond' } });
        expect(originalZone(inclusive).history.at(-1)!.state).toBe('invalidated');
        expect(originalZone(strict).history.at(-1)!.state).toBe('full');
    }
    for (const source of [obGap(), obMirror(obGap())]) {
        const result = everyPrefix(source, { ...base, invalidation: { ticks: 3 } });
        const event = originalZone(result).history.at(-1)!;
        expect([event.state, event.depth, event.overlap, event.gap]).toEqual(['full', 1, false, true]);
        expect(result.breakerCandidates).toEqual([]);
    }
});
test('Дробные, малые, большие и отрицательные цены сохраняют выбранные численные соглашения', () => {
    for (const [factor, offset] of [[1, -100], [1e-8, 0], [100, 1e9]]) {
        const input = { ...obLifecycle, tickSize: obLifecycle.tickSize * factor, bars: obLifecycle.bars.map(bar => ({
                ...bar, open: bar.open * factor + offset, high: bar.high * factor + offset,
                low: bar.low * factor + offset, close: bar.close * factor + offset,
            })) };
        const full = everyPrefix(input, base), zone = originalZone(full);
        expect(zone.low).toBe(12.8 * factor + offset);
        expect(zone.high).toBe(13.2 * factor + offset);
        expect(zone.history.map(event => [event.index, event.state])).toEqual(expectedObLifecycle.map(([index, state]) => [index, state]));
        for (let k = 0; k < expectedObLifecycle.length; k++)
            expect(zone.history[k].depth).toBeCloseTo(expectedObLifecycle[k][2], 6);
    }
});
test('Дифференциальный побарный проход на непериодических рядах и зеркалах', () => {
    let seed = 7187;
    const settings: OrderBlockOptions[] = [
        { ...base, allowChoch: true }, { ...base, geometry: 'body', allowChoch: true },
        { ...base, maxAgeBars: 8, invalidation: { mode: 'wick', ticks: 1 } },
        { ...base, fvg: { required: true, requireActive: false }, confirmationWaitBars: 1 },
        { ...base, sweep: { required: true, options: { pivots: [obPivot] }, maxAgeBars: 4 }, allowChoch: true },
        { ...base, structures: [{ pivot: { ...obPivot, left: 2 }, structure: { changeLevel: 'protected' } }], allowChoch: true },
    ];
    for (let run = 0; run < 5; run++) {
        let close = 100;
        const rows = Array.from({ length: 35 }, () => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const open = close + (seed % 11 - 5) * 0.1;
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            close = open + (seed % 23 - 11) * 0.2;
            return [open, Math.max(open, close) + 0.3, Math.min(open, close) - 0.3, close];
        });
        const original = obCandles(rows);
        for (const input of [original, obMirror(original)])
            for (const options of settings)
                everyPrefix(input, options);
    }
});
