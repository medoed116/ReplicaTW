import { test, expect } from 'bun:test';
import { assertGraphEqual, graphInventory, jsonByteCount } from '../scripts/helpers/memory-audit';
import { allAdapters, workload } from '../scripts/helpers/memory-workloads';
import { adapters } from '../src/trading-intelligence/workers/adapters';
import { packCompactHistory, restoreCompactHistory } from '../src/trading-intelligence/smc/compact-history';

test('Audit byte counter: UTF-8, escaping, aliases, undefined, sparse arrays and special numbers', () => {
    const shared = { id: 'один/\n"', value: undefined };
    const x = { shared, again: shared, omitted: undefined, values: [undefined, , -0, NaN, Infinity, -Infinity, '🙂'] };
    expect(jsonByteCount(x)).toEqual({ bytes: Buffer.byteLength(JSON.stringify(x)), exact: true });
    expect(jsonByteCount(x, 8).exact).toBe(false);
    const cycle: any = {}; cycle.self = cycle;
    expect(() => jsonByteCount(cycle)).toThrow('Cyclic JSON');
    expect(() => jsonByteCount(undefined)).toThrow();
    const restored = restoreCompactHistory(structuredClone(packCompactHistory(x)));
    assertGraphEqual(x, restored);
    expect(() => assertGraphEqual(x, { ...x, again: { ...shared } })).toThrow('alias');
    expect(() => assertGraphEqual({ a: {}, b: {} }, { a: shared, b: shared })).toThrow();
    expect(() => assertGraphEqual({ value: undefined }, {})).toThrow();
    expect(() => assertGraphEqual(-0, 0)).toThrow();
    expect(graphInventory(x).aliasEdges).toBe(1);
});
for (const adapter of allAdapters) test(`Memory audit ${adapter}: compact graph, reset/resync registry/session lifetimes`, () => {
    const { input, command } = workload(adapter, 65, 'ordinary');
    const engine: any = adapters[adapter].create({ ...input, bars: input.bars.slice(0, 50) }, command);
    let session: any = engine.openDeltaSession();
    const sync = session.synchronize();
    const restored = restoreCompactHistory(structuredClone(packCompactHistory(sync)));
    assertGraphEqual(sync, restored);
    const consumer: any = adapters[adapter].consumer(restored as any);
    assertGraphEqual(engine.snapshot(), consumer.snapshot());
    engine.append(input.bars.slice(50), input.asOf);
    consumer.apply(structuredClone(session.read()));
    assertGraphEqual(engine.snapshot(), consumer.snapshot());
    const priorSnapshot = consumer.snapshot(), saved = structuredClone(priorSnapshot);
    let registrySize: number | undefined;
    for (let i = 0; i < 5; i++) {
        const before = consumer.continuity.retired.size;
        consumer.synchronize(session.synchronize());
        expect(consumer.continuity.retired.size).toBe(before);
        const old = session;
        engine.reset(input);
        session = engine.openDeltaSession(); consumer.synchronize(session.synchronize());
        expect(() => old.read()).toThrow();
        expect(consumer.continuity.retired.size).toBe(before + 1);
        if (adapter === 'order-block') {
            const size = consumer.s.registry.size;
            if (registrySize !== undefined) expect(size).toBe(registrySize);
            registrySize = size;
        }
        assertGraphEqual(engine.snapshot(), consumer.snapshot());
    }
    assertGraphEqual(priorSnapshot, saved);
    session.close(); expect(() => session.read()).toThrow();
});

test('Audit heavy generators create the advertised formation/contact objects', () => {
    for (const [adapter, scenario, collection] of [
        ['ifvg', 'sticky', 'zones'], ['bpr', 'formation', 'zones'],
        ['liquidity', 'sticky', 'events'], ['liquidity', 'formation', 'zones'],
        ['order-block', 'sticky', 'zones'], ['order-block', 'formation', 'candidates'],
    ] as const) {
        const { input, command } = workload(adapter, 500, scenario);
        const result: any = adapters[adapter].create(input, command).snapshot();
        expect(result[collection].length).toBeGreaterThan(0);
        if (scenario === 'sticky' && adapter === 'order-block') expect(result.events.length).toBeGreaterThan(result.zones.length);
    }
    // Постоянный IFVG-контакт сам по себе не формирует BPR: честный negative control.
    const { input, command } = workload('bpr', 500, 'sticky');
    expect(adapters.bpr.create(input, command).snapshot().zones).toHaveLength(0);
});
