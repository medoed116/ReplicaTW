import { identity, positiveInteger } from './contracts';
import type { Pivot, PivotOptions, SmcInput, SmcBar } from './contracts';
export function pivotParameters(o: PivotOptions): PivotOptions {
    positiveInteger(o.left);
    positiveInteger(o.right);
    if (o.equalPolicy !== 'reject' || !['internal', 'swing'].includes(o.scale))
        throw new RangeError('Invalid pivot options');
    return { left: o.left, right: o.right, scale: o.scale, equalPolicy: o.equalPolicy };
}
export function evaluatePivot(input: SmcInput, options: PivotOptions, bars: readonly SmcBar[], arrivals: readonly number[], length: number, index: number, visible: number, confirmed: boolean): Pivot[] {
    const center = bars[index], result: Pivot[] = [];
    for (const kind of ['high', 'low'] as const) {
        let extreme = true;
        for (let other = index - options.left; other <= Math.min(visible - 1, index + options.right); other++) {
            if (other === index)
                continue;
            if (kind === 'high' ? center.high <= bars[other].high : center.low >= bars[other].low) {
                extreme = false;
                break;
            }
        }
        if (!extreme)
            continue;
        const confirmationIndex = index + options.right, lastIndex = Math.min(visible - 1, confirmationIndex);
        result.push({ id: identity(input, options, `${kind}/${center.time}`), kind, price: center[kind], index, time: center.time,
            confirmationIndex: confirmed ? confirmationIndex : undefined,
            confirmedAt: confirmed ? bars[confirmationIndex].closeTime : undefined,
            availableAt: Math.max(arrivals[Math.min(lastIndex, length - 1)] ?? -Infinity, lastIndex >= length ? bars[lastIndex].availableAt : -Infinity),
            status: confirmed ? 'confirmed' : 'preliminary', options: { ...options } });
    }
    return result;
}
/** Внутренний поток только новых подтверждений; не публичный Delta API. */
export class PivotConfirmationCore {
    private bars: SmcBar[] = [];
    private arrivals: number[] = [];
    constructor(private input: SmcInput, private options: PivotOptions) { }
    push(bar: SmcBar, availableAt: number): Pivot[] {
        this.bars.push(bar);
        this.arrivals.push(availableAt);
        const length = this.bars.length, index = length - 1 - this.options.right;
        return index < this.options.left ? [] : evaluatePivot(this.input, this.options, this.bars, this.arrivals, length, index, length, true);
    }
}
