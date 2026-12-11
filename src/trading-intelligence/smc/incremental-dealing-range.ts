import { BoundedSyncLifetime } from './bounded-sync';
import type { SyncOptions } from './bounded-sync';
import { dealingRangeSyncView } from './bounded-sync-views';
import {createDealingRangeDeltaJournal} from './dealing-range-delta';
import type {DealingRangeDeltaSession} from './dealing-range-delta';
import { validateInput } from './contracts';
import type { SmcInput, SmcBar } from './contracts';
import type { DealingRangeOptions } from './dealing-range';
import { createDealingRangeCore } from './dealing-range-core';
import { dealingRangeParameters } from './dealing-range';
import { PivotConfirmationCore } from './pivot-core';
const keys = ['time', 'closeTime', 'availableAt', 'open', 'high', 'low', 'close', 'volume', 'closed'] as const;
const sameBar = (a: SmcBar, b: SmcBar) => keys.every(k => Object.is(a[k], b[k]));
export class IncrementalDealingRangeEngine {
    private boundedSync?: BoundedSyncLifetime;
    private delta?:ReturnType<typeof createDealingRangeDeltaJournal>;
    private input!: SmcInput;
    private bars: SmcBar[] = [];
    private core!: ReturnType<typeof createDealingRangeCore>;
    private pivots!: PivotConfirmationCore;
    private cursor = 0;
    private received = -Infinity;
    private options: DealingRangeOptions = {};
    constructor(input: SmcInput, options: DealingRangeOptions = {}) { this.reset(input, options); }
    get processedBars(): number { return this.cursor; }
    reset(input: SmcInput, supplied: DealingRangeOptions = this.options): void {
        validateInput(input);
        const p = dealingRangeParameters(supplied), context = { ...input, bars: [] };
        this.boundedSync?.invalidate();
        this.delta?.invalidate();
        this.delta=undefined;
        this.options = p;
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.core = createDealingRangeCore(context, p, change=>this.delta?.record(change));
        this.pivots = new PivotConfirmationCore(context, { left: p.left, right: p.right, scale: 'swing', equalPolicy: 'reject' });
        this.cursor = 0;
        this.received = -Infinity;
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
            this.core.push(b, this.received, this.pivots.push(b, this.received));
            this.cursor++;
        }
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
        const context = { symbol: this.input.symbol, timeframe: this.input.timeframe, version: this.input.version, tickSize: this.input.tickSize, parameters: this.core.result.parameters };
        return (this.boundedSync ??= new BoundedSyncLifetime()).open('dealing-range', context, { processedBars: this.cursor, asOf: this.input.asOf }, c => dealingRangeSyncView(c, this.core.result), options);
    }
    openDeltaSession(capacity=4096):DealingRangeDeltaSession {
        const context={symbol:this.input.symbol,timeframe:this.input.timeframe,version:this.input.version,tickSize:this.input.tickSize,parameters:this.core.result.parameters};
        const journal=createDealingRangeDeltaJournal(context,()=>({processedBars:this.cursor,asOf:this.input.asOf}),()=>this.core.result,capacity);
        this.delta?.invalidate();this.delta=journal;return journal.session;
    }
    snapshot(): ReturnType<typeof createDealingRangeCore>['result'] { return structuredClone(this.core.result); }
}
