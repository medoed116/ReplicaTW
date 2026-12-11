import { atr } from '../math';
import { closedPrefix, validateInput } from './contracts';
import type { SmcInput } from './contracts';
import { pivots } from './pivots';
import { liquidityParameters } from './liquidity-options';
import { createLiquidityCore } from './liquidity-core';
import type { LiquidityOptions, LiquidityResult, LiquidityStats } from './liquidity-types';
export function liquidity(input: SmcInput, supplied: LiquidityOptions = {}, stats?: LiquidityStats): LiquidityResult {
    validateInput(input);
    const parameters = liquidityParameters(supplied), { length, arrivals } = closedPrefix(input);
    const core = createLiquidityCore(input, parameters, stats);
    const confirmed = parameters.pivots.flatMap(options => pivots(input, options).filter(p => p.status === 'confirmed'))
        .sort((a, b) => a.confirmationIndex! - b.confirmationIndex! || a.id.localeCompare(b.id, 'en'));
    const ranges = parameters.tolerance.mode === 'atr' ? new Map(atr(input.bars.slice(0, length), parameters.tolerance.atrPeriod).map(p => [p.time, p.value])) : undefined;
    let cursor = 0;
    for (let index = 0; index < length; index++) {
        const next = [];
        while (cursor < confirmed.length && confirmed[cursor].confirmationIndex! <= index)
            next.push(confirmed[cursor++]);
        core.push(input.bars[index], arrivals[index], next, index > 0 ? ranges?.get(input.bars[index - 1].time) : undefined);
    }
    return core.result;
}
