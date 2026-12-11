import { BoundedSyncLifetime } from './bounded-sync';
import type { SyncOptions } from './bounded-sync';
import { structureSyncView } from './bounded-sync-views';
import { createStructureDeltaJournal } from './structure-delta';
import type { StructureDeltaSession } from './structure-delta';
import type { Pivot, StructureLevel } from './contracts';
import { validateInput } from './contracts';
import type { SmcInput, SmcBar } from './contracts';
import type { PivotOptions, StructureOptions } from './contracts';
import { createStructureCore, structureParameters } from './structure-core';
import { PivotConfirmationCore, pivotParameters } from './pivot-core';
const keys = ['time', 'closeTime', 'availableAt', 'open', 'high', 'low', 'close', 'volume', 'closed'] as const;
const sameBar = (a: SmcBar, b: SmcBar) => keys.every(k => Object.is(a[k], b[k]));
export class IncrementalStructureEngine {
    private boundedSync?: BoundedSyncLifetime;
    private delta?: ReturnType<typeof createStructureDeltaJournal>;
    private knownPivots = new Map<string, Pivot>();
    private knownLevels = new Map<string, StructureLevel>();
    private input!: SmcInput;
    private bars: SmcBar[] = [];
    private core!: ReturnType<typeof createStructureCore>;
    private pivots!: PivotConfirmationCore;
    private pivotOptions!: PivotOptions;
    private cursor = 0;
    private received = -Infinity;
    private options: StructureOptions | number = {};
    constructor(input: SmcInput, pivotOptions: PivotOptions, supplied: StructureOptions | number = {}) { this.reset(input, pivotOptions, supplied); }
    get processedBars(): number { return this.cursor; }
    reset(input: SmcInput, pivotOptions: PivotOptions = this.pivotOptions, supplied: StructureOptions | number = this.options): void {
        validateInput(input);
        const p = pivotParameters(pivotOptions), options = structureParameters(input, supplied);
        this.boundedSync?.invalidate();
        this.delta?.invalidate();
        this.delta = undefined;
        this.knownPivots.clear();
        this.knownLevels.clear();
        this.options = options;
        this.pivotOptions = p;
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        const context = { ...this.input, bars: [] };
        this.core = createStructureCore(context, p, options, change => { if (change.kind === 'pivot')
            this.knownPivots.set(change.value.id, change.value); if (change.kind === 'level')
            this.knownLevels.set(change.value.id, change.value); this.delta?.record(change); });
        this.pivots = new PivotConfirmationCore(context, p);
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
        const context = { symbol: this.input.symbol, timeframe: this.input.timeframe, version: this.input.version, tickSize: this.input.tickSize, pivotOptions: this.pivotOptions, structureOptions: structureParameters(this.input, this.options) };
        return (this.boundedSync ??= new BoundedSyncLifetime()).open('structure', context, { processedBars: this.cursor, asOf: this.input.asOf }, c => structureSyncView(c, this.knownPivots, this.knownLevels, this.core.result.events, this.core.result.states), options);
    }
    openDeltaSession(capacity = 4096): StructureDeltaSession {
        const next = createStructureDeltaJournal({ symbol: this.input.symbol, timeframe: this.input.timeframe, version: this.input.version, tickSize: this.input.tickSize, pivotOptions: this.pivotOptions, structureOptions: structureParameters(this.input, this.options) }, () => ({ processedBars: this.cursor, asOf: this.input.asOf }), () => ({ pivots: this.knownPivots.values(), levels: this.knownLevels.values(), events: this.core.result.events, states: this.core.result.states }), capacity);
        this.delta?.invalidate();
        this.delta = next;
        return next.session;
    }
    snapshot(): ReturnType<typeof createStructureCore>['result'] { return structuredClone(this.core.result); }
}
