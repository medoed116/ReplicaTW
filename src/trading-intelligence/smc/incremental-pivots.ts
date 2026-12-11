import { identity, positiveInteger, validateInput } from './contracts';
import type { SmcInput, SmcBar } from './contracts';
import type { Pivot, PivotOptions } from './contracts';
const keys = ['time', 'closeTime', 'availableAt', 'open', 'high', 'low', 'close', 'volume', 'closed'] as const;
const sameBar = (a: SmcBar, b: SmcBar) => keys.every(k => Object.is(a[k], b[k]));
export class IncrementalPivotEngine {
    private input!: SmcInput;
    private bars: SmcBar[] = [];
    private confirmed: Pivot[] = [];
    private preliminary: Pivot[] = [];
    private arrivals: number[] = [];
    private cursor = 0;
    private received = -Infinity;
    private options!: PivotOptions;
    constructor(input: SmcInput, options: PivotOptions) { this.reset(input, options); }
    get processedBars(): number { return this.cursor; }
    reset(input: SmcInput, options: PivotOptions = this.options): void {
        validateInput(input);
        positiveInteger(options.left); positiveInteger(options.right);
        if (options.equalPolicy !== 'reject' || !['internal', 'swing'].includes(options.scale))
            throw new RangeError('Invalid pivot options');
        this.options = { left: options.left, right: options.right, scale: options.scale, equalPolicy: options.equalPolicy };
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.confirmed = []; this.preliminary = []; this.arrivals = [];
        this.cursor = 0; this.received = -Infinity;
        this.drain();
    }
    // Тот же строгий predicate и порядок high/low, что в pivots().
    private evaluate(index: number, visible: number, confirmed: boolean): Pivot[] {
        const options = this.options, center = this.bars[index], result: Pivot[] = [];
        for (const kind of ['high', 'low'] as const) {
            let extreme = true;
            for (let other = index - options.left; other <= Math.min(visible - 1, index + options.right); other++) {
                if (other === index) continue;
                if (kind === 'high' ? center.high <= this.bars[other].high : center.low >= this.bars[other].low) {
                    extreme = false; break;
                }
            }
            if (!extreme) continue;
            const confirmationIndex = index + options.right, lastIndex = Math.min(visible - 1, confirmationIndex);
            result.push({ id: identity(this.input, options, `${kind}/${center.time}`), kind, price: center[kind], index, time: center.time,
                confirmationIndex: confirmed ? confirmationIndex : undefined,
                confirmedAt: confirmed ? this.bars[confirmationIndex].closeTime : undefined,
                availableAt: Math.max(this.arrivals[Math.min(lastIndex, this.cursor - 1)] ?? -Infinity,
                    lastIndex >= this.cursor ? this.bars[lastIndex].availableAt : -Infinity),
                status: confirmed ? 'confirmed' : 'preliminary', options: { ...options } });
        }
        return result;
    }
    private clock(asOf: number): void {
        if (!Number.isFinite(asOf) || asOf < this.input.asOf)
            throw new RangeError('Monotonic asOf required; reset explicitly');
    }
    private drain(): void {
        while (this.cursor < this.bars.length) {
            const b = this.bars[this.cursor];
            if (!b.closed || b.closeTime > this.input.asOf || b.availableAt > this.input.asOf)
                break;
            this.received = Math.max(this.received, b.availableAt);
            this.arrivals.push(this.received);
            this.cursor++;
            const index = this.cursor - 1 - this.options.right;
            if (index >= this.options.left)
                this.confirmed.push(...this.evaluate(index, this.cursor, true));
        }
        const next = this.bars[this.cursor];
        const visible = this.cursor + (next && next.time <= this.input.asOf && next.availableAt <= this.input.asOf ? 1 : 0);
        this.preliminary = [];
        for (let index = Math.max(this.options.left, this.cursor - this.options.right); index < visible; index++)
            this.preliminary.push(...this.evaluate(index, visible, false));
    }
    private refresh(): void { this.drain(); }
    advance(asOf: number): void {
        this.clock(asOf);
        if (asOf === this.input.asOf)
            return;
        this.input.asOf = asOf;
        this.refresh();
    }
    append(bars: readonly SmcBar[], asOf: number): void {
        this.clock(asOf);
        validateInput({ ...this.input, asOf, bars: [...this.bars.slice(-1), ...bars] });
        for (const bar of bars)
            this.bars.push({ ...bar });
        this.input.asOf = asOf;
        this.refresh();
    }
    updateOpen(index: number, bar: SmcBar, asOf: number): void {
        this.clock(asOf);
        if (!Number.isSafeInteger(index) || index < this.cursor || index >= this.bars.length || this.bars[index].closed)
            throw new RangeError('Only pending open bar may change; reset for revision');
        const neighbors = this.bars.slice(Math.max(0, index - 1), index + 2);
        neighbors[index === 0 ? 0 : 1] = bar;
        validateInput({ ...this.input, asOf, bars: neighbors });
        this.bars[index] = { ...bar };
        this.input.asOf = asOf;
        this.refresh();
    }
    updateSnapshot(input: SmcInput): void {
        validateInput(input);
        this.clock(input.asOf);
        if (['symbol', 'timeframe', 'version', 'tickSize'].some(k => this.input[k as keyof SmcInput] !== input[k as keyof SmcInput]) || input.bars.length < this.cursor)
            throw new RangeError('Context revision requires explicit reset');
        for (let i = 0; i < this.cursor; i++)
            if (!sameBar(this.bars[i], input.bars[i]))
                throw new RangeError('Processed history revision requires explicit reset');
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.refresh();
    }
    snapshot(): Pivot[] { return structuredClone([...this.confirmed, ...this.preliminary]); }
}
