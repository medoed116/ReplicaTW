import { closedPrefix } from './contracts';
import type { SmcInput, FvgZone } from './contracts';
import { prepareOrderBlocks } from './order-block-dependencies';
import { createOrderBlockCore } from './order-block-core';
import type { OrderBlockOptions, OrderBlockResult, OrderBlockStats, PreparedOrderBlocks } from './order-block-types';
export { prepareOrderBlocks } from './order-block-dependencies';
export function orderBlocks(input: SmcInput, options: OrderBlockOptions = {}, stats?: OrderBlockStats): OrderBlockResult {
    return replayOrderBlocks(prepareOrderBlocks(input, options), stats);
}
export function replayOrderBlocks(prepared: PreparedOrderBlocks, stats?: OrderBlockStats): OrderBlockResult {
    const { input, parameters } = prepared, { length, arrivals } = closedPrefix(input), core = createOrderBlockCore(input, parameters, stats);
    let sc = 0, ic = 0, fc = 0, wc = 0;
    for (let i = 0; i < length; i++) {
        const step: {
            structures: typeof prepared.structures;
            impulses: typeof prepared.impulses;
            fvgs: FvgZone[];
            sweeps: typeof prepared.sweeps;
        } = { structures: [], impulses: [], fvgs: [], sweeps: [] };
        while (sc < prepared.structures.length && prepared.structures[sc].index <= i)
            step.structures.push(prepared.structures[sc++]);
        while (ic < prepared.impulses.length && prepared.impulses[ic].index <= i)
            step.impulses.push(prepared.impulses[ic++]);
        while (fc < prepared.fvgs.length && prepared.fvgs[fc].transitions[0].index <= i)
            step.fvgs.push(prepared.fvgs[fc++]);
        while (wc < prepared.sweeps.length && prepared.sweeps[wc].event.index <= i)
            step.sweeps.push(prepared.sweeps[wc++]);
        core.push(input.bars[i], arrivals[i], step);
    }
    return core.result;
}
