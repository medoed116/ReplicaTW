import { expect, test } from 'bun:test';
import { createMtfTimeline, synchronizeTimeframes } from '../src/trading-intelligence/smc/multi-timeframe';
import type { MtfTimeline, MtfOptions } from '../src/trading-intelligence/smc/multi-timeframe';
import type { SmcInput } from '../src/trading-intelligence/smc/contracts';
import { input, htf, ltf, timeline, expected } from './fixtures/multi-timeframe/golden';
import { referenceMtf } from './helpers/multi-timeframe-reference';
import { multiTimeframeContextExample } from '../scripts/example-multi-timeframe';
function check<T>(l: SmcInput, h: SmcInput, t: MtfTimeline<T>, options: MtfOptions = {}) {
    const full = synchronizeTimeframes(l, h, t, options);
    expect(full).toEqual(referenceMtf(l, h, t, options));
    for (let n = 0; n <= l.bars.length; n++) {
        const part = { ...l, bars: l.bars.slice(0, n) }, actual = synchronizeTimeframes(part, h, t, options);
        expect(actual).toEqual(referenceMtf(part, h, t, options));
        expect(actual.decisions).toEqual(full.decisions.filter(d => d.index < n));
    }
    const moments = new Set([0, ...l.bars.flatMap(b => [b.closeTime - 1, b.closeTime, b.availableAt - 1, b.availableAt]), ...h.bars.flatMap(b => [b.closeTime - 1, b.closeTime, b.availableAt - 1, b.availableAt]), ...t.records.flatMap(r => [r.availableAt - 1, r.availableAt])]);
    for (const asOf of moments) {
        const a = { ...l, asOf }, b = { ...h, asOf }, actual = synchronizeTimeframes(a, b, t, options);
        expect(actual).toEqual(referenceMtf(a, b, t, options));
        expect(actual.decisions).toEqual(full.decisions.filter(d => d.availableAt <= asOf && d.confirmedAt <= asOf));
    }
    for (let n = 0; n <= h.bars.length; n++) {
        const part = { ...h, bars: h.bars.slice(0, n) }, prefix = { ...t, records: t.records.filter(r => r.index < n) }, actual = synchronizeTimeframes(l, part, prefix, options);
        expect(actual).toEqual(referenceMtf(l, part, prefix, options));
        const close = n ? h.bars[n - 1].closeTime : h.bars[0]?.closeTime - 1;
        expect(actual.decisions.filter(d => d.confirmedAt <= close)).toEqual(full.decisions.filter(d => d.confirmedAt <= close));
    }
}
test('Ручной пример 3600/3660: решение3600 отсутствует,3900 доступно; полные времена и origin', () => {
    const t = timeline(), r = synchronizeTimeframes(ltf, htf, t);
    expect(r.decisions.map(d => [d.status, d.record?.originId ?? null, d.decisionAt])).toEqual(expected.map(x => [...x]));
    expect(r.decisions[1]).toEqual({ id: r.id + '/decision/3600', index: 1, confirmedAt: 3900, availableAt: 3900, decisionAt: 3900, status: 'known', record: t.records[0], age: 300, updates: [t.records[0]] });
    expect(t.records[0]).toMatchObject({ originId: 'origin-0', index: 0, confirmedAt: 3600, availableAt: 3660, value: { state: 'active', active: true } });
    expect(r.ltf).toMatchObject({ timeframe: 'LTF', version: 'LTF-v1', tickSize: .1 });
    expect(r.htf.timeframe).toBe('HTF');
    check(ltf, htf, t);
});
test('Пакетный availableAt не раскрывает будущее7200 бару3900; exchange-close — отдельная модель', () => {
    const h = { ...htf, bars: htf.bars.map(b => ({ ...b, availableAt: 20000 })) }, l = { ...ltf, bars: ltf.bars.map(b => ({ ...b, availableAt: 20000 })) }, t = timeline(h);
    const result = synchronizeTimeframes(l, h, t);
    expect(result.decisions.map(d => d.record?.index)).toEqual([0, 0, 1, 1, 1, 2]);
    expect(result.decisions[1].updates).toHaveLength(0);
    expect(synchronizeTimeframes(l, h, t, { decisionTime: 'exchange-close' }).decisions.every(d => d.status === 'missing')).toBe(true);
    check(l, h, t);
    check(l, h, t, { decisionTime: 'exchange-close' });
});
test('Поздняя инвалидация не переписывает уже принятое решение; старое запоздавшее событие не вытесняет новое', () => {
    const h = { ...htf, bars: htf.bars.map((b, i) => ({ ...b, availableAt: i === 1 ? 8000 : b.availableAt })) }, t = timeline(h);
    expect(synchronizeTimeframes(ltf, h, t).decisions[3].record?.value.state).toBe('active');
    expect(synchronizeTimeframes({ ...ltf, asOf: 9000 }, { ...h, asOf: 9000 }, t).decisions[3].record?.value.state).toBe('active');
    expect(synchronizeTimeframes(ltf, h, t).decisions[4].record?.value.state).toBe('invalidated');
    check(ltf, h, t);
    const delayed = timeline(htf, { 0: 10000 }), result = synchronizeTimeframes(ltf, htf, delayed);
    expect(result.decisions[4].record?.originId).toBe('origin-1');
    expect(result.decisions[4].updates.map(r => r.originId)).toEqual(['origin-0']);
    check(ltf, htf, delayed);
});
test('Открытый HTF, закрытый неполученный HTF, открытый LTF и одновременное закрытие', () => {
    const openH = { ...htf, bars: htf.bars.map((b, i) => ({ ...b, closed: i !== 1 })) };
    expect(synchronizeTimeframes(ltf, openH, timeline()).decisions.at(-1)?.record?.index).toBe(0);
    check(ltf, openH, timeline());
    const openL = { ...ltf, bars: ltf.bars.map((b, i) => ({ ...b, closed: i !== 2 })) };
    expect(synchronizeTimeframes(openL, htf, timeline()).decisions).toHaveLength(2);
    check(openL, htf, timeline());
    const simultaneous = { ...htf, bars: htf.bars.map((b, i) => ({ ...b, availableAt: i === 0 ? 3600 : b.availableAt })) };
    expect(synchronizeTimeframes(ltf, simultaneous, timeline(simultaneous)).decisions[0].record?.index).toBe(0);
    check(ltf, simultaneous, timeline(simultaneous));
});
test('Пропуск, session gap, неравномерные свечи и stale/missing без заполнения', () => {
    const h = input('D', [[0, 1000, 1005], [3000, 7000, 7010], [10000, 15000, 15000]]), l = input('subframe', [[500, 800, 800], [1000, 1500, 1500], [7000, 8000, 8000], [14000, 16000, 16000]]), t = timeline(h);
    const r = synchronizeTimeframes(l, h, t, { maxAge: 500 });
    expect(r.decisions.map(d => d.status)).toEqual(['missing', 'known', 'stale', 'stale']);
    expect(r.decisions[2].record?.index).toBe(1);
    check(l, h, t, { maxAge: 500 });
    const empty = { ...h, bars: [] }, et = { ...t, records: [] };
    expect(synchronizeTimeframes(l, empty, et).decisions.every(d => d.status === 'missing')).toBe(true);
});
test('Каноничность контекстов, разные версии/tickSize, несовместимость и недопустимые времена', () => {
    const t = timeline(), r = synchronizeTimeframes(ltf, htf, t, { ltfContext: { a: 1, b: 2 } });
    expect(synchronizeTimeframes(ltf, htf, { ...t, source: { tickSize: .1, version: 'HTF-v1', timeframe: 'HTF', symbol: 'MTF-GOLD' } }, { ltfContext: { b: 2, a: 1 } })).toEqual(r);
    expect(synchronizeTimeframes(ltf, htf, t, { maxAge: 0 }).id).not.toBe(synchronizeTimeframes(ltf, htf, t).id);
    const revised = { ...htf, version: 'revision2' };
    expect(() => synchronizeTimeframes(ltf, revised, t)).toThrow();
    expect(synchronizeTimeframes(ltf, revised, timeline(revised)).id).not.toBe(synchronizeTimeframes(ltf, htf, t).id);
    const l = { ...ltf, tickSize: .2 }, h = { ...htf, tickSize: .2 };
    expect(synchronizeTimeframes(l, h, timeline(h)).id).not.toBe(synchronizeTimeframes(ltf, htf, t).id);
    expect(() => synchronizeTimeframes(ltf, h, timeline(h))).toThrow();
    expect(() => synchronizeTimeframes({ ...ltf, symbol: 'other' }, htf, t)).toThrow();
    expect(() => synchronizeTimeframes(ltf, htf, { ...t, records: t.records.map((x, i) => i === 0 ? { ...x, availableAt: 3600 } : x) })).toThrow();
    expect(() => synchronizeTimeframes(ltf, htf, { ...t, records: t.records.map((x, i) => i === 0 ? { ...x, confirmedAt: 3500 } : x) })).toThrow();
    expect(() => synchronizeTimeframes(ltf, htf, t, { maxAge: -1 })).toThrow();
    expect(() => createMtfTimeline(htf, { key: 'x', calculator: 'x', parameters: { bad: Infinity } }, [], () => null)).toThrow();
});
test('Типизированные histories и snapshots: поздний terminal не становится ранним state', () => {
    const history = [{ id: 'activate', index: 0, confirmedAt: 3600, availableAt: 3660, state: 'active', depth: 0 }, { id: 'stop', index: 1, confirmedAt: 7200, availableAt: 7200, state: 'invalidated', depth: 1 }];
    const t = createMtfTimeline(htf, { key: 'FVG-zone/level1', calculator: 'FVG', parameters: { minTicks: 1 } }, history, e => ({ state: e.state, depth: e.depth }));
    history[0].state = 'mutated';
    expect(t.records[0].value.state).toBe('active');
    const r = synchronizeTimeframes(ltf, htf, t);
    expect(r.decisions[1].record?.value).toEqual({ state: 'active', depth: 0 });
    expect(r.decisions[2].record?.value).toEqual({ state: 'invalidated', depth: 1 });
    check(ltf, htf, t);
});
test('Несколько переходов на одном HTF баре, канонический descriptor и null-состояние', () => {
    const rows = [{ id: 'a', index: 0, confirmedAt: 3600, availableAt: 3660, state: 'active' }, { id: 'b', index: 1, confirmedAt: 7200, availableAt: 7200, state: 'broken' }, { id: 'c', index: 1, confirmedAt: 7200, availableAt: 7200, state: 'new' }];
    const a = createMtfTimeline(htf, { key: 'states', calculator: 'manual', parameters: { x: 1, nested: { a: 1, b: 2 } } }, rows, e => ({ state: e.state }));
    const b = createMtfTimeline(htf, { calculator: 'manual', parameters: { nested: { b: 2, a: 1 }, x: 1 }, key: 'states' }, rows, e => ({ state: e.state }));
    expect(a).toEqual(b);
    const r = synchronizeTimeframes(ltf, htf, a);
    expect(r.decisions[2].record?.value.state).toBe('new');
    expect(r.decisions[2].updates.map(e => e.originId)).toEqual(['b', 'c']);
    check(ltf, htf, a);
    const emptyState = createMtfTimeline(htf, { key: 'clear', calculator: 'manual', parameters: {} }, rows.slice(0, 1), () => null);
    expect(synchronizeTimeframes(ltf, htf, emptyState).decisions[1]).toMatchObject({ status: 'known', record: { value: null } });
    expect(() => createMtfTimeline(htf, { key: 'invalid', calculator: 'manual', parameters: {} }, [rows[1], rows[0]], e => e.state)).toThrow();
});
test('Сквозной HTF Structure + HTF Dealing Range + независимый LTF контекст', () => {
    const example = multiTimeframeContextExample(), last = example.at(-1)!;
    expect(example[0].structure).toBeNull();
    expect(example[0].range).toBeNull();
    expect(last.structure?.trend).toBe('bullish');
    expect(last.range).toMatchObject({ active: true, low: 120, high: 210, eq: 165 });
    expect(last.position).toBe('discount');
});
