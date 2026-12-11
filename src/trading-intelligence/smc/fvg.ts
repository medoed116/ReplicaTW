import { closedPrefix, nonnegative, validateInput } from './contracts';
import type { DisplacementOptions, FvgZone, SmcInput } from './contracts';
import { displacement } from './displacement';
import { FvgCore } from './fvg-core';
import type { FvgStats } from './fvg-core';
export type { FvgStats } from './fvg-core';
export function fairValueGaps(input: SmcInput, minTicks = 1, impulseOptions?: DisplacementOptions, stats?: FvgStats): FvgZone[] {
    impulseOptions = impulseOptions ? { period: impulseOptions.period, bodyRatio: impulseOptions.bodyRatio, atrMultiple: impulseOptions.atrMultiple } : undefined;
    validateInput(input);
    nonnegative(minTicks);
    nonnegative(minTicks * input.tickSize);
    const impulses = new Set(impulseOptions ? displacement(input, impulseOptions).map(e => e.index) : []);
    const { length, arrivals } = closedPrefix(input), core = new FvgCore(input, minTicks, impulseOptions, stats);
    for (let index = 0; index < length; index++)
        core.push(input.bars[index], arrivals[index], !impulseOptions || impulses.has(index - 1));
    return core.zones;
}
