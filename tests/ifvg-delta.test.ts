import { expect, test } from 'bun:test';
import { IncrementalIfvgEngine, IfvgDeltaConsumer, inverseFairValueGaps } from '../src/trading-intelligence/smc';
import type { IfvgOptions } from '../src/trading-intelligence/smc/ifvg';
import type { SmcInput } from '../src/trading-intelligence/smc';
import { referenceIfvg } from './helpers/ifvg-reference';
import { lifecycle, mirror } from './fixtures/ifvg/golden';
import { imbalanceInput } from './fixtures/imbalance/performance';
function prefixes(input: SmcInput, options: IfvgOptions = {}) {
    const e = new IncrementalIfvgEngine({ ...input, bars: [] }, options), s = e.openDeltaSession(), c = new IfvgDeltaConsumer(s.synchronize());
    const old: {
        result: ReturnType<typeof e.snapshot>;
        json: string;
    }[] = [];
    for (let n = 0; n <= input.bars.length; n++) {
        if (n)
            e.append([input.bars[n - 1]], input.asOf);
        const delta = s.read();
        c.apply(delta);
        const part = { ...input, bars: input.bars.slice(0, n) }, result = c.snapshot();
        expect(result).toEqual(e.snapshot());
        expect(result).toEqual(inverseFairValueGaps(part, options));
        expect(result).toEqual(referenceIfvg(part, options));
        for (const x of old)
            expect(JSON.stringify(x.result)).toBe(x.json);
        if (n % 5 === 0)
            old.push({ result, json: JSON.stringify(result) });
    }
}
test('Каждый prefix: filled source→candidate→retest, mitigation/expiry, mirrors и displacement', () => {
    for (const input of [lifecycle, mirror(lifecycle), imbalanceInput(40, 'constant-contact').input])
        for (const options of [{}, { sourceMaxAgeBars: 3, candidateWaitBars: 1, maxAgeBars: 2 }, { fvgDisplacement: { period: 1, bodyRatio: .1, atrMultiple: .1 } }, { fvgDisplacement: { period: 3, bodyRatio: .1, atrMultiple: .1 } }])
            prefixes(input, options);
    const e = new IncrementalIfvgEngine(lifecycle), s = e.openDeltaSession(), c = new IfvgDeltaConsumer(s.synchronize());
    expect(c.snapshot()).toEqual(referenceIfvg(lifecycle));
    c.apply(s.read());
    expect(c.snapshot()).toEqual(e.snapshot());
});
test('Open/advance/updateSnapshot/delayed/packet и накопленные изменения одного объекта', () => {
    for (const packet of [false, true]) {
        const input = { ...lifecycle, asOf: 10000, bars: lifecycle.bars.map((b, i) => ({ ...b, availableAt: packet ? 9000 : i === 3 ? 5000 : b.availableAt })) };
        const e = new IncrementalIfvgEngine({ ...input, bars: [], asOf: 0 }), s = e.openDeltaSession(), c = new IfvgDeltaConsumer(s.synchronize());
        e.append(input.bars.slice(0, 3), 180);
        e.append(input.bars.slice(3), 4000);
        for (const asOf of [4000, 4999, 5000, 8999, 9000, 10000]) {
            e.advance(asOf);
            c.apply(s.read());
            expect(c.snapshot()).toEqual(referenceIfvg({ ...input, asOf }));
            expect(c.snapshot()).toEqual(e.snapshot());
        }
    }
    const input = { ...lifecycle, bars: lifecycle.bars.map((b, i) => i === 3 ? { ...b, closed: false } : b) }, e = new IncrementalIfvgEngine(input), s = e.openDeltaSession(), c = new IfvgDeltaConsumer(s.synchronize());
    e.updateOpen(3, { ...input.bars[3], high: 100 }, input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(referenceIfvg(input));
    e.updateOpen(3, lifecycle.bars[3], input.asOf);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(referenceIfvg(lifecycle));
    e.updateSnapshot(lifecycle);
    c.apply(s.read());
    expect(c.snapshot()).toEqual(e.snapshot());
    const x = new IncrementalIfvgEngine({ ...lifecycle, bars: [], asOf: 0 }), t = x.openDeltaSession(), d = new IfvgDeltaConsumer(t.synchronize());
    for (const asOf of [180, 300, lifecycle.asOf]) {
        x.updateSnapshot({ ...lifecycle, asOf });
        d.apply(t.read());
        expect(d.snapshot()).toEqual(referenceIfvg({ ...lifecycle, asOf }));
    }
});
test('Continuity/context hardening, atomic refusal и resync', () => {
    for (const mode of ['missing', 'duplicate', 'offset', 'context', 'version'] as const) {
        const e = new IncrementalIfvgEngine({ ...lifecycle, bars: [] }), s = e.openDeltaSession(), c = new IfvgDeltaConsumer(s.synchronize());
        e.append(lifecycle.bars.slice(0, 3), lifecycle.asOf);
        const a = s.read();
        e.append(lifecycle.bars.slice(3), lifecycle.asOf);
        const b = s.read();
        if (mode === 'duplicate') {
            c.apply(a);
            expect(() => c.apply(a)).toThrow();
        }
        else if (mode === 'missing')
            expect(() => c.apply(b)).toThrow();
        else if (mode === 'context')
            expect(() => c.apply({ ...a, context: { ...a.context, tickSize: .2 } })).toThrow();
        else if (mode === 'version')
            expect(() => c.apply({ ...a, apiVersion: 2 as never })).toThrow();
        else {
            c.apply(a);
            const before = c.snapshot(), meta = c.metadata, bad = structuredClone(b);
            bad.changes.push({ kind: 'append', collection: 'zones', id: 'missing', from: 0, event: {} as never });
            expect(() => c.apply(bad)).toThrow();
            expect(c.snapshot()).toEqual(before);
            expect(c.metadata).toEqual(meta);
        }
        expect(() => c.apply(a)).toThrow();
        c.synchronize(s.synchronize());
        expect(c.snapshot()).toEqual(e.snapshot());
        expect(() => c.apply(b)).toThrow();
    }
    const e = new IncrementalIfvgEngine(lifecycle), s = e.openDeltaSession(), c = new IfvgDeltaConsumer(s.synchronize()), sync = s.synchronize(), before = c.snapshot(), meta = c.metadata;
    expect(() => c.synchronize({ ...sync, context: { ...sync.context, parameters: { ...sync.context.parameters, breakTicks: 2 } } })).toThrow('Session context cannot change');
    expect(c.snapshot()).toEqual(before);
    expect(c.metadata).toEqual(meta);
    const p = sync.context.parameters;
    c.synchronize({ ...sync, context: { ...sync.context, parameters: { maxAgeBars: p.maxAgeBars, candidateWaitBars: p.candidateWaitBars, sourceMaxAgeBars: p.sourceMaxAgeBars, retestDepthTicks: p.retestDepthTicks, breakComparison: p.breakComparison, breakTicks: p.breakTicks, fvgDisplacement: p.fvgDisplacement, minFvgTicks: p.minFvgTicks } } });
    c.apply(s.read());
});
test('Overflow/reset/revisions/new session, mutation isolation и bounded histories', () => {
    const e = new IncrementalIfvgEngine({ ...lifecycle, bars: [] }), s = e.openDeltaSession(1), c = new IfvgDeltaConsumer(s.synchronize());
    e.append(lifecycle.bars, lifecycle.asOf);
    expect(() => s.read()).toThrow();
    c.synchronize(s.synchronize());
    expect(c.snapshot()).toEqual(e.snapshot());
    expect(() => e.updateSnapshot({ ...lifecycle, version: 'v2' })).toThrow();
    e.reset({ ...lifecycle, version: 'v2' }, {});
    expect(() => s.read()).toThrow();
    const t = e.openDeltaSession(), sync = t.synchronize();
    c.synchronize(sync);
    sync.result.candidates[0].history[0].state = 'expired';
    expect(c.snapshot()).toEqual(e.snapshot());
    const newer = e.openDeltaSession();
    expect(() => t.read()).toThrow();
    newer.close();
    expect(() => newer.synchronize()).toThrow();
    const x = new IncrementalIfvgEngine({ ...lifecycle, bars: [] }), j = x.openDeltaSession(), d = new IfvgDeltaConsumer(j.synchronize());
    x.append(lifecycle.bars.slice(0, 5), lifecycle.asOf);
    const delta = j.read(), saved = structuredClone(delta);
    d.apply(delta);
    delta.changes.length = 0;
    const detached = d.snapshot();
    detached.candidates[0].history.length = 0;
    expect(d.snapshot()).toEqual(x.snapshot());
    x.append(lifecycle.bars.slice(5), lifecycle.asOf);
    d.apply(j.read());
    expect(d.snapshot()).toEqual(x.snapshot());
    expect(saved.changes.filter(c => c.kind === 'create').every(c => c.kind === 'create' && (c.collection === 'sourceFvgs' ? c.value.transitions : c.value.history).length === 1)).toBe(true);
});
