import type { SmcInput, SmcBar, StructureEvent } from './contracts';
import type { OrderBlockParameters, ObSweepLink } from './order-block-types';
import type { OrderBlockStep } from './order-block-core';
import { PivotConfirmationCore } from './pivot-core';
import { createStructureCore } from './structure-core';
import { DisplacementCore, IncrementalAtrCore } from './incremental-displacement-core';
import { FvgCore } from './fvg-core';
import { createLiquidityCore } from './liquidity-core';
/** Внутренний адаптер зависимостей; читает только добавленную часть массивов. */
export function createOrderBlockStreams(input: SmcInput, p: OrderBlockParameters) {
    const structures = p.structures.map(s => ({ pivots: new PivotConfirmationCore(input, s.pivot), core: createStructureCore(input, s.pivot, s.structure) }));
    const displacement = new DisplacementCore(input, p.displacement);
    const fvg = p.fvg ? new FvgCore(input, p.fvg.minTicks) : undefined;
    const sweep = p.sweep;
    const liq = sweep ? createLiquidityCore(input, sweep.parameters) : undefined;
    const lp = sweep?.parameters.pivots.map(o => new PivotConfirmationCore(input, o)) ?? [];
    const atr = sweep?.parameters.tolerance.mode === 'atr' ? new IncrementalAtrCore(sweep.parameters.tolerance.atrPeriod) : undefined;
    const zoneMeta = new Map<string, {
        scale: 'internal' | 'swing';
        source: 'single' | 'group';
    }>();
    return { push(bar: SmcBar, arrival: number): OrderBlockStep {
            const events: StructureEvent[] = [];
            for (const s of structures) {
                const from = s.core.result.events.length;
                s.core.push(bar, arrival, s.pivots.push(bar, arrival));
                events.push(...s.core.result.events.slice(from).filter(e => e.kind === 'BOS' || e.kind === 'CHoCH'));
            }
            events.sort((a, b) => a.index - b.index || a.id.localeCompare(b.id, 'en'));
            const before = displacement.result.impulses.length;
            displacement.push(bar, arrival);
            const fvgs: OrderBlockStep['fvgs'][number][] = [];
            fvg?.push(bar, arrival, true, c => { if (c.state === 'active')
                fvgs.push(c.source); });
            const sweeps: ObSweepLink[] = [];
            if (liq && sweep) {
                const from = liq.result.events.length, zoneFrom = liq.result.zones.length;
                const confirmed = lp.flatMap(s => s.push(bar, arrival)).sort((a, b) => a.confirmationIndex! - b.confirmationIndex! || a.id.localeCompare(b.id, 'en'));
                const baseline = atr?.value;
                atr?.push(bar);
                liq.push(bar, arrival, confirmed, baseline);
                for (let j = zoneFrom; j < liq.result.zones.length; j++) {
                    const z = liq.result.zones[j];
                    zoneMeta.set(z.id, { scale: z.scale, source: z.source });
                }
                for (let j = from; j < liq.result.events.length; j++) {
                    const event = liq.result.events[j];
                    if (event.kind !== 'sweep')
                        continue;
                    const z = zoneMeta.get(event.zoneId)!;
                    if (sweep.scales.includes(z.scale) && sweep.sources.includes(z.source))
                        sweeps.push({ event, zoneId: event.zoneId, levelId: event.levelId, scale: z.scale, source: z.source });
                }
                sweeps.sort((a, b) => a.event.index - b.event.index || a.event.id.localeCompare(b.event.id, 'en'));
            }
            return { structures: events, impulses: displacement.result.impulses.slice(before), fvgs, sweeps };
        } };
}
