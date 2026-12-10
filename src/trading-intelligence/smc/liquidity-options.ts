import { nonnegative, positiveInteger } from './contracts';
import type { LiquidityOptions, LiquidityParameters } from './liquidity-types';
export function liquidityParameters(options: LiquidityOptions = {}): LiquidityParameters {
    const streams = (options.pivots ?? [{ left: 2, right: 2, scale: 'swing', equalPolicy: 'reject' }]).map(p => ({ left: p.left, right: p.right, scale: p.scale, equalPolicy: p.equalPolicy }));
    if (!streams.length)
        throw new RangeError('At least one pivot stream required');
    for (const p of streams) {
        positiveInteger(p.left);
        positiveInteger(p.right);
        if (!['internal', 'swing'].includes(p.scale) || p.equalPolicy !== 'reject')
            throw new RangeError('Invalid pivot stream');
    }
    streams.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
    if (new Set(streams.map(p => JSON.stringify(p))).size !== streams.length)
        throw new RangeError('Duplicate pivot streams');
    const tolerance = { mode: options.tolerance?.mode ?? 'ticks', value: options.tolerance?.value ?? 1, atrPeriod: options.tolerance?.atrPeriod ?? 14 };
    if (!['ticks', 'percent', 'atr'].includes(tolerance.mode))
        throw new RangeError('Invalid tolerance mode');
    nonnegative(tolerance.value);
    positiveInteger(tolerance.atrPeriod);
    const p: LiquidityParameters = { pivots: streams, tolerance, minMembers: options.minMembers ?? 2, minDistanceBars: options.minDistanceBars ?? 2,
        maxDistanceBars: options.maxDistanceBars, maxGroupAgeBars: options.maxGroupAgeBars, maxAgeBars: options.maxAgeBars,
        penetrationTicks: options.penetrationTicks ?? 1, sweepReturnTicks: options.sweepReturnTicks ?? 0, runTicks: options.runTicks ?? 1,
        runComparison: options.runComparison ?? 'at-least', invalidationTicks: options.invalidationTicks ?? 0, reactivateAfterSweepBars: options.reactivateAfterSweepBars };
    positiveInteger(p.minMembers);
    if (p.minMembers < 2)
        throw new RangeError('Group needs at least two members');
    positiveInteger(p.minDistanceBars);
    for (const value of [p.maxDistanceBars, p.maxGroupAgeBars, p.maxAgeBars, p.reactivateAfterSweepBars])
        if (value !== undefined)
            positiveInteger(value);
    if (p.maxDistanceBars !== undefined && p.maxDistanceBars < p.minDistanceBars)
        throw new RangeError('Inverted distance limits');
    for (const value of [p.penetrationTicks, p.sweepReturnTicks, p.runTicks, p.invalidationTicks])
        nonnegative(value);
    if (!['at-least', 'beyond'].includes(p.runComparison))
        throw new RangeError('Invalid run comparison');
    return p;
}
