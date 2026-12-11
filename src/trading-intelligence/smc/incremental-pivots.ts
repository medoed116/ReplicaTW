import { BoundedSyncLifetime, SyncArrayView } from './bounded-sync';
import type { SyncOptions } from './bounded-sync';
import { boundedDeltaHeader } from './bounded-sync-views';
import { createPivotDeltaJournal, samePivotTail } from './pivot-delta';
import type { PivotDeltaSession } from './pivot-delta';
import { evaluatePivot } from './pivot-core';
import { positiveInteger, validateInput } from './contracts';
import type { SmcInput, SmcBar } from './contracts';
import type { Pivot, PivotOptions } from './contracts';
const keys = ['time', 'closeTime', 'availableAt', 'open', 'high', 'low', 'close', 'volume', 'closed'] as const;
const sameBar = (a: SmcBar, b: SmcBar) => keys.every(k => Object.is(a[k], b[k]));
export class IncrementalPivotEngine {
    private boundedSync?: BoundedSyncLifetime;
    private delta?: ReturnType<typeof createPivotDeltaJournal>;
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
        positiveInteger(options.left);
        positiveInteger(options.right);
        if (options.equalPolicy !== 'reject' || !['internal', 'swing'].includes(options.scale))
            throw new RangeError('Invalid pivot options');
        this.boundedSync?.invalidate();
        this.delta?.invalidate();
        this.delta = undefined;
        this.options = { left: options.left, right: options.right, scale: options.scale, equalPolicy: options.equalPolicy };
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.confirmed = [];
        this.preliminary = [];
        this.arrivals = [];
        this.cursor = 0;
        this.received = -Infinity;
        this.drain();
    }
    private evaluate(index: number, visible: number, confirmed: boolean): Pivot[] {
        return evaluatePivot(this.input, this.options, this.bars, this.arrivals, this.cursor, index, visible, confirmed);
    }
    private clock(asOf: number): void {
        if (!Number.isFinite(asOf) || asOf < this.input.asOf)
            throw new RangeError('Monotonic asOf required; reset explicitly');
    }
    private drain(): void {
        const previousTail = this.preliminary;
        while (this.cursor < this.bars.length) {
            const b = this.bars[this.cursor];
            if (!b.closed || b.closeTime > this.input.asOf || b.availableAt > this.input.asOf)
                break;
            this.received = Math.max(this.received, b.availableAt);
            this.arrivals.push(this.received);
            this.cursor++;
            const index = this.cursor - 1 - this.options.right;
            if (index >= this.options.left) {
                const next = this.evaluate(index, this.cursor, true);
                for (const pivot of next) {
                    const from = this.confirmed.length;
                    this.confirmed.push(pivot);
                    this.delta?.record(() => ({ kind: 'confirmed', from, pivot: structuredClone(pivot) }));
                }
            }
        }
        const next = this.bars[this.cursor];
        const visible = this.cursor + (next && next.time <= this.input.asOf && next.availableAt <= this.input.asOf ? 1 : 0);
        this.preliminary = [];
        for (let index = Math.max(this.options.left, this.cursor - this.options.right); index < visible; index++)
            this.preliminary.push(...this.evaluate(index, visible, false));
        const tail = this.preliminary;
        if (this.delta && !samePivotTail(previousTail, tail))
            this.delta.record(() => ({ kind: 'preliminary', pivots: structuredClone(tail) }), Math.max(1, tail.length));
    }
    private refresh(): void { this.drain(); }
    advance(asOf: number): void {
        this.clock(asOf);
        if (asOf === this.input.asOf)
            return;
        this.boundedSync?.invalidate();
        this.input.asOf = asOf;
        this.refresh();
    }
    append(bars: readonly SmcBar[], asOf: number): void {
        this.clock(asOf);
        validateInput({ ...this.input, asOf, bars: [...this.bars.slice(-1), ...bars] });
        this.boundedSync?.invalidate();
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
        this.boundedSync?.invalidate();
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
        this.boundedSync?.invalidate();
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.refresh();
    }
    openBoundedSync(options?: SyncOptions) {
        const context = { symbol: this.input.symbol, timeframe: this.input.timeframe, version: this.input.version, tickSize: this.input.tickSize, parameters: this.options };
        return (this.boundedSync ??= new BoundedSyncLifetime()).open('pivots', context, { processedBars: this.cursor, asOf: this.input.asOf }, c => ({ ...boundedDeltaHeader(c), result: new SyncArrayView(this.confirmed.length + this.preliminary.length, function* (this: IncrementalPivotEngine) { yield* this.confirmed; yield* this.preliminary; }.bind(this)) }), options);
    }
    openDeltaSession(capacity = 4096): PivotDeltaSession {
        const next = createPivotDeltaJournal({ symbol: this.input.symbol, timeframe: this.input.timeframe, version: this.input.version, tickSize: this.input.tickSize, parameters: this.options }, () => ({ processedBars: this.cursor, asOf: this.input.asOf }), () => this.snapshot(), capacity);
        this.delta?.invalidate();
        this.delta = next;
        return next.session;
    }
    snapshot(): Pivot[] { return structuredClone([...this.confirmed, ...this.preliminary]); }
}
