import { nonnegative, positiveInteger } from './contracts';
import { defaultDisplacement } from './displacement';
import { liquidityParameters } from './liquidity-options';
import type { DisplacementOptions, PivotOptions, StructureOptions } from './contracts';
import type { OrderBlockOptions, OrderBlockParameters } from './order-block-types';
function objectOption(value: unknown): void {
    if (value !== undefined && (value === null || typeof value !== 'object' || Array.isArray(value))) {
        throw new RangeError('Expected options object');
    }
}
function provided<T>(value: T | undefined, fallback: T): T {
    return value === undefined ? fallback : value;
}
function booleanOption(value: boolean | undefined, fallback: boolean): boolean {
    if (value !== undefined && typeof value !== 'boolean')
        throw new RangeError('Expected boolean');
    return provided(value, fallback);
}
function nonnegativeInteger(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0)
        throw new RangeError('Expected nonnegative integer');
}
function selection<T extends string>(values: readonly T[] | undefined, defaults: readonly T[], allowed: readonly T[]): T[] {
    if (values !== undefined && !Array.isArray(values))
        throw new RangeError('Expected selector array');
    const result = [...new Set(values === undefined ? defaults : values)];
    if (!result.length || result.some(value => !allowed.includes(value)))
        throw new RangeError('Invalid selector');
    return result.sort((a, b) => a.localeCompare(b, 'en'));
}
/** Канонизация не использует порядок полей, переданный вызывающей стороной. */
export function normalizeOrderBlockOptions(supplied: OrderBlockOptions = {}): OrderBlockParameters {
    objectOption(supplied);
    for (const value of [supplied.displacement, supplied.invalidation, supplied.fvg, supplied.sweep, supplied.breaker])
        objectOption(value);
    if (supplied.structures !== undefined && !Array.isArray(supplied.structures))
        throw new RangeError('Expected structure streams');
    const defaultPivot: PivotOptions = { left: 2, right: 2, scale: 'swing', equalPolicy: 'reject' };
    const structures = (supplied.structures ?? [{ pivot: defaultPivot }]).map(stream => {
        objectOption(stream);
        objectOption(stream.pivot);
        objectOption(stream.structure);
        if (!stream.pivot)
            throw new RangeError('Expected pivot options');
        const pivot: PivotOptions = { left: stream.pivot.left, right: stream.pivot.right, scale: stream.pivot.scale, equalPolicy: stream.pivot.equalPolicy };
        positiveInteger(pivot.left);
        positiveInteger(pivot.right);
        if (!['internal', 'swing'].includes(pivot.scale) || pivot.equalPolicy !== 'reject')
            throw new RangeError('Invalid pivot stream');
        const structure: Required<StructureOptions> = {
            equalToleranceTicks: provided(stream.structure?.equalToleranceTicks, 1),
            breakTicks: provided(stream.structure?.breakTicks, 1),
            breakComparison: provided(stream.structure?.breakComparison, 'at-least'),
            changeLevel: provided(stream.structure?.changeLevel, 'last'),
        };
        nonnegative(structure.equalToleranceTicks);
        nonnegative(structure.breakTicks);
        if (!['at-least', 'beyond'].includes(structure.breakComparison) || !['last', 'protected'].includes(structure.changeLevel)) {
            throw new RangeError('Invalid structure options');
        }
        return { pivot, structure };
    }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en'));
    if (!structures.length || new Set(structures.map(stream => JSON.stringify(stream))).size !== structures.length) {
        throw new RangeError('Empty or duplicate structure streams');
    }
    const displacement: DisplacementOptions = {
        period: provided(supplied.displacement?.period, defaultDisplacement.period),
        bodyRatio: provided(supplied.displacement?.bodyRatio, defaultDisplacement.bodyRatio),
        atrMultiple: provided(supplied.displacement?.atrMultiple, defaultDisplacement.atrMultiple),
    };
    positiveInteger(displacement.period);
    nonnegative(displacement.bodyRatio);
    if (displacement.bodyRatio > 1 || !Number.isFinite(displacement.atrMultiple) || displacement.atrMultiple <= 0) {
        throw new RangeError('Invalid displacement options');
    }
    const allowChoch = booleanOption(supplied.allowChoch, false);
    const searchBars = provided(supplied.searchBars, 8);
    const maxDisplacementToStructureBars = provided(supplied.maxDisplacementToStructureBars, 3);
    const maxSourceAgeBars = provided(supplied.maxSourceAgeBars, 12);
    const confirmationWaitBars = provided(supplied.confirmationWaitBars, 3);
    const geometry = provided(supplied.geometry, 'full-range');
    const minSizeTicks = provided(supplied.minSizeTicks, 1);
    positiveInteger(searchBars);
    nonnegativeInteger(maxDisplacementToStructureBars);
    positiveInteger(maxSourceAgeBars);
    nonnegativeInteger(confirmationWaitBars);
    if (!['full-range', 'body'].includes(geometry))
        throw new RangeError('Invalid geometry');
    nonnegative(minSizeTicks);
    const invalidation: OrderBlockParameters['invalidation'] = {
        mode: provided(supplied.invalidation?.mode, 'close'),
        ticks: provided(supplied.invalidation?.ticks, 0),
        comparison: provided(supplied.invalidation?.comparison, 'at-least'),
    };
    nonnegative(invalidation.ticks);
    if (!['close', 'wick'].includes(invalidation.mode) || !['at-least', 'beyond'].includes(invalidation.comparison)) {
        throw new RangeError('Invalid invalidation options');
    }
    const maxAgeBars = supplied.maxAgeBars;
    if (maxAgeBars !== undefined)
        positiveInteger(maxAgeBars);
    // Поля выключенного фильтра проверяются, но не входят в его идентичность.
    const fvgRequired = booleanOption(supplied.fvg?.required, false);
    const minTicks = provided(supplied.fvg?.minTicks, 1);
    const requireActive = booleanOption(supplied.fvg?.requireActive, true);
    nonnegative(minTicks);
    const fvg = fvgRequired ? { minTicks, requireActive } : null;
    const sweepRequired = booleanOption(supplied.sweep?.required, false);
    objectOption(supplied.sweep?.options);
    const sweepAge = provided(supplied.sweep?.maxAgeBars, 8);
    nonnegativeInteger(sweepAge);
    const scales = selection(supplied.sweep?.scales, ['internal', 'swing'], ['internal', 'swing']);
    const sources = selection(supplied.sweep?.sources, ['single', 'group'], ['single', 'group']);
    const sweepParameters = supplied.sweep?.options !== undefined || sweepRequired ? liquidityParameters(supplied.sweep?.options) : undefined;
    const sweep = sweepRequired ? { parameters: sweepParameters!, maxAgeBars: sweepAge, scales, sources } : null;
    const enabled = booleanOption(supplied.breaker?.enabled, true);
    const requireStructure = booleanOption(supplied.breaker?.requireStructure, false);
    const waitBars = provided(supplied.breaker?.waitBars, 10);
    positiveInteger(waitBars);
    const breaker = enabled ? { enabled, requireStructure, waitBars } : { enabled: false, requireStructure: false, waitBars: 10 };
    return { structures, displacement, allowChoch, searchBars, maxDisplacementToStructureBars, maxSourceAgeBars,
        confirmationWaitBars, geometry, minSizeTicks, invalidation, maxAgeBars, fvg, sweep, breaker };
}
