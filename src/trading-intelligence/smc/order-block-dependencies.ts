import { nonnegative, validateInput } from './contracts';
import type { SmcInput } from './contracts';
import { displacement } from './displacement';
import { fairValueGaps } from './fvg';
import { liquidity } from './liquidity';
import { normalizeOrderBlockOptions } from './order-block-options';
import type { ObSweepLink, OrderBlockOptions, OrderBlockParameters, PreparedOrderBlocks } from './order-block-types';
import { structure } from './structure';
const byIndexId = <T extends {
    index: number;
    id: string;
}>(a: T, b: T): number => a.index - b.index || a.id.localeCompare(b.id, 'en');
/** Каждый зависимый вычислитель запускается один раз, затем replay использует его историю. */
export function prepareOrderBlocks(input: SmcInput, options: OrderBlockOptions = {}): PreparedOrderBlocks {
    validateInput(input);
    const parameters = normalizeOrderBlockOptions(options);
    validateOrderBlockContext(input, parameters);
    const structures = parameters.structures.flatMap(stream => structure(input, stream.pivot, stream.structure).events
        .filter(event => event.kind === 'BOS' || event.kind === 'CHoCH')).sort(byIndexId);
    const impulses = displacement(input, parameters.displacement).sort(byIndexId);
    // FVG создаётся существующим вычислителем без повторного вызова displacement;
    // точная связь средней свечи с выбранным импульсом проверяется при replay.
    const fvgs = parameters.fvg ? fairValueGaps(input, parameters.fvg.minTicks)
        .sort((a, b) => a.transitions[0].index - b.transitions[0].index || a.id.localeCompare(b.id, 'en')) : [];
    const sweeps: ObSweepLink[] = [];
    if (parameters.sweep) {
        const result = liquidity(input, parameters.sweep.parameters);
        const zones = new Map(result.zones.map(zone => [zone.id, zone]));
        const { scales, sources } = parameters.sweep;
        for (const event of result.events) {
            if (event.kind !== 'sweep')
                continue;
            const zone = zones.get(event.zoneId)!;
            if (!scales.includes(zone.scale) || !sources.includes(zone.source))
                continue;
            sweeps.push({ event, zoneId: event.zoneId, levelId: event.levelId, scale: zone.scale, source: zone.source });
        }
        sweeps.sort((a, b) => byIndexId(a.event, b.event));
    }
    return { input, parameters, structures, impulses, fvgs, sweeps };
}
/** Внутренняя общая проверка численных порогов контекста. */
export function validateOrderBlockContext(input: SmcInput, parameters: OrderBlockParameters): void {
    for (const ticks of [parameters.minSizeTicks, parameters.invalidation.ticks,
        ...parameters.structures.flatMap(stream => [stream.structure.equalToleranceTicks, stream.structure.breakTicks]),
        ...(parameters.fvg ? [parameters.fvg.minTicks] : [])]) {
        nonnegative(ticks * input.tickSize);
    }
    if (parameters.sweep) {
        const p = parameters.sweep.parameters;
        for (const ticks of [p.penetrationTicks, p.sweepReturnTicks, p.runTicks, p.invalidationTicks,
            ...(p.tolerance.mode === 'ticks' ? [p.tolerance.value] : [])])
            nonnegative(ticks * input.tickSize);
    }
}
