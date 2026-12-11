import { IncrementalDealingRangeEngine } from '../smc/incremental-dealing-range';
import { IncrementalOrderBlockEngine } from '../smc/incremental-order-block';
import { DealingRangeDeltaConsumer } from '../smc/dealing-range-delta';
import { OrderBlockDeltaConsumer } from '../smc/order-block-delta';
import { dealingRangeParameters } from '../smc/dealing-range';
import { normalizeOrderBlockOptions } from '../smc/order-block-options';
import { validateOrderBlockContext } from '../smc/order-block-dependencies';
import { IncrementalStructureEngine } from '../smc/incremental-structure';
import { IncrementalLiquidityEngine } from '../smc/incremental-liquidity';
import { StructureDeltaConsumer } from '../smc/structure-delta';
import { LiquidityDeltaConsumer } from '../smc/liquidity-delta';
import { structureParameters } from '../smc/structure-core';
import { liquidityParameters } from '../smc/liquidity-options';
import { IncrementalDisplacementEngine } from '../smc/incremental-displacement';
import { IncrementalPivotEngine } from '../smc/incremental-pivots';
import { DisplacementDeltaConsumer } from '../smc/displacement-delta';
import { PivotDeltaConsumer } from '../smc/pivot-delta';
import { defaultDisplacement } from '../smc/displacement';
import { pivotParameters } from '../smc/pivot-core';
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
export type Adapter = 'fvg' | 'ifvg' | 'bpr' | 'displacement' | 'pivots' | 'structure' | 'liquidity' | 'dealing-range' | 'order-block';
export const adapterLimits = { 'dealing-range': { history: 1000, packet: 128, payloadItems: 20000, characters: 4000000 }, 'order-block': { history: 1000, packet: 128, payloadItems: 40000, characters: 4000000 }, structure: { history: 6000, packet: 256, payloadItems: 20000, characters: 4000000 }, liquidity: { history: 1000, packet: 128, payloadItems: 20000, characters: 4000000 }, displacement: { history: 6000, packet: 512, payloadItems: 20000, characters: 8000000 }, pivots: { history: 6000, packet: 512, payloadItems: 20000, characters: 8000000 }, fvg: { history: 6000, packet: 512, payloadItems: 20000, characters: 8000000 }, ifvg: { history: 6000, packet: 256, payloadItems: 50000, characters: 8000000 }, bpr: { history: 1000, packet: 128, payloadItems: 20000, characters: 4000000 } } as const;
/** Граница динамического выбора адаптера; публичные команды/результаты типизированы в protocol. */
export const adapters = {
    'dealing-range': { create: (i: SmcInput, c: any) => new IncrementalDealingRangeEngine(i, c.options), consumer: (s: any) => new DealingRangeDeltaConsumer(s) },
    'order-block': { create: (i: SmcInput, c: any) => new IncrementalOrderBlockEngine(i, c.options), consumer: (s: any) => new OrderBlockDeltaConsumer(s) },
    structure: { create: (i: SmcInput, c: any) => new IncrementalStructureEngine(i, pivotParameters(c.options.pivot), structureParameters(i, c.options.structure)), consumer: (s: any) => new StructureDeltaConsumer(s) },
    liquidity: { create: (i: SmcInput, c: any) => new IncrementalLiquidityEngine(i, liquidityParameters(c.options)), consumer: (s: any) => new LiquidityDeltaConsumer(s) },
    displacement: { create: (i: SmcInput, c: any) => new IncrementalDisplacementEngine(i, displacementParameters(c.options === undefined ? defaultDisplacement : c.options)), consumer: (s: any) => new DisplacementDeltaConsumer(s) },
    pivots: { create: (i: SmcInput, c: any) => new IncrementalPivotEngine(i, pivotParameters(c.options)), consumer: (s: any) => new PivotDeltaConsumer(s) },
    fvg: { create: (i: SmcInput, c: any) => new IncrementalFvgEngine(i, c.minTicks, c.displacement), consumer: (s: any) => new FvgDeltaConsumer(s) },
    ifvg: { create: (i: SmcInput, c: any) => new IncrementalIfvgEngine(i, { ...ifvgParameters({ ...c.options, fvgDisplacement: c.options?.fvgDisplacement ?? undefined }), fvgDisplacement: c.options?.fvgDisplacement ?? undefined }), consumer: (s: any) => new IfvgDeltaConsumer(s) },
    bpr: { create: (i: SmcInput, c: any) => new IncrementalBprEngine(i, { ...bprParameters({ ...c.options, fvgDisplacement: c.options?.fvgDisplacement ?? undefined }), fvgDisplacement: c.options?.fvgDisplacement ?? undefined }), consumer: (s: any) => new BprDeltaConsumer(s) }
};
export function contextFor(adapter: Adapter, input: SmcInput, c: any) {
    const base = { symbol: input.symbol, timeframe: input.timeframe, version: input.version, tickSize: input.tickSize };
    if (adapter === 'dealing-range')
        return { ...base, parameters: dealingRangeParameters(c.options) };
    if (adapter === 'order-block') {
        const parameters = normalizeOrderBlockOptions(c.options);
        validateOrderBlockContext(input, parameters);
        return { ...base, parameters };
    }
    if (adapter === 'structure')
        return { ...base, pivotOptions: pivotParameters(c.options.pivot), structureOptions: structureParameters(input, c.options.structure) };
    if (adapter === 'liquidity') {
        const parameters = liquidityParameters(c.options);
        for (const value of [parameters.penetrationTicks, parameters.sweepReturnTicks, parameters.runTicks, parameters.invalidationTicks])
            nonnegative(value * input.tickSize);
        if (parameters.tolerance.mode === 'ticks')
            nonnegative(parameters.tolerance.value * input.tickSize);
        return { ...base, parameters };
    }
    if (adapter === 'displacement')
        return { ...base, parameters: displacementParameters(c.options === undefined ? defaultDisplacement : c.options) };
    if (adapter === 'pivots')
        return { ...base, parameters: pivotParameters(c.options) };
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
function obOptions(p: any) { return { ...p, fvg: p.fvg === null ? undefined : { ...p.fvg, required: true }, sweep: p.sweep === null ? undefined : { ...p.sweep, required: true, options: p.sweep.parameters } }; }
export function sameContext(adapter: Adapter, a: any, b: any) {
    if (!a || !b)
        return false;
    return JSON.stringify(contextFor(adapter, a, adapter === 'order-block' ? { options: obOptions(a.parameters) } : adapter === 'structure' ? { options: { pivot: a.pivotOptions, structure: a.structureOptions } } : adapter === 'fvg' ? { minTicks: a.minTicks, displacement: a.displacement } : { options: a.parameters })) === JSON.stringify(contextFor(adapter, b, adapter === 'order-block' ? { options: obOptions(b.parameters) } : adapter === 'structure' ? { options: { pivot: b.pivotOptions, structure: b.structureOptions } } : adapter === 'fvg' ? { minTicks: b.minTicks, displacement: b.displacement } : { options: b.parameters }));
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
