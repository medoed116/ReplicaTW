import { BoundedSyncLifetime } from './bounded-sync';
import type { SyncOptions } from './bounded-sync';
import { boundedDeltaHeader } from './bounded-sync-views';
import { createBprDeltaJournal } from './bpr-delta';
import type { BprDeltaSession } from './bpr-delta';
import { nonnegative, validateInput } from './contracts';
import type { SmcInput, SmcBar } from './contracts';
import type { BprOptions, BprResult } from './bpr';
import { bprParameters } from './bpr';
import { createBprCore } from './bpr-core';
import type { FvgChange } from './fvg-core';
import { FvgCore } from './fvg-core';
import { DisplacementCore } from './incremental-displacement-core';
const keys = ['time', 'closeTime', 'availableAt', 'open', 'high', 'low', 'close', 'volume', 'closed'] as const;
const sameBar = (a: SmcBar, b: SmcBar) => keys.every(k => Object.is(a[k], b[k]));
export class IncrementalBprEngine {
    private boundedSync?: BoundedSyncLifetime;
    private delta?: ReturnType<typeof createBprDeltaJournal>;
    private input!: SmcInput;
    private bars: SmcBar[] = [];
    private sources!: FvgCore;
    private core!: ReturnType<typeof createBprCore>;
    private cursor = 0;
    private received = -Infinity;
    private options: BprOptions = {};
    private displacement?: DisplacementCore;
    private previousImpulse = false;
    constructor(input: SmcInput, options: BprOptions = {}) { this.reset(input, options); }
    get processedBars(): number { return this.cursor; }
    get mode(): 'incremental' { return 'incremental'; }
    reset(input: SmcInput, options: BprOptions = this.options): void {
        validateInput(input);
        const p = bprParameters(options);
        for (const n of [p.minWidthTicks, p.minFvgTicks])
            nonnegative(n * input.tickSize);
        const normalized: BprOptions = { ...p, fvgDisplacement: p.fvgDisplacement ?? undefined };
        const displacement = normalized.fvgDisplacement ? new DisplacementCore({ ...input, bars: [] }, normalized.fvgDisplacement) : undefined;
        this.boundedSync?.invalidate();
        this.delta?.invalidate();
        this.delta = undefined;
        this.options = normalized;
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.sources = new FvgCore({ ...this.input, bars: [] }, p.minFvgTicks, p.fvgDisplacement ?? undefined);
        this.displacement = displacement;
        this.previousImpulse = false;
        this.core = createBprCore({ ...this.input, bars: [] }, p, this.sources.zones, change => this.delta?.record(change));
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
            const changes: FvgChange[] = [];
            const canCreate = !this.displacement || this.previousImpulse;
            if (this.displacement) {
                const before = this.displacement.result.impulses.length;
                this.displacement.push(b, this.received);
                this.previousImpulse = this.displacement.result.impulses.length !== before;
            }
            this.sources.push(b, this.received, canCreate, change => { changes.push(change); this.delta?.source(change); });
            this.core.push(b, this.received, changes);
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
        return (this.boundedSync ??= new BoundedSyncLifetime()).open('bpr', context, { processedBars: this.cursor, asOf: this.input.asOf }, c => ({ ...boundedDeltaHeader(c), result: this.core.result }), options);
    }
    openDeltaSession(maxChanges = 4096): BprDeltaSession {
        const next = createBprDeltaJournal({ symbol: this.input.symbol, timeframe: this.input.timeframe, version: this.input.version, tickSize: this.input.tickSize, parameters: this.core.result.parameters }, () => ({ processedBars: this.cursor, asOf: this.input.asOf }), () => this.snapshot(), maxChanges);
        this.delta?.invalidate();
        this.delta = next;
        return next.session;
    }
    snapshot(): BprResult { return structuredClone(this.core.result); }
}
