import { expect, test } from 'bun:test';
import { isDeepStrictEqual } from 'node:util';
import { IncrementalBprEngine, BprDeltaConsumer, balancedPriceRanges } from '../src/trading-intelligence/smc';
import type { SmcInput, BprOptions, BprResult } from '../src/trading-intelligence/smc';
import { referenceBpr } from './helpers/bpr-reference';
import { lifecycle, mirror, candles, setup, expected } from './fixtures/bpr/golden';
import { imbalanceInput } from './fixtures/imbalance/performance';
function aliases(r: BprResult) { for (const z of r.zones)
    for (const event of z.history)
        expect(event).toBe(r.events.find(e => e.id === event.id)); }
function prefixes(input: SmcInput, options: BprOptions = {}) {
    const e = new IncrementalBprEngine({ ...input, bars: [] }, options), s = e.openDeltaSession(), c = new BprDeltaConsumer(s.synchronize()), old: {
        r: BprResult;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        const delta = s.read();
        c.apply(JSON.parse(JSON.stringify(delta)));
        const part = { ...input, bars: input.bars.slice(0, n) }, r = c.snapshot();
        expect(isDeepStrictEqual(r, e.snapshot())).toBe(true);
        expect(r).toEqual(balancedPriceRanges(part, options));
        expect(r).toEqual(referenceBpr(part, options));
        aliases(r);
        expect(delta.changes.filter(c => c.kind === 'event').map(c => c.kind === 'event' && c.event.id).length).toBe(new Set(delta.changes.filter(c => c.kind === 'event').map(c => c.kind === 'event' && c.event.id)).size);
        for (const x of old)
            expect(JSON.stringify(x.r)).toBe(x.json);
        if (n % 5 === 0)
            old.push({ r, json: JSON.stringify(r) });
    }
    return c.snapshot();
}
test('Полные prefixes/mirrors: multi-parent, terminal parents, expiry, gaps/touch/range-span, displacement', () => {
    const multi = candles([...setup, [13.5, 13.5, 13.4, 13.5], [14, 15, 13, 14], [12, 12, 11, 12]]);
    const terminal = candles([[9, 10, 8, 9], [14, 17, 14, 16], [14, 15, 14, 14.5], [10, 10, 10, 10]]);
    const span = candles([...setup, [12, 12, 11.5, 12], [13, 13.5, 12.5, 13], [13, 15, 11, 13], [14, 14, 14, 14]]);
    for (const input of [lifecycle, multi, terminal, span, imbalanceInput(45, 'many-bpr').input])
        for (const data of [input, mirror(input)])
            for (const options of [{}, { maxAgeBars: 2, maxFormationDistanceBars: 3 }, { fvgDisplacement: { period: 1, bodyRatio: .1, atrMultiple: .1 } }])
                prefixes(data, options);
    expect(prefixes(multi).zones.filter(z => z.index === 5)).toHaveLength(2);
    expect(prefixes(terminal).zones).toHaveLength(0);
    expect(prefixes(span).events.some(e => e.kind === 'range-span')).toBe(true);
    expect(prefixes(span).events.some(e => e.kind === 'touch')).toBe(true);
    expect(prefixes(lifecycle).zones[0].history.map(e => [e.index, e.state, e.kind])).toEqual(expected.map(x => [...x]));
});
test('Initial sync после JSON восстанавливает alias created/history/events', () => {
    const e = new IncrementalBprEngine(lifecycle), s = e.openDeltaSession(), sync = s.synchronize(), wire = JSON.parse(JSON.stringify(sync));
    const c = new BprDeltaConsumer(wire);
    expect(isDeepStrictEqual(c.snapshot(), e.snapshot())).toBe(true);
    aliases(c.snapshot());
    c.apply(s.read());
    aliases(c.snapshot());
    sync.result.zones[0].history[0].kind = 'expired';
    expect(c.snapshot()).toEqual(e.snapshot());
});
test('Open/advance/snapshot/delayed/packet и несколько обновлений до read', () => {
    for (const packet of [false, true]) {
        const input = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) };
        const e = new IncrementalBprEngine({ ...input, bars: [], asOf: 0 }), s = e.openDeltaSession(), c = new BprDeltaConsumer(s.synchronize());
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            c.apply(s.read());
            expect(c.snapshot()).toEqual(referenceBpr({ ...input, asOf }));
            expect(c.snapshot()).toEqual(e.snapshot());
            aliases(c.snapshot());
        }
    }
    const input = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 5 ? { ...b, closed: false } : b) }, e = new IncrementalBprEngine(input), s = e.openDeltaSession(), c = new BprDeltaConsumer(s.synchronize());
    e.updateOpen(5, { ...input.bars[5], high: 100 }, input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(referenceBpr(input));
    e.updateOpen(5, lifecycle.bars[5], input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(e.snapshot());
    aliases(c.snapshot());
    const x = new IncrementalBprEngine({ ...lifecycle, bars: [], asOf: 0 }), t = x.openDeltaSession(), d = new BprDeltaConsumer(t.synchronize());
    for (const asOf of [180, 360, lifecycle.asOf]) {
        x.updateSnapshot({ ...lifecycle, asOf });
        d.apply(t.read());
        expect(d.snapshot()).toEqual(referenceBpr({ ...lifecycle, asOf }));
        aliases(d.snapshot());
    }
});
test('Проверка связей и offsets: отказ атомарен даже после valid create/events в пакете', () => {
    for (const mode of ['parent', 'pair', 'activation', 'zoneId', 'eventPair', 'eventActivation', 'historyOffset', 'globalOffset', 'duplicate', 'missingCreated'] as const) {
        const e = new IncrementalBprEngine({ ...lifecycle, bars: [] }), s = e.openDeltaSession(), c = new BprDeltaConsumer(s.synchronize());
        e.append(lifecycle.bars, lifecycle.asOf);
        const d = s.read(), bad = structuredClone(d);
        const zone = bad.changes.find(c => c.kind === 'zone')!, event = bad.changes.find(c => c.kind === 'event')!;
        if (zone.kind !== 'zone' || event.kind !== 'event')
            throw new Error('Fixture');
        if (mode === 'parent')
            zone.value.bullishFvgId = 'missing';
        else if (mode === 'pair')
            zone.value.pairId = 'bad';
        else if (mode === 'activation')
            zone.value.activationId = 'bad';
        else if (mode === 'zoneId')
            event.event.zoneId = 'missing';
        else if (mode === 'eventPair')
            event.event.pairId = 'bad';
        else if (mode === 'eventActivation')
            event.event.activationId = 'bad';
        else if (mode === 'historyOffset')
            event.historyFrom++;
        else if (mode === 'globalOffset')
            event.from++;
        else if (mode === 'duplicate')
            bad.changes.push(event);
        else
            bad.changes = bad.changes.filter(c => c.kind !== 'event');
        const old = c.snapshot(), meta = c.metadata;
        expect(() => c.apply(bad)).toThrow();
        expect(c.snapshot()).toEqual(old);
        expect(c.metadata).toEqual(meta);
        expect(() => c.apply(d)).toThrow();
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
        aliases(c.snapshot());
    }
});
test('Continuity/overflow/reset/context et mutation isolation', () => {
    const e = new IncrementalBprEngine({ ...lifecycle, bars: [] }), s = e.openDeltaSession(), c = new BprDeltaConsumer(s.synchronize());
    e.append(lifecycle.bars.slice(0, 6), lifecycle.asOf);
    const first = s.read();
    e.append(lifecycle.bars.slice(6), lifecycle.asOf);
    const second = s.read();
    expect(() => c.apply(second)).toThrow();
    c.synchronize(s.synchronize());
    expect(() => c.apply(first)).toThrow();
    c.synchronize(s.synchronize());
    const empty = s.read();
    c.apply(empty);
    expect(() => c.apply(empty)).toThrow();
    c.synchronize(s.synchronize());
    const sync = s.synchronize(), old = c.snapshot(), meta = c.metadata;
    expect(() => c.synchronize({ ...sync, context: { ...sync.context, tickSize: .2 } })).toThrow();
    expect(c.snapshot()).toEqual(old);
    expect(c.metadata).toEqual(meta);
    c.synchronize(sync);
    const detached = c.snapshot();
    detached.events[0].kind = 'expired';
    expect(c.snapshot()).toEqual(e.snapshot());
    e.reset({ ...lifecycle, version: 'v2' });
    expect(() => s.read()).toThrow();
    const t = e.openDeltaSession();
    c.synchronize(t.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
    const x = new IncrementalBprEngine({ ...lifecycle, bars: [] }), tiny = x.openDeltaSession(1), d = new BprDeltaConsumer(tiny.synchronize());
    x.append(lifecycle.bars, lifecycle.asOf);
    expect(() => tiny.read()).toThrow();
    d.synchronize(tiny.synchronize());
    expect(d.snapshot()).toEqual(x.snapshot());
    aliases(d.snapshot());
    expect(() => x.updateSnapshot({ ...lifecycle, version: 'revision' })).toThrow();
});
test('Snapshot link refusal атомарен; event payload копируется один раз и не раскрывает ядро', () => {
    const e = new IncrementalBprEngine(lifecycle), s = e.openDeltaSession(), c = new BprDeltaConsumer(s.synchronize());
    for (const mode of ['parent', 'event', 'history', 'duplicate'] as const) {
        const sync = s.synchronize(), bad = structuredClone(sync), before = c.snapshot(), meta = c.metadata;
        if (mode === 'parent')
            bad.result.zones[0].firstParentId = bad.result.zones[0].lastParentId;
        else if (mode === 'event')
            bad.result.events[0].pairId = 'bad';
        else if (mode === 'history')
            bad.result.zones[0].history = [];
        else
            bad.result.events.push(bad.result.events[0]);
        expect(() => c.synchronize(bad)).toThrow();
        expect(c.snapshot()).toEqual(before);
        expect(c.metadata).toEqual(meta);
        c.synchronize(sync);
        aliases(c.snapshot());
    }
    const x = new IncrementalBprEngine({ ...lifecycle, bars: [] }), t = x.openDeltaSession(), d = new BprDeltaConsumer(t.synchronize());
    x.append(lifecycle.bars, lifecycle.asOf);
    const payload = t.read();
    d.apply(payload);
    const event = payload.changes.find(c => c.kind === 'event')!;
    if (event.kind === 'event')
        event.event.pairId = 'mutated';
    expect(d.snapshot()).toEqual(x.snapshot());
    aliases(d.snapshot());
});
test('Displacement-filtered BPR действительно создаёт пару и передаёт created alias',()=>{
 const input=structuredClone(lifecycle);input.bars[1].open=11;input.bars[4].close=17.5;
 const options={fvgDisplacement:{period:1,bodyRatio:.1,atrMultiple:.1}};
 const r=prefixes(input,options);expect(r.zones.length).toBeGreaterThan(0);aliases(r);
 prefixes(mirror(input),options);
});
