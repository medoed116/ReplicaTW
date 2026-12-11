import { expect, test } from 'bun:test';
import { isDeepStrictEqual } from 'node:util';
import { IncrementalDealingRangeEngine, DealingRangeDeltaConsumer, dealingRanges } from '../src/trading-intelligence/smc';
import type { SmcInput, DealingRangeResult, DealingRangeOptions, DealingRangeDeltaUpdate } from '../src/trading-intelligence/smc';
import { referenceDealingRanges } from './helpers/dealing-range-reference';
import { ascending, descending, lifecycle, replacement, prices, candles, mirror, expectedVersions } from './fixtures/dealing-range/golden';
const options = { left: 1, right: 1 }, wire = <T>(v: T): T => JSON.parse(JSON.stringify(v));
function aliases(r: DealingRangeResult) {
    const events = new Map(r.events.map(e => [e.id, e]));
    for (const range of r.ranges)
        for (const e of range.history)
            expect(e).toBe(events.get(e.id));
}
function prefixes(input: SmcInput, o: DealingRangeOptions = options) {
    const e = new IncrementalDealingRangeEngine({ ...input, bars: [] }, o), s = e.openDeltaSession(), c = new DealingRangeDeltaConsumer(wire(s.synchronize())), old: {
        r: DealingRangeResult;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        c.apply(wire(s.read()));
        const part = { ...input, bars: input.bars.slice(0, n) }, r = c.snapshot();
        expect(isDeepStrictEqual(r, e.snapshot())).toBe(true);
        expect(r).toEqual(dealingRanges(part, o));
        expect(r).toEqual(referenceDealingRanges(part, o));
        aliases(r);
        for (const x of old)
            expect(JSON.stringify(x.r)).toBe(x.json);
        old.push({ r, json: JSON.stringify(r) });
        const sync = s.synchronize();
        c.synchronize(wire(sync));
        expect(isDeepStrictEqual(c.snapshot(), r)).toBe(true);
        aliases(c.snapshot());
    }
    return c.snapshot();
}
test('Каждый prefix/sync/batch/frozen: направления, replacements, Fibonacci/OTE, mirrors/asymmetric', () => {
    for (const input of [ascending, descending, lifecycle, replacement])
        for (const data of [input, mirror(input)])
            for (const [left, right] of [[1, 1], [1, 3], [3, 1], [2, 3]])
                for (const custom of [{}, { fibonacci: [1, .5, 0, .5], ote: { start: .5, end: .75, level: .625 } }, { fibonacci: [], ote: { start: 0, end: 1, level: 0 } }])
                    prefixes(data, { left, right, ...custom });
    expect(prefixes(ascending).ranges[0].ote).toEqual({ low: 119, high: 138, ratio: .705, level: 129.5 });
    expect(prefixes(descending).ranges[0].ote).toEqual({ low: 162, high: 181, ratio: .705, level: 170.5 });
    expect(prefixes(lifecycle).ranges.map(r => ({ index: r.index, startIndex: r.startIndex, endIndex: r.endIndex, low: r.low, high: r.high, direction: r.direction, history: r.history.map(e => [e.index, e.kind]) }))).toEqual(expectedVersions.map(v => ({ ...v, history: v.history.map(x => [...x]) })));
});
test('EQ/OTE/epsilon/tickSize boundaries, dual, invalid geometry and outside-on-confirmation', () => {
    const dual = candles([[150, 160, 140, 150], [150, 200, 100, 150], [150, 160, 140, 150]]);
    expect(prefixes(dual).exclusions[0].reason).toBe('ambiguous-same-index');
    for (const high of [90, 100])
        for (const input of [prices([150, 100, 160, 200, 160, 80, 80, high, 70]), mirror(prices([150, 100, 160, 200, 160, 80, 80, high, 70]))])
            expect(prefixes(input).exclusions.at(-1)?.reason).toBe('invalid-geometry');
    expect(prefixes(prices([150, 100, 160, 200, 90])).exclusions.at(-1)?.reason).toBe('outside-on-confirmation');
    for (const tickSize of [.1, .2, 1e-8])
        for (const close of [100, 100 - 5e-11, 100 - 2e-10, 119, 119 - 5e-11, 119 - 2e-10, 129.5, 138, 138 + 5e-11, 138 + 2e-10, 150, 150 + 5e-11, 150 + 2e-10, 200, 200 + 2e-10])
            for (const data of [prices([150, 100, 160, 200, 160, close]), mirror(prices([150, 100, 160, 200, 160, close]))])
                prefixes({ ...data, tickSize });
    for (const input of [prices([]), prices([100]), prices([100, 100, 100]), prices([150, 100, 160, 200, 160, 99, 98, 97])])
        prefixes(input);
});
test('Break then replacement: two observations same bar, one event object and no reactivation', () => {
    const input = candles([...ascending.bars.map(b => [b.open, b.high, b.low, b.close]), [170, 240, 165, 170], [220, 230, 210, 220]]);
    const r = prefixes(input);
    const same = r.observations.filter(o => o.index === 6);
    expect(same).toHaveLength(2);
    expect(same[0].rangeId).not.toBe(same[1].rangeId);
    expect(same.map(x => x.price)).toEqual([220, 220]);
    const e = new IncrementalDealingRangeEngine({ ...input, bars: input.bars.slice(0, 6) }, options), s = e.openDeltaSession(), c = new DealingRangeDeltaConsumer(s.synchronize());
    e.append(input.bars.slice(6), input.asOf);
    const d = s.read();
    c.apply(d);
    expect(c.snapshot()).toEqual(r);
    expect(d.changes.filter(x => x.kind === 'event').length).toBe(2);
    aliases(c.snapshot());
    const broken = prefixes(prices([150, 100, 160, 200, 160, 99, 98, 97]));
    expect(broken.observations.map(o => o.index)).toEqual([4, 5]);
});
test('Delayed/open/packet/advance/updateSnapshot, revisions/reset, snapshots and detached payload', () => {
    for (const packet of [false, true]) {
        const input = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) }, e = new IncrementalDealingRangeEngine({ ...input, bars: [], asOf: 0 }, options), s = e.openDeltaSession(), c = new DealingRangeDeltaConsumer(s.synchronize());
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            c.apply(s.read());
            expect(c.snapshot()).toEqual(referenceDealingRanges({ ...input, asOf }, options));
            aliases(c.snapshot());
        }
    }
    const input = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 4 ? { ...b, closed: false } : b) }, e = new IncrementalDealingRangeEngine(input, options), s = e.openDeltaSession(), c = new DealingRangeDeltaConsumer(s.synchronize()), old = c.snapshot(), json = JSON.stringify(old);
    e.updateOpen(4, { ...input.bars[4], high: 1000, low: -1000 }, input.asOf);
    expect(s.read().changes).toEqual([]);
    c.synchronize(s.synchronize());
    e.updateOpen(4, lifecycle.bars[4], input.asOf);
    const d = s.read();
    c.apply(d);
    expect(c.snapshot()).toEqual(e.snapshot());
    (d.changes.find(x => x.kind === 'range') as any).value.fibonacci[0].price = 999;
    expect(c.snapshot()).toEqual(e.snapshot());
    expect(JSON.stringify(old)).toBe(json);
    expect(() => e.updateSnapshot({ ...lifecycle, version: 'v2' })).toThrow();
    expect(() => e.updateSnapshot({ ...lifecycle, tickSize: .2 })).toThrow();
    expect(() => e.updateSnapshot({ ...lifecycle, bars: lifecycle.bars.map((b, i) => i ? b : { ...b, high: 999 }) })).toThrow();
    e.reset({ ...lifecycle, version: 'v2', tickSize: .2 }, { left: 2, right: 3, fibonacci: [0, .5, 1] });
    expect(() => s.read()).toThrow();
    const next = e.openDeltaSession();
    c.synchronize(next.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
    const x = new IncrementalDealingRangeEngine({ ...lifecycle, bars: [], asOf: 0 }, options), t = x.openDeltaSession(), y = new DealingRangeDeltaConsumer(t.synchronize());
    for (const asOf of [180, 300, lifecycle.asOf])
        x.updateSnapshot({ ...lifecycle, asOf });
    y.apply(t.read());
    expect(y.snapshot()).toEqual(referenceDealingRanges(lifecycle, options));
});
function fixture() { const e = new IncrementalDealingRangeEngine({ ...lifecycle, bars: [] }, options), s = e.openDeltaSession(), c = new DealingRangeDeltaConsumer(s.synchronize()); e.append(lifecycle.bars, lifecycle.asOf); return { e, s, c, d: s.read() }; }
test('Atomic preflight rejects malformed links/geometry/offsets/lifecycle/observations', () => {
    const edits: ((d: DealingRangeDeltaUpdate) => void)[] = [
        d => (d.changes.find(x => x.kind === 'pivot') as any).value.id += 'bad',
        d => (d.changes.find(x => x.kind === 'pivot') as any).from++,
        d => (d.changes.find(x => x.kind === 'pivot') as any).value.confirmationIndex = 0,
        ...['id', 'activationId', 'startPivotId', 'endPivotId', 'lowPivotId', 'highPivotId'].map(field => (d: DealingRangeDeltaUpdate) => (d.changes.find(x => x.kind === 'range') as any).value[field] += 'bad'),
        ...['low', 'high', 'width', 'eq', 'startIndex', 'endIndex'].map(field => (d: DealingRangeDeltaUpdate) => (d.changes.find(x => x.kind === 'range') as any).value[field]++),
        d => (d.changes.find(x => x.kind === 'range') as any).value.fibonacci[0].price++,
        d => (d.changes.find(x => x.kind === 'range') as any).value.ote.level++,
        d => (d.changes.find(x => x.kind === 'range') as any).value.ote.low++,
        d => (d.changes.find(x => x.kind === 'range') as any).from++,
        d => (d.changes.find(x => x.kind === 'event') as any).historyFrom++,
        d => (d.changes.find(x => x.kind === 'event') as any).value.rangeId = 'missing',
        d => (d.changes.find(x => x.kind === 'event') as any).value.availableAt = d.asOf + 1,
        d => (d.changes.find(x => x.kind === 'event') as any).value.occurredAt = -999,
        d => (d.changes.find(x => x.kind === 'event') as any).value.position = 'discount',
        d => (d.changes.find(x => x.kind === 'observation') as any).value.inOte = true,
        d => (d.changes.find(x => x.kind === 'observation') as any).from++,
        d => (d.changes.find(x => x.kind === 'observation') as any).value.price = 123,
        d => { const pos = d.changes.findIndex(x => x.kind === 'event'); d.changes.splice(pos, 1); },
        d => d.changes.push(structuredClone(d.changes[0])),
    ];
    for (const edit of edits) {
        const { e, s, c, d } = fixture(), before = c.snapshot(), meta = c.metadata;
        edit(d);
        expect(() => c.apply(d)).toThrow();
        expect(c.snapshot()).toEqual(before);
        expect(c.metadata).toEqual(meta);
        expect(() => c.apply(s.read())).toThrow();
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
    // Атомарный отказ на уже заполненных индексах/историях.
    const { e, s, c, d } = fixture();
    c.apply(d);
    const before = c.snapshot(), meta = c.metadata;
    e.append([{ ...lifecycle.bars.at(-1)!, time: 660, closeTime: 720, availableAt: 720 }], 720);
    const bad = s.read();
    bad.changes.push({ kind: 'observation', from: 0, value: before.observations[0] });
    expect(() => c.apply(bad)).toThrow();
    expect(c.snapshot()).toEqual(before);
    expect(c.metadata).toEqual(meta);
});
test('Exclusion refs/reasons, terminal links, malformed sync and atomic resync refusal', () => {
    for (const input of [candles([[150, 160, 140, 150], [150, 200, 100, 150], [150, 160, 140, 150]]), prices([150, 100, 160, 200, 90]), prices([150, 100, 160, 200, 160, 80, 80, 90, 70])]) {
        const e = new IncrementalDealingRangeEngine({ ...input, bars: [] }, options), s = e.openDeltaSession(), c = new DealingRangeDeltaConsumer(s.synchronize());
        e.append(input.bars, input.asOf);
        const d = s.read(), before = c.snapshot(), meta = c.metadata;
        (d.changes.find(x => x.kind === 'exclusion') as any).value.pivotIds[0] = 'missing';
        expect(() => c.apply(d)).toThrow();
        expect(c.snapshot()).toEqual(before);
        expect(c.metadata).toEqual(meta);
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
    const { e, s, c, d } = fixture();
    c.apply(d);
    for (const edit of [(v: ReturnType<typeof s.synchronize>) => v.ranges[0].ote.high++, (v: ReturnType<typeof s.synchronize>) => v.events[0].rangeId = 'bad', (v: ReturnType<typeof s.synchronize>) => v.observations[0].inOte = true]) {
        const before = c.snapshot(), meta = c.metadata, v = s.synchronize();
        edit(v);
        expect(() => c.synchronize(v)).toThrow();
        expect(c.snapshot()).toEqual(before);
        expect(c.metadata).toEqual(meta);
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
    const copy = c.snapshot();
    copy.ranges[0].history[0].kind = 'broken-down';
    copy.confirmedPivots[0].price = 999;
    expect(c.snapshot()).toEqual(e.snapshot());
    const initial = s.synchronize();
    initial.ranges[0].fibonacci[0].price = 999;
    expect(e.snapshot()).toEqual(dealingRanges(lifecycle, options));
});
test('Continuity/context/canonical custom coefficients/overflow/session reset', () => {
    for (const mode of ['duplicate', 'missing', 'reorder', 'context']) {
        const { c, d, s, e } = fixture();
        if (mode === 'duplicate') {
            c.apply(d);
            const before = c.snapshot(), meta = c.metadata;
            expect(() => c.apply(d)).toThrow();
            expect(c.snapshot()).toEqual(before);
            expect(c.metadata).toEqual(meta);
        }
        else {
            const before = c.snapshot(), meta = c.metadata;
            if (mode === 'missing')
                d.sequence++;
            if (mode === 'reorder')
                d.sequence = 0;
            if (mode === 'context')
                d.context.tickSize = .2;
            expect(() => c.apply(d)).toThrow();
            expect(c.snapshot()).toEqual(before);
            expect(c.metadata).toEqual(meta);
        }
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
    const { c, s, e } = fixture(), before = c.snapshot(), meta = c.metadata, bad = s.synchronize();
    bad.context.tickSize = .2;
    expect(() => c.synchronize(bad)).toThrow();
    expect(c.snapshot()).toEqual(before);
    expect(c.metadata).toEqual(meta);
    const reordered = s.synchronize();
    reordered.context.parameters = Object.fromEntries(Object.entries(reordered.context.parameters).reverse()) as any;
    reordered.context.parameters.fibonacci = [...reordered.context.parameters.fibonacci].reverse().concat(.5);
    c.synchronize(reordered);
    expect(c.snapshot()).toEqual(e.snapshot());
    const other = new IncrementalDealingRangeEngine({ ...lifecycle, tickSize: .2 }, { ...options, fibonacci: [.5, 0, 1, .5], ote: { end: .9, start: .5, level: .7 } }).openDeltaSession();
    c.synchronize(other.synchronize());
    expect(c.metadata.context.tickSize).toBe(.2);
    expect(() => c.synchronize(s.synchronize())).toThrow();
    const tiny = e.openDeltaSession(1);
    tiny.synchronize();
    e.append([{ ...lifecycle.bars[0], time: 660, closeTime: 720, availableAt: 720 }, { ...lifecycle.bars[1], time: 720, closeTime: 780, availableAt: 780 }, { ...lifecycle.bars[2], time: 780, closeTime: 840, availableAt: 840 }], 840);
    expect(() => tiny.read()).toThrow('resync');
    new DealingRangeDeltaConsumer(tiny.synchronize());
});
test('Weighted Fibonacci/pivotIds checked before copying overflowing payload', async () => {
    const { createDealingRangeDeltaJournal } = await import('../src/trading-intelligence/smc/dealing-range-delta');
    const e = new IncrementalDealingRangeEngine({ ...ascending, bars: [] }, options), result = e.snapshot();
    for (const kind of ['range', 'exclusion']) {
        const j = createDealingRangeDeltaJournal({ symbol: result.symbol, timeframe: result.timeframe, version: result.version, tickSize: result.tickSize, parameters: result.parameters }, () => ({ processedBars: 0, asOf: ascending.asOf }), () => result, kind === 'range' ? 5 : 2);
        j.session.synchronize();
        if (kind === 'range') {
            const { history, ...r } = dealingRanges(ascending, options).ranges[0];
            Object.defineProperty(r, 'eq', { enumerable: true, get() { throw new Error('Must not clone range'); } });
            expect(() => j.record({ kind: 'range', from: 0, value: r })).not.toThrow();
        }
        else {
            const v = { index: 2, confirmedAt: 180, availableAt: 180, pivotIds: ['a', 'b'], reason: 'ambiguous-same-index' as const };
            Object.defineProperty(v, 'index', { enumerable: true, get() { throw new Error('Must not clone exclusion'); } });
            expect(() => j.record({ kind: 'exclusion', from: 0, value: v })).not.toThrow();
        }
        expect(() => j.session.read()).toThrow('resync');
    }
});
test('Retired range and decreasing confirmedAt are rejected without partial append', () => {
    for (const mode of ['retired', 'time']) {
        const { e, s, c, d } = fixture();
        c.apply(d);
        const before = c.snapshot(), meta = c.metadata;
        e.append([11, 12].map(i => ({ ...lifecycle.bars.at(-1)!, time: i * 60, closeTime: (i + 1) * 60, availableAt: (i + 1) * 60 })), 780);
        const next = s.read(), obs = next.changes.filter(x => x.kind === 'observation');
        expect(obs.length).toBe(2);
        if (mode === 'retired')
            obs[0].value.rangeId = before.ranges[0].id;
        else
            obs[1].value.confirmedAt = 700;
        expect(() => c.apply(next)).toThrow();
        expect(c.snapshot()).toEqual(before);
        expect(c.metadata).toEqual(meta);
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
    }
});
