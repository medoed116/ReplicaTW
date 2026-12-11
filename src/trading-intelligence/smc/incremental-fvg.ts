import { BoundedSyncLifetime } from './bounded-sync';
import type { SyncOptions } from './bounded-sync';
import { boundedDeltaHeader } from './bounded-sync-views';
import { createFvgDeltaJournal } from './fvg-delta';
import type { FvgDeltaSession } from './fvg-delta';
import { nonnegative, validateInput } from './contracts';
import type { SmcInput, SmcBar, FvgZone, DisplacementOptions } from './contracts';
import { FvgCore } from './fvg-core';
import { DisplacementCore, displacementParameters } from './incremental-displacement-core';
const keys = ['time', 'closeTime', 'availableAt', 'open', 'high', 'low', 'close', 'volume', 'closed'] as const;
const sameBar = (a: SmcBar, b: SmcBar) => keys.every(k => Object.is(a[k], b[k]));
export class IncrementalFvgEngine {
    private boundedSync?: BoundedSyncLifetime;
    private delta?: ReturnType<typeof createFvgDeltaJournal>;
    private input!: SmcInput;
    private bars: SmcBar[] = [];
    private core!: FvgCore;
    private cursor = 0;
    private received = -Infinity;
    private minTicks = 1;
    private impulse?: DisplacementOptions;
    private displacement?: DisplacementCore;
    private previousImpulse = false;
    constructor(input: SmcInput, minTicks = 1, impulseOptions?: DisplacementOptions) { this.reset(input, minTicks, impulseOptions); }
    get processedBars(): number { return this.cursor; }
    get mode(): 'incremental' { return 'incremental'; }
    reset(input: SmcInput, minTicks = this.minTicks, impulseOptions: DisplacementOptions | null | undefined = this.impulse): void {
        validateInput(input);
        nonnegative(minTicks);
        nonnegative(minTicks * input.tickSize);
        const impulse = impulseOptions ? displacementParameters(impulseOptions) : undefined;
        const displacement = impulse ? new DisplacementCore({ ...input, bars: [] }, impulse) : undefined;
        this.boundedSync?.invalidate();
        this.delta?.invalidate();
        this.delta = undefined;
        this.minTicks = minTicks;
        this.impulse = impulse;
        this.bars = input.bars.map(b => ({ ...b }));
        this.input = { ...input, bars: this.bars };
        this.core = new FvgCore({ ...this.input, bars: [] }, minTicks, impulse);
        this.displacement = displacement;
        this.previousImpulse = false;
        this.cursor = 0;
        this.received = -Infinity;
        this.drain();
    }
    private clock(asOf: number): void { if (!Number.isFinite(asOf) || asOf < this.input.asOf)
        throw new RangeError('Monotonic asOf required; reset explicitly'); }
    private drain(): void {
        while (this.cursor < this.bars.length) {
            const b = this.bars[this.cursor];
            if (!b.closed || b.closeTime > this.input.asOf || b.availableAt > this.input.asOf)
                break;
            this.received = Math.max(this.received, b.availableAt);
            const canCreate = !this.impulse || this.previousImpulse;
            if (this.displacement) {
                const before = this.displacement.result.impulses.length;
                this.displacement.push(b, this.received);
                this.previousImpulse = this.displacement.result.impulses.length !== before;
            }
            this.core.push(b, this.received, canCreate, this.delta?.record);
            this.cursor++;
        }
    }
    private refresh(): void { this.drain(); }
    advance(asOf: number): void { this.clock(asOf); if (asOf === this.input.asOf)
        return; this.boundedSync?.invalidate();
        this.input.asOf = asOf; this.refresh(); }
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
        const context = { symbol: this.input.symbol, timeframe: this.input.timeframe, version: this.input.version, tickSize: this.input.tickSize, minTicks: this.minTicks, displacement: this.impulse ?? null };
        return (this.boundedSync ??= new BoundedSyncLifetime()).open('fvg', context, { processedBars: this.cursor, asOf: this.input.asOf }, c => ({ ...boundedDeltaHeader(c), zones: this.core.zones }), options);
    }
    openDeltaSession(maxChanges = 4096): FvgDeltaSession {
        // Проверка capacity до инвалидирования прежней сессии.
        const next=createFvgDeltaJournal({symbol:this.input.symbol,timeframe:this.input.timeframe,version:this.input.version,tickSize:this.input.tickSize,minTicks:this.minTicks,displacement:this.impulse??null},
            ()=>({processedBars:this.cursor,asOf:this.input.asOf}),()=>this.snapshot(),maxChanges);
        this.delta?.invalidate();this.delta=next;return next.session;
    }
    snapshot(): FvgZone[] { return this.core.zones.map(z => ({ ...z, transitions: z.transitions.map(t => ({ ...t })) })); }
}
