import { nonnegative, validateInput } from './contracts';
import type { SmcInput, SmcBar } from './contracts';
import type { BprOptions, BprResult } from './bpr';
import { balancedPriceRanges, bprParameters } from './bpr';
import { createBprCore } from './bpr-core';
import type { FvgChange } from './fvg-core';
import { FvgCore } from './fvg-core';
const keys = ['time', 'closeTime', 'availableAt', 'open', 'high', 'low', 'close', 'volume', 'closed'] as const;
const sameBar = (a: SmcBar, b: SmcBar) => keys.every(k => Object.is(a[k], b[k]));
export class IncrementalBprEngine {
    private input!: SmcInput;
    private bars: SmcBar[] = [];
    private sources!: FvgCore;
    private core!: ReturnType<typeof createBprCore>;
    private cursor = 0;
    private received = -Infinity;
    private options: BprOptions = {};
    private fallback?: BprResult;
    constructor(input: SmcInput, options: BprOptions = {}) { this.reset(input, options); }
    get processedBars(): number { return this.cursor; }
    get mode(): 'incremental' | 'batch-displacement-fallback' { return this.options.fvgDisplacement ? 'batch-displacement-fallback' : 'incremental'; }
    reset(input: SmcInput, options: BprOptions = this.options): void {
        validateInput(input);
        const p = bprParameters(options);
        for (const n of [p.minWidthTicks, p.minFvgTicks])
            nonnegative(n * input.tickSize);
        const normalized: BprOptions = { ...p, fvgDisplacement: p.fvgDisplacement ?? undefined };
        const fallback = normalized.fvgDisplacement ? balancedPriceRanges(input, normalized) : undefined;
        this.options = normalized;
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.sources = new FvgCore({ ...this.input, bars: [] }, p.minFvgTicks);
        this.core = createBprCore({ ...this.input, bars: [] }, p, this.sources.zones);
        this.cursor = 0;
        this.received = -Infinity;
        this.fallback = fallback;
        this.drain();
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
            if (!this.options.fvgDisplacement) {
                const changes: FvgChange[] = [];
                this.sources.push(b, this.received, true, change => changes.push(change));
                this.core.push(b, this.received, changes);
            }
            this.cursor++;
        }
    }
    private refresh(): void {
        if (this.options.fvgDisplacement)
            this.fallback = balancedPriceRanges(this.input, this.options);
        this.drain();
    }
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
    snapshot(): BprResult { return structuredClone(this.options.fvgDisplacement ? this.fallback! : this.core.result); }
}
