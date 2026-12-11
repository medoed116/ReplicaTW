import * as smc from '../../src/trading-intelligence/smc';
import { atr } from '../../src/trading-intelligence/math';
import { closedPrefix } from '../../src/trading-intelligence/smc/contracts';
import { referenceIfvg } from './ifvg-reference';
import { referenceBpr } from './bpr-reference';
import { referenceFvg } from './fvg-reference';
import { referenceLiquidity } from './liquidity-reference';
import { referenceStructure } from './structure-reference';
import { referenceDealingRanges } from './dealing-range-reference';
import { referenceOrderBlocks } from './order-block-reference';
export function reference(adapter: string, input: any, o: any, command: any): any {
    switch (adapter) {
        case 'fvg': return referenceFvg(input, command.minTicks ?? 1, command.displacement);
        case 'ifvg': return referenceIfvg(input, o);
        case 'bpr': return referenceBpr(input, o);
        case 'liquidity': return referenceLiquidity(input, o);
        case 'structure': return referenceStructure(input, o.pivot, o.structure);
        case 'dealing-range': return referenceDealingRanges(input, o);
        case 'order-block': return referenceOrderBlocks(smc.prepareOrderBlocks(input, o));
        case 'pivots': return smc.pivots(input, o);
        case 'displacement': return { atr: atr(input.bars.slice(0, closedPrefix(input).length), o.period), impulses: smc.displacement(input, o) };
    }
}
