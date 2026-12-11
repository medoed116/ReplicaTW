import { createDeltaJournal, DeltaContinuity } from './delta-session';
import type { DeltaHeader, DeltaSession, DeltaSnapshot, DeltaUpdate } from './delta-session';
import { identity } from './contracts';
import type { DisplacementOptions, Impulse } from './contracts';
import type { TimedValue } from '../math';
import { displacementParameters } from './incremental-displacement-core';
import type { DisplacementSnapshot } from './incremental-displacement-core';
export interface DisplacementDeltaContext {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: DisplacementOptions;
}
export type DisplacementDeltaChange = {
    kind: 'atr';
    from: number;
    point: TimedValue<number>;
} | {
    kind: 'impulse';
    from: number;
    impulse: Impulse;
};
export type DisplacementDeltaHeader = DeltaHeader<DisplacementDeltaContext>;
export type DisplacementDeltaSnapshot = DeltaSnapshot<DisplacementDeltaContext, {
    result: DisplacementSnapshot;
}>;
export type DisplacementDeltaUpdate = DeltaUpdate<DisplacementDeltaContext, DisplacementDeltaChange>;
export type DisplacementDeltaSession = DeltaSession<DisplacementDeltaContext, {
    result: DisplacementSnapshot;
}, DisplacementDeltaChange>;
export function createDisplacementDeltaJournal(context: DisplacementDeltaContext, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => DisplacementSnapshot, maxChanges: number) {
    return createDeltaJournal<DisplacementDeltaContext, {
        result: DisplacementSnapshot;
    }, DisplacementDeltaChange>(context, metadata, () => ({ result: snapshot() }), maxChanges);
}
function normalized(c: DisplacementDeltaContext): DisplacementDeltaContext {
    if (!c || typeof c.symbol !== 'string' || !c.symbol || typeof c.timeframe !== 'string' || !c.timeframe || typeof c.version !== 'string' || !c.version || !Number.isFinite(c.tickSize) || c.tickSize <= 0)
        throw new Error('Invalid displacement context');
    return { symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, parameters: displacementParameters(c.parameters) };
}
const contextKey = (c: DisplacementDeltaContext) => JSON.stringify(normalized(c));
function checkPoint(p: TimedValue<number>, previous: TimedValue<number> | undefined, asOf: number): void {
    if (!p || !Number.isFinite(p.time) || typeof p.value !== 'number' || p.value < 0 || p.time >= asOf || (previous && p.time <= previous.time))
        throw new Error('Invalid ATR point order');
}
function checkImpulse(e: Impulse, previous: Impulse | undefined, point: (offset: number) => TimedValue<number> | undefined, h: DisplacementDeltaHeader, ids: {
    has(id: string): boolean;
}): void {
    const c = normalized(h.context), p = c.parameters;
    if (!e || typeof e.id !== 'string' || ids.has(e.id) || !Number.isSafeInteger(e.index) || e.index < p.period || e.index >= h.processedBars || !['bullish', 'bearish'].includes(e.direction) || !Number.isFinite(e.baselineAtr) || e.baselineAtr <= 0 || !Number.isFinite(e.confirmedAt) || !Number.isFinite(e.availableAt) || e.confirmedAt > e.availableAt || e.availableAt > h.asOf || (previous && (e.index <= previous.index || e.confirmedAt <= previous.confirmedAt || e.availableAt < previous.availableAt)))
        throw new Error('Invalid impulse order/ID');
    const current = point(e.index - p.period + 1), baseline = point(e.index - p.period);
    if (!current || !baseline || e.confirmedAt <= current.time || !Object.is(e.baselineAtr, baseline.value) || e.id !== identity({ ...c, asOf: 0, bars: [] }, { ...p, tickSize: c.tickSize }, `displacement/${current.time}`))
        throw new Error('Invalid impulse ATR/context link');
}
export class DisplacementDeltaConsumer {
    private result: DisplacementSnapshot = { atr: [], impulses: [] };
    private ids = new Set<string>();
    private continuity = new DeltaContinuity(contextKey);
    constructor(sync: DisplacementDeltaSnapshot) { this.synchronize(sync); }
    /** Передача исключительного владения уже проверенным staging payload. */
    static adoptBounded(sync: DisplacementDeltaSnapshot): DisplacementDeltaConsumer {
        const consumer = Object.create(DisplacementDeltaConsumer.prototype) as DisplacementDeltaConsumer;
        consumer.continuity = new DeltaContinuity(contextKey);
        consumer.loadSnapshot(sync, true);
        return consumer;
    }
    static validateBounded(sync: DisplacementDeltaSnapshot, clock = () => {}): DisplacementDeltaConsumer {
        const validator = Object.create(DisplacementDeltaConsumer.prototype) as DisplacementDeltaConsumer;
        validator.continuity = new DeltaContinuity(contextKey);
        validator.loadSnapshot(sync, true, clock);
        return validator;
    }
    synchronize(sync: DisplacementDeltaSnapshot): void { this.loadSnapshot(sync, false); }
    private loadSnapshot(sync: DisplacementDeltaSnapshot, borrowed: boolean, clock = () => {}): void {
        const header = this.continuity.prepareSync(sync), result = borrowed ? sync.result : structuredClone(sync.result), ids = new Set<string>();
        if (result.atr.length !== Math.max(0, header.processedBars - normalized(header.context).parameters.period + 1))
            throw new Error('Invalid ATR warmup/count');
        for (let i = 0; i < result.atr.length; i++)
            checkPoint(result.atr[i], result.atr[i - 1], header.asOf);
        for (let i = 0; i < result.impulses.length; i++) {
            if (borrowed) clock();
            const e = result.impulses[i];
            checkImpulse(e, result.impulses[i - 1], index => result.atr[index], header, ids);
            ids.add(e.id);
        }
        this.result = result;
        this.ids = ids;
        this.continuity.commitSync(header);
    }
    get metadata(): DisplacementDeltaHeader { return this.continuity.metadata; }
    apply(update: DisplacementDeltaUpdate): void { try {
        this.accept(update);
    }
    catch (error) {
        this.continuity.fail();
        throw error;
    } }
    private accept(update: DisplacementDeltaUpdate): void {
        const header = this.continuity.prepareDelta(update), changes = structuredClone(update.changes), atr: TimedValue<number>[] = [], impulses: Impulse[] = [], ids = new Set<string>();
        const point = (i: number) => i < this.result.atr.length ? this.result.atr[i] : atr[i - this.result.atr.length];
        const knownIds = { has: (id: string) => ids.has(id) || this.ids.has(id) };
        for (const c of changes) {
            if (c.kind === 'atr') {
                const n = this.result.atr.length + atr.length;
                if (c.from !== n)
                    throw new Error('Invalid ATR offset');
                checkPoint(c.point, point(n - 1), header.asOf);
                atr.push(c.point);
            }
            else if (c.kind === 'impulse') {
                if (c.from !== this.result.impulses.length + impulses.length)
                    throw new Error('Invalid impulse offset');
                checkImpulse(c.impulse, impulses.at(-1) ?? this.result.impulses.at(-1), point, header, knownIds);
                ids.add(c.impulse.id);
                impulses.push(c.impulse);
            }
            else
                throw new Error('Unknown displacement operation');
        }
        if (this.result.atr.length + atr.length !== Math.max(0, header.processedBars - normalized(header.context).parameters.period + 1))
            throw new Error('Invalid ATR warmup/count');
        for (const p of atr)
            this.result.atr.push(p);
        for (const e of impulses) {
            this.result.impulses.push(e);
            this.ids.add(e.id);
        }
        this.continuity.commitDelta(header);
    }
    snapshot(): DisplacementSnapshot { return structuredClone(this.result); }
}
