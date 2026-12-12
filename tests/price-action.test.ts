import { test, expect } from 'bun:test';
import { priceAction, priceActionParameters, patternKinds } from '../src/trading-intelligence/price-action/patterns';
import { calculatePriceAction, preflightPriceAction, priceActionLimits } from '../src/trading-intelligence/price-action/transport';
import { defaultPaConfig, restorePaConfig } from '../src/chart/price-action-settings';
import { falseBreak, geometry, input, manual, mirror, options, pivot } from './fixtures/price-action/manual';
import type { Ohlc } from './fixtures/price-action/manual';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
test('Manual full OHLC golden events and bearish mirrors: independent expected indices/prices/times', () => {
    for (const f of manual)
        for (const reflected of [false, true]) {
            const original = input(f.rows), source = reflected ? mirror(original) : original, r = priceAction(source, options(f.kind));
            expect(r.processedBars).toBe(f.rows.length);
            expect(r.signals.length).toBe(1);
            const s = r.signals[0], direction = f.direction === 'neutral' ? 'neutral' : reflected ? 'bearish' : 'bullish';
            expect(s.kind).toBe(f.kind);
            expect(s.index).toBe(f.index);
            expect(s.direction).toBe(direction);
            expect(s.time).toBe(f.index * 60);
            expect(s.confirmedAt).toBe((f.index + 1) * 60);
            expect(s.availableAt).toBe((f.index + 1) * 60);
            expect(s.sourceIndices).toEqual(f.kind === 'pin' ? [0] : [0, 1]);
            expect(s.price).toBe(source.bars[f.index][direction === 'bullish' ? 'low' : 'high']);
            expect(s.context).toEqual({ trend: 'unknown', support: undefined, resistance: undefined, structureEvent: undefined });
            expect(s.id).toBe(`MANUAL/1/1/${JSON.stringify({ tickSize: .1, ...priceActionParameters(options(f.kind), .1) })}/pa/${f.kind}/${direction}/${s.time}/`);
        }
});
test('Strict inside/outside boundaries, doji, flat, engulfing body vs wick, equal bodies not expansion', () => {
    const pairs: {
        rows: Ohlc[];
        patterns: ('inside' | 'outside' | 'engulfing')[];
        count: number;
    }[] = [
        { rows: [[5, 10, 0, 6], [5, 10, 1, 7]], patterns: ['inside', 'outside'], count: 0 },
        { rows: [[5, 10, 0, 6], [5, 9, 0, 7]], patterns: ['inside', 'outside'], count: 0 },
        { rows: [[5, 10, 0, 6], [5, 9, 1, 5]], patterns: ['inside'], count: 1 },
        { rows: [[8, 100, 0, 4], [3, 10, 2, 9]], patterns: ['engulfing'], count: 1 },
        { rows: [[8, 10, 0, 4], [4, 10, 0, 8]], patterns: ['engulfing'], count: 0 },
        { rows: [[5, 5, 5, 5], [5, 5, 5, 5]], patterns: ['inside', 'outside', 'engulfing'], count: 0 },
    ];
    for (const p of pairs)
        expect(priceAction(input(p.rows), { patterns: p.patterns }).signals.length).toBe(p.count);
    expect(priceAction(input([[5, 5, 5, 5]]), options('pin')).signals).toEqual([]);
    expect(priceAction(input([[5, 10, 0, 5]]), options('pin')).signals).toEqual([]);
});
test('False breaks use previously confirmed levels, exact one tick, two directions and no future batch pivots', () => {
    for (const m of [false, true]) {
        const source = m ? mirror(input(falseBreak)) : input(falseBreak);
        const r = priceAction(source, { patterns: ['false-breakout'], pivot, breakTicks: 1 });
        expect(r.signals.map(s => [s.index, s.direction])).toEqual([[3, m ? 'bullish' : 'bearish'], [4, m ? 'bearish' : 'bullish']]);
        for (const s of r.signals) {
            const p = s.direction === 'bullish' ? s.context.support! : s.context.resistance!;
            expect(p.index).toBe(1);
            expect(p.confirmationIndex).toBe(2);
            expect(s.levelId).toBe(p.id);
            expect(s.sourceIndices).toEqual([1, s.index]);
        }
        expect(priceAction(source, { patterns: ['false-breakout'], pivot, breakTicks: 2 }).signals).toEqual([]);
        const packet = { ...source, bars: source.bars.map(b => ({ ...b, availableAt: 1000 })), asOf: 1000 };
        expect(priceAction(packet, { patterns: ['false-breakout'], pivot, breakTicks: 1 }).signals.map(s => s.index)).toEqual([3, 4]);
        expect(priceAction(packet, { patterns: ['false-breakout'], pivot: { ...pivot, right: 3 } }).signals).toEqual([]);
    }
});
test('Levels retire on close break, gaps do not count as observed false breakout, equality is not penetration', () => {
    const initial = falseBreak.slice(0, 3);
    for (const rows of [initial.concat([[10.5, 11, 9, 9.5]]), initial.concat([[8, 10, 7, 9]]), initial.concat([[8, 11, 7, 10.5], [10, 11.1, 8, 9]])]) {
        expect(priceAction(input(rows), { patterns: ['false-breakout'], pivot }).signals).toEqual([]);
    }
});
function prefixes(source: SmcInput) {
    const p = { ...geometry, patterns: [...patternKinds] }, full = priceAction(source, p);
    for (let n = 0; n <= source.bars.length; n++) {
        const prefix = { ...source, bars: source.bars.slice(0, n) };
        expect(priceAction(prefix, p).signals).toEqual(full.signals.filter(s => s.index < n));
    }
    for (const asOf of [0, 59, 60, 119, 120, 180, 239, 240, 299, 300, 900, 1000]) {
        const r = priceAction({ ...source, asOf }, p);
        expect(r.signals).toEqual(full.signals.filter(s => s.confirmedAt <= asOf && s.availableAt <= asOf));
    }
}
test('Every historical prefix/asOf, immutable results, asymmetric pivots, delayed/open/packet data', () => {
    const source = input([...falseBreak, [7, 12, 6, 11], [10, 11, 5, 6], [6, 8, 4, 7]]);
    for (const reflected of [source, mirror(source)]) {
        prefixes(reflected);
        prefixes({ ...reflected, bars: reflected.bars.map(b => ({ ...b, availableAt: 1000 })) });
        const delayed = { ...reflected, bars: reflected.bars.map((b, i) => ({ ...b, availableAt: i === 1 ? 900 : b.availableAt })) };
        prefixes(delayed);
        for (const [left, right] of [[1, 3], [3, 1], [2, 3]]) {
            const p = { ...geometry, pivot: { ...pivot, left, right }, patterns: [...patternKinds] };
            const full = priceAction(reflected, p);
            for (let n = 0; n <= reflected.bars.length; n++)
                expect(priceAction({ ...reflected, bars: reflected.bars.slice(0, n) }, p).signals).toEqual(full.signals.filter(s => s.index < n));
        }
        const before = priceAction(reflected, options('engulfing')), copy = structuredClone(before);
        const open = { ...reflected, bars: reflected.bars.map((b, i) => ({ ...b, closed: i !== 3 })) };
        expect(priceAction(open, { ...geometry, patterns: [...patternKinds] }).processedBars).toBe(3);
        priceAction({ ...reflected, bars: [...reflected.bars, { ...reflected.bars.at(-1)!, time: 480, closeTime: 540, availableAt: 540 }] }, options('engulfing'));
        expect(before).toEqual(copy);
    }
});
test('Context filters use previous trend, prior S/R, not candle colour or future structure', () => {
    const rows: Ohlc[] = [...[10, 12, 8, 14, 10, 13, 14.1].map(p => [p, p, p, p] as Ohlc), [14.1, 15, 9.9, 10.5], [10.5, 14, 10, 13]];
    const source = input(rows), p = { ...geometry, patterns: ['inside', 'reversal', 'engulfing', 'false-breakout'] as const };
    const all = priceAction(source, p).signals;
    expect(all.some(s => s.context.trend !== 'unknown')).toBe(true);
    for (const s of all)
        for (const l of [s.context.support, s.context.resistance])
            if (l)
                expect(l.confirmationIndex!).toBeLessThan(s.index);
    for (const mode of ['with', 'against'] as const) {
        const r = priceAction(source, { ...p, trend: mode });
        expect(r.signals.map(({ id, ...s }) => s)).toEqual(all.filter(s => s.direction !== 'neutral' && s.context.trend !== 'unknown' && (mode === 'with' ? s.direction === s.context.trend : s.direction !== s.context.trend)).map(({ id, ...s }) => s));
    }
    expect(priceAction(input(manual[4].rows), { ...options('reversal'), proximityTicks: 0 }).signals).toEqual([]);
    const levels = priceAction(input(falseBreak), { patterns: ['false-breakout'], pivot, proximityTicks: 0 }).signals;
    expect(levels.length).toBe(2);
});
test('Canonical identity, tickSize/version separation, asOf independence, negative/large/small prices', () => {
    const source = input(falseBreak), a = { patterns: ['false-breakout'] as const, pivot, breakTicks: 1 };
    const first = priceAction(source, a);
    expect(priceAction(source, { breakTicks: 1, pivot: { equalPolicy: 'reject', scale: 'swing', right: 1, left: 1 }, patterns: ['false-breakout'] })).toEqual(first);
    expect(priceAction({ ...source, asOf: 20000 }, a)).toEqual(first);
    expect(priceAction({ ...source, tickSize: .2 }, a).signals.length).toBe(0);
    expect(priceAction({ ...source, tickSize: .05 }, a).signals[0].id).not.toBe(first.signals[0].id);
    expect(priceAction({ ...source, version: '2' }, a).signals[0].id).not.toBe(first.signals[0].id);
    for (const factor of [1e-8, 1e6]) {
        const s = input(manual[4].rows);
        s.tickSize *= factor;
        s.bars = s.bars.map(b => ({ ...b, open: b.open * factor, high: b.high * factor, low: b.low * factor, close: b.close * factor }));
        expect(priceAction(s, options('reversal')).signals.length).toBe(1);
    }
});
test('Invalid/unset thresholds rejected, zero history, no invented Pin/Railroad defaults', () => {
    expect(priceAction(input([]))).toMatchObject({ processedBars: 0, signals: [] });
    for (const p of [{ patterns: ['pin'] }, { patterns: ['railroad'] }, { patterns: ['no'] }, { pivot: { ...pivot, left: 0 } }, { pin: { minTailBody: Infinity, maxNoseFraction: .1, bodyZoneFraction: .25 } }, { railroad: { minBodyFraction: .8, endpointTicks: Infinity } }, { breakTicks: Infinity }, { proximityTicks: NaN }, { trend: 'wrong' }])
        expect(() => priceActionParameters(p as any)).toThrow();
    expect(() => priceAction({ ...input([]), tickSize: 1e308 }, { breakTicks: 2 })).toThrow();
});
test('Worker calculation structured-clone equality, only enabled jobs, budget refusals before transport', () => {
    const source = input(falseBreak), job = { kind: 'false-breakout' as const, options: { pivot }, direction: 'all' as const };
    const result = calculatePriceAction(structuredClone({ requestId: 7, input: source, jobs: [job] }));
    expect(result.ok).toBe(true);
    if (result.ok) {
        expect(result.signals).toEqual(priceAction(source, { patterns: ['false-breakout'], pivot }).signals);
        const copy = structuredClone(result);
        copy.signals[0].context.support = undefined;
        expect(result.signals[0].context.support).toBeDefined();
    }
    expect(calculatePriceAction({ requestId: 8, input: source, jobs: [] })).toEqual({ requestId: 8, ok: true, signals: [], processedBars: 0 });
    const huge = input(Array.from({ length: priceActionLimits.bars + 1 }, () => [5, 6, 4, 5] as Ohlc));
    expect(() => preflightPriceAction(huge, [job])).toThrow('лимит');
    expect(calculatePriceAction({ requestId: 9, input: source, jobs: [{ ...job, kind: 'pin' }] }).ok).toBe(false);
});
test('Settings persistence leaves prior indicators alone, validates presentation, keeps unset thresholds', () => {
    const d = defaultPaConfig();
    expect(d.enabled).toBe(false);
    expect(d.options.pin).toBeUndefined();
    const saved = { ...d, enabled: true, bullish: '#112233', options: { ...geometry, breakTicks: 3 } };
    expect(restorePaConfig(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(restorePaConfig({ enabled: 'yes', bullish: 'red', history: 1 })).toEqual(d);
});
test('Explicit geometry thresholds: pin boundaries, tail colour independence and railroad endpoint tolerance', () => {
    const p = { patterns: ['pin'] as const, pin: { minTailBody: 2, maxNoseFraction: .1, bodyZoneFraction: .25 } };
    // R=12, тело [9,12], нижняя тень9: ровно четверть диапазона, цвет тела произволен.
    for (const rows of [[[9, 12, 0, 12]], [[12, 12, 0, 9]]] as Ohlc[][])
        expect(priceAction(input(rows), p).signals.map(s => s.direction)).toEqual(['bullish']);
    expect(priceAction(input([[8.9, 12, 0, 12]]), p).signals).toEqual([]);
    expect(priceAction(input([[9, 12, 0, 12]]), { ...p, pin: { ...p.pin, minTailBody: 3.01 } }).signals).toEqual([]);
    const decimal = input([[.3, .4, .1, .4]]);
    for (const source of [decimal, mirror(decimal)]) expect(priceAction(source, { patterns: ['pin'], pin: { minTailBody: 2, maxNoseFraction: .1, bodyZoneFraction: .4 } }).signals.length).toBe(1);
    const rail = input([[9, 10, 0, 1], [1.1, 10, 0, 9.1]]);
    expect(priceAction(rail, { patterns: ['railroad'], railroad: { minBodyFraction: .7, endpointTicks: 1 } }).signals.length).toBe(1);
    expect(priceAction(rail, { patterns: ['railroad'], railroad: { minBodyFraction: .7, endpointTicks: 0 } }).signals).toEqual([]);
    expect(priceAction(rail, { patterns: ['railroad'], railroad: { minBodyFraction: .9, endpointTicks: 1 } }).signals).toEqual([]);
});
test('Budget failure is explicit and atomic, not silent truncation of dense signal output', () => {
    const rows = Array.from({ length: 3000 }, (_, i) => i % 2 ? [1, 10, 0, 9] : [9, 10, 0, 1]) as Ohlc[];
    const r = calculatePriceAction({ requestId: 42, input: { ...input(rows), asOf: 200000 }, jobs: [{ kind: 'railroad', options: geometry, direction: 'all' }] });
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty('signals');
    expect(calculatePriceAction({ requestId: 43, input: input(manual[3].rows), jobs: [{ kind: 'railroad', options: geometry, direction: 'all' }] }).ok).toBe(true);
});
