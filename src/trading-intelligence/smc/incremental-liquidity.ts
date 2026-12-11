import { BoundedSyncLifetime } from './bounded-sync';
import type { SyncOptions } from './bounded-sync';
import { liquiditySyncView } from './bounded-sync-views';
import { createLiquidityDeltaJournal } from './liquidity-delta';
import type { LiquidityDeltaSession } from './liquidity-delta';
import { validateInput } from './contracts';
import type { SmcInput, SmcBar, Pivot } from './contracts';
import type { LiquidityOptions, LiquidityStats } from './liquidity-types';
import { createLiquidityCore } from './liquidity-core';
import { liquidityParameters } from './liquidity-options';
import { IncrementalAtrCore } from './incremental-displacement-core';
import { PivotConfirmationCore } from './pivot-core';
const keys = ['time', 'closeTime', 'availableAt', 'open', 'high', 'low', 'close', 'volume', 'closed'] as const;
const sameBar = (a: SmcBar, b: SmcBar) => keys.every(k => Object.is(a[k], b[k]));
export class IncrementalLiquidityEngine {
    private boundedSync?: BoundedSyncLifetime;
    private delta?: ReturnType<typeof createLiquidityDeltaJournal>;
    private knownPivots = new Map<string, Pivot>();
    private input!: SmcInput;
    private bars: SmcBar[] = [];
    private core!: ReturnType<typeof createLiquidityCore>;
    private streams: PivotConfirmationCore[] = [];
    private atr?: IncrementalAtrCore;
    private cursor = 0;
    private received = -Infinity;
    private options: LiquidityOptions = {};
    private stats?: LiquidityStats;
    constructor(input: SmcInput, options: LiquidityOptions = {}, stats?: LiquidityStats) { this.reset(input, options, stats); }
    get processedBars(): number { return this.cursor; }
    reset(input: SmcInput, supplied: LiquidityOptions = this.options, stats: LiquidityStats | undefined = this.stats): void {
        validateInput(input);
        const parameters = liquidityParameters(supplied), context = { ...input, bars: [] };
        const core = createLiquidityCore(context, parameters, stats, change => {
            if (change.kind === 'pivot') this.knownPivots.set(change.value.id, change.value);
            this.delta?.record(change);
        });
        this.boundedSync?.invalidate();
        this.delta?.invalidate();
        this.delta = undefined;
        this.knownPivots = new Map();
        this.options = parameters;
        this.stats = stats;
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.core = core;
        this.streams = parameters.pivots.map(p => new PivotConfirmationCore(context, p));
        this.atr = parameters.tolerance.mode === 'atr' ? new IncrementalAtrCore(parameters.tolerance.atrPeriod) : undefined;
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
            const confirmed = this.streams.flatMap(s => s.push(b, this.received))
                .sort((a, b) => a.confirmationIndex! - b.confirmationIndex! || a.id.localeCompare(b.id, 'en'));
            const baseline = this.atr?.value;
            this.atr?.push(b);
            this.core.push(b, this.received, confirmed, baseline);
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
        return (this.boundedSync ??= new BoundedSyncLifetime()).open('liquidity', context, { processedBars: this.cursor, asOf: this.input.asOf }, c => liquiditySyncView(c, this.knownPivots, this.core.result), options);
    }
    openDeltaSession(capacity = 4096): LiquidityDeltaSession {
        const context = {symbol:this.input.symbol,timeframe:this.input.timeframe,version:this.input.version,tickSize:this.input.tickSize,parameters:this.core.result.parameters};
        const journal = createLiquidityDeltaJournal(context, () => ({processedBars:this.cursor,asOf:this.input.asOf}), () => ({pivots:this.knownPivots.values(),result:this.core.result}), capacity);
        this.delta?.invalidate();
        this.delta = journal;
        return journal.session;
    }
    snapshot(): ReturnType<typeof createLiquidityCore>['result'] { return structuredClone(this.core.result); }
}
