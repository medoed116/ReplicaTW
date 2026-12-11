import { test, expect } from 'bun:test';
import { inverseFairValueGaps, fairValueGaps, type IfvgOptions, type IfvgResult, type SmcInput } from '../src/trading-intelligence/smc';
import { referenceIfvg } from './helpers/ifvg-reference';
import { candles, lifecycle, setup, mirror, expectedZoneHistory } from './fixtures/ifvg/golden';
function check(input: SmcInput, options: IfvgOptions = {}) {
    const full = inverseFairValueGaps(input, options);
    expect(full).toEqual(referenceIfvg(input, options));
    expect(full.sourceFvgs).toEqual(fairValueGaps(input, options.minFvgTicks, options.fvgDisplacement));
    for (let n = 0; n <= input.bars.length; n++) {
        const part = { ...input, bars: input.bars.slice(0, n) }, out = inverseFairValueGaps(part, options);
        expect(out).toEqual(referenceIfvg(part, options));
        expect(out.sourceFvgs).toEqual(full.sourceFvgs.filter(z => z.transitions[0].index < n).map(z => ({ ...z, transitions: z.transitions.filter(t => t.index < n) })));
        for (const name of ['observations', 'candidates', 'zones'] as const) {
            const expected = full[name].filter(x => ('confirmationIndex' in x ? x.confirmationIndex : x.createdIndex) < n).map(x => ({ ...x, history: x.history.filter(e => e.index < n) }));
            expect(out[name]).toEqual(expected);
        }
    }
    expect(inverseFairValueGaps(structuredClone(input), options)).toEqual(full);
    return full;
}
function original(r: IfvgResult) { return r.sourceFvgs.find(s => s.transitions[0].index === 2)!; }
for (const reflected of [false, true]) {
    test(`Filled остаётся terminal, последующая инверсия и жизненный цикл IFVG, mirror=${reflected}`, () => {
        const input = reflected ? mirror(lifecycle) : lifecycle, r = check(input), source = original(r), ob = r.observations.find(o => o.sourceFvgId === source.id)!, candidate = r.candidates.find(c => c.sourceFvgId === source.id)!, z = r.zones.find(z => z.sourceFvgId === source.id)!;
        expect(source.transitions.map(t => [t.index, t.state])).toEqual([[2, 'active'], [3, 'filled']]);
        expect(ob.history.map(e => [e.index, e.state])).toEqual([[2, 'active'], [4, 'invalidated']]);
        expect(candidate.history.map(e => [e.index, e.state])).toEqual([[4, 'candidate'], [5, 'confirmed']]);
        expect(z.history.map(e => [e.index, e.state, e.depth])).toEqual(expectedZoneHistory);
        expect(z.low).toBe(reflected ? -14 : 10);
        expect(z.high).toBe(reflected ? -10 : 14);
        expect(z.ce).toBe(reflected ? -12 : 12);
        const config = { minFvgTicks: 1, fvgDisplacement: null, breakTicks: 0, breakComparison: 'at-least', retestDepthTicks: 0, sourceMaxAgeBars: undefined, candidateWaitBars: 10, maxAgeBars: undefined, tickSize: .1 };
        const ctx = `IFVG-SYNTH/1m/ifvg-gold-1/${JSON.stringify(config)}/ifvg`, observerId = `${ctx}/source/${source.id}`, candidateId = `${observerId}/candidate/4`;
        expect(ob.id).toBe(observerId);
        expect(candidate.id).toBe(candidateId);
        expect(candidate.sourceInvalidationId).toBe(`${observerId}/invalidated/4`);
        expect(z.id).toBe(`${candidateId}/zone`);
        expect(z.activationId).toBe(`${z.id}/activation/5`);
        expect(z.history[0]).toEqual({ id: `${z.id}/fresh/5`, ownerId: z.id, index: 5, confirmedAt: 360, availableAt: 360, occurredAt: 300, state: 'fresh', kind: 'fresh', depth: 0, barDepth: 0, overlap: false, gap: false, simultaneousId: `${ctx}/bar/5`, intrabarOrder: 'unknown' });
        expect(r.candidates.every(c => !r.zones.some(z => z.id === c.sourceFvgId))).toBe(true);
    });
    test(`Ретест позже, неправильная сторона/open, gap, отмена и сроки, mirror=${reflected}`, () => {
        const inputs = [
            candles([...setup, [9.5, 10, 9, 9], [9, 9.5, 8, 9], [11, 12, 9, 9.5], [9, 9.5, 8, 9], [9.5, 10, 9, 9.5]]),
            candles([...setup, [9.5, 10, 9, 9], [15, 16, 14, 15]]),
            candles([...setup, [9.5, 10, 9, 9], [9, 9.5, 8, 9], [9, 9.5, 8, 9], [9.5, 10, 9, 9.5]])
        ].map(x => reflected ? mirror(x) : x);
        const late = check(inputs[0]), s = original(late), c = late.candidates.find(c => c.sourceFvgId === s.id)!;
        expect(c.history.map(e => [e.index, e.state])).toEqual([[3, 'candidate'], [7, 'confirmed']]);
        const cancelled = check(inputs[1]);
        expect(cancelled.candidates.find(c => c.sourceFvgId === original(cancelled).id)!.history.at(-1)!.state).toBe('invalidated');
        const expired = check(inputs[2], { candidateWaitBars: 1 });
        expect(expired.candidates.find(c => c.sourceFvgId === original(expired).id)!.history.map(e => [e.index, e.state])).toEqual([[3, 'candidate'], [5, 'expired']]);
        const sourceExpired = check(inputs[0], { sourceMaxAgeBars: 1 });
        expect(sourceExpired.observations.find(o => o.sourceFvgId === original(sourceExpired).id)!.history.at(-1)!.state).toBe('invalidated');
        const never = reflected ? mirror(candles([...setup, [14, 15, 10, 14], [14, 15, 10, 14], [14, 15, 10, 14]])) : candles([...setup, [14, 15, 10, 14], [14, 15, 10, 14], [14, 15, 10, 14]]);
        const obs = check(never, { sourceMaxAgeBars: 1 });
        expect(obs.observations.find(o => o.sourceFvgId === original(obs).id)!.history.map(e => [e.index, e.state])).toEqual([[2, 'active'], [4, 'expired']]);
    });
    test(`Точный тик, beyond, минимальный ретест, full/gap и expiry, mirror=${reflected}`, () => {
        const basic = candles([...setup, [10, 11, 9.9, 9.9], [9.9, 10, 9, 9.9], [9.9, 12, 9, 9.9], [10, 15, 9, 14.1]]), input = reflected ? mirror(basic) : basic;
        const fine = check(input, { breakTicks: 1 }), strict = check(input, { breakTicks: 1, breakComparison: 'beyond' });
        expect(fine.candidates.find(c => c.sourceFvgId === original(fine).id)!.createdIndex).toBe(3);
        expect(strict.candidates.some(c => c.sourceFvgId === original(strict).id)).toBe(false);
        const coarse = check({ ...input, tickSize: .2 }, { breakTicks: 1 });
        expect(coarse.candidates.some(c => c.sourceFvgId === original(coarse).id)).toBe(false);
        expect(coarse.observations[0].id).not.toBe(fine.observations[0].id);
        const depth = check(input, { retestDepthTicks: 1 });
        expect(depth.zones.find(z => z.sourceFvgId === original(depth).id)!.createdIndex).toBe(5);
        const expired = check(reflected ? mirror(lifecycle) : lifecycle, { maxAgeBars: 1 });
        expect(expired.zones.find(z => z.sourceFvgId === original(expired).id)!.history.at(-1)!.state).toBe('expired');
        const gapped = candles([...setup, [10, 11, 9, 9], [9, 10, 9, 9], [14.1, 14.2, 14.1, 14.1]]), gapInput = reflected ? mirror(gapped) : gapped;
        const gap = check(gapInput, { breakTicks: 3 });
        const zone = gap.zones.find(z => z.sourceFvgId === original(gap).id)!;
        expect(zone.history.at(-1)!.state).toBe('full');
        expect(zone.history.at(-1)!.gap).toBe(true);
        expect(zone.history.at(-1)!.overlap).toBe(false);
    });
}
test('Пакеты, задержки, открытые данные, версии, tickSize и каноничность', () => {
    const base = check(lifecycle), packet = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map(b => ({ ...b, availableAt: 10000 })) };
    const p = check(packet);
    expect(p.zones[0].history.every(e => e.availableAt === 10000)).toBe(true);
    const open = structuredClone(lifecycle);
    open.bars[4].closed = false;
    expect(inverseFairValueGaps(open)).toEqual(inverseFairValueGaps({ ...open, bars: open.bars.slice(0, 4) }));
    open.bars[4] = { ...open.bars[4], high: 100, low: -100, close: 50 };
    expect(inverseFairValueGaps(open).zones).toHaveLength(0);
    const delayed = structuredClone(lifecycle);
    delayed.bars[4].availableAt = 9999;
    expect(inverseFairValueGaps(delayed).zones).toHaveLength(0);
    check({ ...delayed, asOf: 10000 });
    expect(check({ ...lifecycle, version: 'v2' }).zones[0].id).not.toBe(base.zones[0].id);
    expect(check({ ...lifecycle, tickSize: .2 }).zones[0].id).not.toBe(base.zones[0].id);
    expect(inverseFairValueGaps(lifecycle, { breakTicks: 1, candidateWaitBars: 8 })).toEqual(inverseFairValueGaps(lifecycle, { candidateWaitBars: 8, breakTicks: 1 }));
    for (let n = 0; n <= lifecycle.bars.length; n++)
        expect(inverseFairValueGaps({ ...lifecycle, asOf: n * 60 })).toEqual(inverseFairValueGaps({ ...lifecycle, asOf: n * 60, bars: lifecycle.bars.slice(0, n) }));
});
test('Дифференциальные непериодические ряды и численные масштабы', () => {
    let seed = 73;
    for (let run = 0; run < 5; run++) {
        let close = 10;
        const rows = Array.from({ length: 32 }, () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; const open = close; close += (seed % 31 - 15) / 5; return [open, Math.max(open, close) + .2, Math.min(open, close) - .2, close]; });
        for (const data of [candles(rows), mirror(candles(rows))])
            for (const opts of [{}, { breakTicks: 1, candidateWaitBars: 2, sourceMaxAgeBars: 8, maxAgeBars: 4 }, { breakComparison: 'beyond' as const, retestDepthTicks: 1 }])
                check(data, opts);
    }
    for (const [scale, offset] of [[1e-8, 0], [1, -100], [100, 1e9]]) {
        const data = { ...lifecycle, tickSize: .1 * scale, bars: lifecycle.bars.map(b => ({ ...b, open: b.open * scale + offset, high: b.high * scale + offset, low: b.low * scale + offset, close: b.close * scale + offset })) };
        check(data);
    }
});
test('Неверные настройки отклоняются; недостаточная история пуста', () => {
    for (const opts of [{ breakTicks: -1 }, { minFvgTicks: Infinity }, { candidateWaitBars: 0 }, { maxAgeBars: -1 }, { sourceMaxAgeBars: 0 }, { retestDepthTicks: NaN }, { breakComparison: 'bad' }, { fvgDisplacement: { period: 0, bodyRatio: .5, atrMultiple: 1 } }] as IfvgOptions[])
        expect(() => inverseFairValueGaps(lifecycle, opts)).toThrow();
    expect(inverseFairValueGaps({ ...lifecycle, bars: lifecycle.bars.slice(0, 2) }).zones).toEqual([]);
});
test('Кандидат не подтверждается на собственном баре; repeated close не создаёт дублей', () => {
    const raw = candles([...setup, [10, 14, 9.8, 9.8], [9.8, 10, 9.6, 9.6], [9.6, 10, 9.5, 9.6], [9.6, 10, 9.5, 9.6]]);
    for (const data of [raw, mirror(raw)]) {
        const r = check(data, { breakTicks: 3 }), id = original(r).id, candidates = r.candidates.filter(c => c.sourceFvgId === id);
        expect(candidates).toHaveLength(1);
        expect(candidates[0].history.map(e => [e.index, e.state])).toEqual([[4, 'candidate'], [5, 'confirmed']]);
        const expired = check(data, { sourceMaxAgeBars: 1, breakTicks: 3 });
        expect(expired.candidates.some(c => c.sourceFvgId === original(expired).id)).toBe(false);
    }
});
test('Узкая допустимая зона и epsilon дальней границы IFVG', () => {
    for (const reflected of [false, true]) {
        const data = candles([[.8, 1, .7, .9], [1.1, 1.8, 1.1, 1.7], [1.5, 2, 1 + 5e-11, 1.5], [.8, .9, .7, .8], [.8, 1, .7, .8], [.8, 1 + 5e-11, .7, .8]]);
        const r = check(reflected ? mirror(data) : data, { minFvgTicks: 0 }), z = r.zones.find(z => z.sourceFvgId === original(r).id)!;
        expect(z.history.at(-1)!.depth).toBe(1);
    }
});
test('Новый контакт меньшей глубины сохраняет partial/max depth', () => {
    const rows = lifecycle.bars.slice(0, 8).map(b => [b.open, b.high, b.low, b.close]);
    for (const originalInput of [candles([...rows, [9, 9.5, 8, 9], [9, 11, 8, 9]]), mirror(candles([...rows, [9, 9.5, 8, 9], [9, 11, 8, 9]]))]) {
        const r = check(originalInput), z = r.zones.find(z => z.sourceFvgId === original(r).id)!;
        expect(z.history.at(-1)!.state).toBe('partial');
        expect(z.history.at(-1)!.kind).toBe('tested');
        expect(z.history.at(-1)!.depth).toBe(.5);
        expect(z.history.at(-1)!.barDepth).toBe(.25);
    }
});
