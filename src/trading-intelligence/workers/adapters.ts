import { IncrementalFvgEngine } from '../smc/incremental-fvg';
import { IncrementalIfvgEngine } from '../smc/incremental-ifvg';
import { IncrementalBprEngine } from '../smc/incremental-bpr';
import { FvgDeltaConsumer } from '../smc/fvg-delta';
import { IfvgDeltaConsumer } from '../smc/ifvg-delta';
import { BprDeltaConsumer } from '../smc/bpr-delta';
import { ifvgParameters } from '../smc/ifvg';
import { bprParameters } from '../smc/bpr';
import { displacementParameters } from '../smc/incremental-displacement-core';
import { nonnegative } from '../smc/contracts';
import type { SmcInput } from '../smc/contracts';
export type Adapter = 'fvg' | 'ifvg' | 'bpr';
export const adapterLimits = { fvg: { history: 6000, packet: 512, payloadItems: 20000, characters: 8000000 }, ifvg: { history: 6000, packet: 256, payloadItems: 50000, characters: 8000000 }, bpr: { history: 1000, packet: 128, payloadItems: 20000, characters: 4000000 } } as const;
/** Граница динамического выбора адаптера; публичные команды/результаты типизированы в protocol. */
export const adapters = {
    fvg: { create: (i: SmcInput, c: any) => new IncrementalFvgEngine(i, c.minTicks, c.displacement), consumer: (s: any) => new FvgDeltaConsumer(s) },
    ifvg: { create: (i: SmcInput, c: any) => new IncrementalIfvgEngine(i, { ...ifvgParameters({ ...c.options, fvgDisplacement: c.options?.fvgDisplacement ?? undefined }), fvgDisplacement: c.options?.fvgDisplacement ?? undefined }), consumer: (s: any) => new IfvgDeltaConsumer(s) },
    bpr: { create: (i: SmcInput, c: any) => new IncrementalBprEngine(i, { ...bprParameters({ ...c.options, fvgDisplacement: c.options?.fvgDisplacement ?? undefined }), fvgDisplacement: c.options?.fvgDisplacement ?? undefined }), consumer: (s: any) => new BprDeltaConsumer(s) }
};
export function contextFor(adapter: Adapter, input: SmcInput, c: any) {
    const base = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize };
    if (adapter === 'fvg') {
        nonnegative(c.minTicks ?? 1);
        nonnegative((c.minTicks ?? 1) * input.tickSize);
        return { ...base, minTicks: c.minTicks ?? 1, displacement: c.displacement ? displacementParameters(c.displacement) : null };
    }
    const options = { ...c.options, fvgDisplacement: c.options?.fvgDisplacement ?? undefined };
    const parameters = adapter === 'ifvg' ? ifvgParameters(options) : bprParameters(options);
    const thresholds = 'breakTicks' in parameters ? [parameters.minFvgTicks, parameters.breakTicks, parameters.retestDepthTicks] : [parameters.minFvgTicks, parameters.minWidthTicks];
    for (const value of thresholds)
        nonnegative(value * input.tickSize);
    if (parameters.fvgDisplacement)
        parameters.fvgDisplacement = displacementParameters(parameters.fvgDisplacement);
    return { ...base, parameters };
}
export function sameContext(adapter: Adapter, a: any, b: any) {
    if (!a || !b)
        return false;
    return JSON.stringify(contextFor(adapter, a, adapter === 'fvg' ? { minTicks: a.minTicks, displacement: a.displacement } : { options: a.parameters })) === JSON.stringify(contextFor(adapter, b, adapter === 'fvg' ? { minTicks: b.minTicks, displacement: b.displacement } : { options: b.parameters }));
}
/** Считаем вложенные histories/events и строки без JSON-сериализации, с ранним отказом. */
export function checkPayload(adapter: Adapter, value: unknown) {
    const limit = adapterLimits[adapter], seen = new Set<object>();
    let items = 0, characters = 0;
    const visit = (v: any) => {
        if (typeof v === 'string') {
            characters += v.length;
            if (characters > limit.characters)
                throw new Error('LIMIT: payload characters');
        }
        else if (v && typeof v === 'object' && !seen.has(v)) {
            if (++items > limit.payloadItems)
                throw new Error('LIMIT: nested payload items');
            seen.add(v);
            for (const k of Object.keys(v)) {
                characters += k.length;
                if (characters > limit.characters)
                    throw new Error('LIMIT: payload characters');
                visit(v[k]);
            }
        }
    };
    visit(value);
}
