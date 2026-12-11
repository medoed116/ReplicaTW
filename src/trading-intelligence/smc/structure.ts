import { closedPrefix } from './contracts';
import type { PivotOptions, SmcInput, StructureOptions } from './contracts';
import { pivots } from './pivots';
import { createStructureCore } from './structure-core';
export function structure(input: SmcInput, pivotOptions: PivotOptions, supplied: StructureOptions | number = {}) {
    pivotOptions = { left: pivotOptions.left, right: pivotOptions.right, scale: pivotOptions.scale, equalPolicy: pivotOptions.equalPolicy };
    const core = createStructureCore(input, pivotOptions, supplied);
    const confirmed = pivots(input, pivotOptions).filter(p => p.status === 'confirmed')
        .sort((a, b) => a.confirmationIndex! - b.confirmationIndex! || a.index - b.index);
    const { length, arrivals } = closedPrefix(input);
    let cursor = 0;
    for (let i = 0; i < length; i++) {
        const next = [];
        while (cursor < confirmed.length && confirmed[cursor].confirmationIndex! <= i)
            next.push(confirmed[cursor++]);
        core.push(input.bars[i], arrivals[i], next);
    }
    return core.result;
}
