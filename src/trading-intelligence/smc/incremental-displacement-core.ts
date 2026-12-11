import { epsilon, identity, positiveInteger } from './contracts';
import type { SmcInput, SmcBar, DisplacementOptions, Impulse } from './contracts';
import type { TimedValue } from '../math';
/** Порядок TR/seed/Wilder арифметики совпадает с math/index.ts. */
export class IncrementalAtrCore {
    private count = 0;
    private sum = 0;
    private previousClose?: number;
    private previousTime?: number;
    value: number | undefined;
    constructor(readonly period: number) { positiveInteger(period); }
    push(bar: SmcBar): TimedValue<number> | undefined {
        if (![bar.high, bar.low, bar.close, bar.time].every(Number.isFinite) || bar.high < bar.low || (this.previousTime !== undefined && bar.time <= this.previousTime))
            throw new RangeError('Invalid ATR candle');
        const previousClose = this.count === 0 ? bar.close : this.previousClose!;
        const tr = Math.max(bar.high - bar.low, Math.abs(bar.high - previousClose), Math.abs(bar.low - previousClose));
        if (!Number.isFinite(tr))
            throw new RangeError('Non-finite TR');
        if (this.count < this.period) {
            this.sum += tr;
            if (this.count === this.period - 1)
                this.value = this.sum / this.period;
        }
        else
            this.value! += (tr - this.value!) / this.period;
        this.count++;
        this.previousClose = bar.close;
        this.previousTime = bar.time;
        return this.value === undefined ? undefined : { time: bar.time, value: this.value };
    }
}
export interface DisplacementSnapshot {
    atr: TimedValue<number>[];
    impulses: Impulse[];
}
export function displacementParameters(options: DisplacementOptions): DisplacementOptions {
    const p = { period: options.period, bodyRatio: options.bodyRatio, atrMultiple: options.atrMultiple };
    positiveInteger(p.period);
    if (!Number.isFinite(p.bodyRatio) || p.bodyRatio < 0 || p.bodyRatio > 1 || !Number.isFinite(p.atrMultiple) || p.atrMultiple <= 0)
        throw new RangeError('Invalid impulse options');
    return p;
}
export class DisplacementCore {
    readonly result: DisplacementSnapshot = { atr: [], impulses: [] };
    private count = 0;
    private atr: IncrementalAtrCore;
    private options: DisplacementOptions;
    constructor(private input: SmcInput, options: DisplacementOptions) { this.options = displacementParameters(options); this.atr = new IncrementalAtrCore(this.options.period); }
    push(bar: SmcBar, availableAt: number): void {
        const index = this.count, baseline = this.atr.value, options = this.options, range = bar.high - bar.low, body = Math.abs(bar.close - bar.open);
        const qualifies = index >= options.period && baseline! > 0 && range > 0 && body !== 0 && !(body / range + Number.EPSILON * 4 < options.bodyRatio || range + epsilon(this.input, range) < baseline! * options.atrMultiple);
        // Валидация TR до публикации; baseline выше остаётся прежним значением ATR.
        const point = this.atr.push(bar);
        this.count++;
        if (qualifies)
            this.result.impulses.push({ id: identity(this.input, { ...options, tickSize: this.input.tickSize }, `displacement/${bar.time}`), index, confirmedAt: bar.closeTime, availableAt, direction: bar.close > bar.open ? 'bullish' : 'bearish', baselineAtr: baseline! });
        if (point)
            this.result.atr.push(point);
    }
}
