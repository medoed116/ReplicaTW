import { BoundedSyncLifetime } from './bounded-sync';
import type { SyncOptions } from './bounded-sync';
import { boundedDeltaHeader } from './bounded-sync-views';
import {createOrderBlockDeltaJournal} from './order-block-delta';
import type {OrderBlockDeltaSession} from './order-block-delta';
import { validateInput } from './contracts';
import type { SmcInput, SmcBar } from './contracts';
import type { OrderBlockOptions, OrderBlockStats } from './order-block-types';
import { createOrderBlockCore } from './order-block-core';
import { createOrderBlockStreams } from './order-block-streams';
import { normalizeOrderBlockOptions } from './order-block-options';
import { validateOrderBlockContext } from './order-block-dependencies';
const keys = ['time', 'closeTime', 'availableAt', 'open', 'high', 'low', 'close', 'volume', 'closed'] as const;
const sameBar = (a: SmcBar, b: SmcBar) => keys.every(k => Object.is(a[k], b[k]));
export class IncrementalOrderBlockEngine {
    private boundedSync?: BoundedSyncLifetime;
    private delta?:ReturnType<typeof createOrderBlockDeltaJournal>;
    private input!: SmcInput;
    private bars: SmcBar[] = [];
    private core!: ReturnType<typeof createOrderBlockCore>;
    private streams!: ReturnType<typeof createOrderBlockStreams>;
    private cursor = 0;
    private received = -Infinity;
    private options: OrderBlockOptions = {};
    private stats?: OrderBlockStats;
    constructor(input: SmcInput, options: OrderBlockOptions = {}, stats?: OrderBlockStats) { this.reset(input, options, stats); }
    get processedBars(): number { return this.cursor; }
    reset(input: SmcInput, supplied: OrderBlockOptions = this.options, stats: OrderBlockStats | undefined = this.stats): void {
        validateInput(input);
        const p = normalizeOrderBlockOptions(supplied), context = { ...input, bars: [] };
        validateOrderBlockContext(input, p);
        const streams = createOrderBlockStreams(context, p), core = createOrderBlockCore(context, p, stats, c=>this.delta?.record(c));
        this.boundedSync?.invalidate();
        this.delta?.invalidate();this.delta=undefined;
        this.options = structuredClone(supplied);
        this.stats = stats;
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.streams = streams;
        this.core = core;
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
            this.core.push(b, this.received, this.streams.push(b, this.received));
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
        return (this.boundedSync ??= new BoundedSyncLifetime()).open('order-block', context, { processedBars: this.cursor, asOf: this.input.asOf }, c => ({ ...boundedDeltaHeader(c), projection: 'order-block-graph-v1', result: this.core.result }), options);
    }
    openDeltaSession(capacity=4096):OrderBlockDeltaSession {
        const {symbol,timeframe,version,tickSize,parameters}=this.core.result;
        const j=createOrderBlockDeltaJournal({symbol,timeframe,version,tickSize,parameters},()=>({processedBars:this.cursor,asOf:this.input.asOf}),()=>this.core.result,capacity);
        this.delta?.invalidate();this.delta=j;return j.session;
    }
    snapshot(): ReturnType<typeof createOrderBlockCore>['result'] { return structuredClone(this.core.result); }
}
