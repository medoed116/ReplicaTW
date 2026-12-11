import { createDeltaJournal, DeltaContinuity } from './delta-session';
import type { DeltaHeader, DeltaSession, DeltaSnapshot, DeltaUpdate } from './delta-session';
import { identity } from './contracts';
import type { Pivot, PivotOptions } from './contracts';
import { pivotParameters } from './pivot-core';
export interface PivotDeltaContext {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: PivotOptions;
}
export type PivotDeltaChange = {
    kind: 'confirmed';
    from: number;
    pivot: Pivot;
} | {
    kind: 'preliminary';
    pivots: Pivot[];
};
export type PivotDeltaHeader = DeltaHeader<PivotDeltaContext>;
export type PivotDeltaSnapshot = DeltaSnapshot<PivotDeltaContext, {
    result: Pivot[];
}>;
export type PivotDeltaUpdate = DeltaUpdate<PivotDeltaContext, PivotDeltaChange>;
export type PivotDeltaSession = DeltaSession<PivotDeltaContext, {
    result: Pivot[];
}, PivotDeltaChange>;
export function createPivotDeltaJournal(context: PivotDeltaContext, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => Pivot[], capacity: number) { return createDeltaJournal<PivotDeltaContext, {
    result: Pivot[];
}, PivotDeltaChange>(context, metadata, () => ({ result: snapshot() }), capacity); }
const scalarKeys = ['id', 'kind', 'price', 'index', 'time', 'confirmationIndex', 'confirmedAt', 'availableAt', 'status'] as const;
export function samePivotTail(a: readonly Pivot[], b: readonly Pivot[]): boolean { return a.length === b.length && a.every((p, i) => scalarKeys.every(k => Object.is(p[k], b[i][k])) && (['left', 'right', 'scale', 'equalPolicy'] as const).every(k => Object.is(p.options[k], b[i].options[k]))); }
function normalized(c: PivotDeltaContext): PivotDeltaContext {
    if (!c || typeof c.symbol !== 'string' || !c.symbol || typeof c.timeframe !== 'string' || !c.timeframe || typeof c.version !== 'string' || !c.version || !Number.isFinite(c.tickSize) || c.tickSize <= 0)
        throw new Error('Invalid pivot context');
    return { symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, parameters: pivotParameters(c.parameters) };
}
const contextKey = (c: PivotDeltaContext) => JSON.stringify(normalized(c));
function copyPivot(p: Pivot): Pivot { return { ...p, confirmationIndex: p.confirmationIndex, confirmedAt: p.confirmedAt, options: pivotParameters(p.options) }; }
function checkPivot(p: Pivot, h: PivotDeltaHeader, status: Pivot['status']): void {
    const c = normalized(h.context), o = c.parameters;
    if (!['high', 'low'].includes(p.kind) || p.status !== status || !Number.isSafeInteger(p.index) || p.index < o.left || !Number.isFinite(p.price) || !Number.isFinite(p.time) || p.time > h.asOf || !Number.isFinite(p.availableAt) || p.availableAt < p.time || p.availableAt > h.asOf || JSON.stringify(pivotParameters(p.options)) !== JSON.stringify(o) || p.id !== identity({ ...c, asOf: 0, bars: [] }, o, `${p.kind}/${p.time}`))
        throw new Error('Invalid pivot ID/options/time');
    if (status === 'confirmed') {
        if (p.confirmationIndex !== p.index + o.right || p.confirmationIndex >= h.processedBars || !Number.isFinite(p.confirmedAt) || p.confirmedAt! <= p.time || p.confirmedAt! > p.availableAt)
            throw new Error('Invalid pivot confirmation');
    }
    else if (p.confirmationIndex !== undefined || p.confirmedAt !== undefined || p.index >= h.processedBars + 1)
        throw new Error('Invalid preliminary pivot');
}
function checkOrder(previous: Pivot | undefined, p: Pivot): void {
    if (previous && (p.index < previous.index || (p.index === previous.index && (previous.kind !== 'high' || p.kind !== 'low' || p.time !== previous.time || p.availableAt !== previous.availableAt || p.confirmedAt !== previous.confirmedAt)) || (p.index > previous.index && p.time <= previous.time) || p.availableAt < previous.availableAt || (p.status === 'confirmed' && previous.status === 'confirmed' && p.index > previous.index && p.confirmedAt! <= previous.confirmedAt!)))
        throw new Error('Invalid pivot index/kind/time order');
}
function checkTail(tail: Pivot[], last: Pivot | undefined, h: PivotDeltaHeader, has: (id: string) => boolean): void {
    const o = normalized(h.context).parameters, ids = new Set<string>();
    if (tail.length > 2 * (o.right + 1))
        throw new Error('Invalid preliminary tail size');
    for (const p of tail) {
        checkPivot(p, h, 'preliminary');
        if (p.index < Math.max(o.left, h.processedBars - o.right) || ids.has(p.id) || has(p.id))
            throw new Error('Invalid preliminary tail/ID');
        checkOrder(last, p);
        ids.add(p.id);
        last = p;
    }
}
export class PivotDeltaConsumer {
    private confirmed: Pivot[] = [];
    private preliminary: Pivot[] = [];
    private ids = new Set<string>();
    private continuity = new DeltaContinuity(contextKey);
    constructor(sync: PivotDeltaSnapshot) { this.synchronize(sync); }
    /** Передача исключительного владения уже проверенным staging payload. */
    static adoptBounded(sync: PivotDeltaSnapshot): PivotDeltaConsumer {
        const consumer = Object.create(PivotDeltaConsumer.prototype) as PivotDeltaConsumer;
        consumer.continuity = new DeltaContinuity(contextKey);
        consumer.loadSnapshot(sync, true);
        return consumer;
    }
    static validateBounded(sync: PivotDeltaSnapshot, clock = () => {}): PivotDeltaConsumer {
        const validator = Object.create(PivotDeltaConsumer.prototype) as PivotDeltaConsumer;
        validator.continuity = new DeltaContinuity(contextKey);
        validator.loadSnapshot(sync, true, clock);
        return validator;
    }
    synchronize(sync: PivotDeltaSnapshot): void { this.loadSnapshot(sync, false); }
    private loadSnapshot(sync: PivotDeltaSnapshot, borrowed: boolean, clock = () => {}): void {
        const header = this.continuity.prepareSync(sync), result = borrowed ? sync.result : structuredClone(sync.result).map(copyPivot), confirmed: Pivot[] = [], tail: Pivot[] = [], ids = new Set<string>();
        let previous: Pivot | undefined;
        for (const p of result) {
            if (borrowed) clock();
            if (p.status === 'confirmed') {
                if (tail.length || ids.has(p.id))
                    throw new Error('Invalid confirmed snapshot order');
                checkPivot(p, header, 'confirmed');
                checkOrder(previous, p);
                ids.add(p.id);
                confirmed.push(p);
            }
            else
                tail.push(p);
            previous = p;
        }
        checkTail(tail, confirmed.at(-1), header, id => ids.has(id));
        this.confirmed = confirmed;
        this.preliminary = tail;
        this.ids = ids;
        this.continuity.commitSync(header);
    }
    get metadata(): PivotDeltaHeader { return this.continuity.metadata; }
    apply(update: PivotDeltaUpdate): void { try {
        this.accept(update);
    }
    catch (error) {
        this.continuity.fail();
        throw error;
    } }
    private accept(update: PivotDeltaUpdate): void {
        const header = this.continuity.prepareDelta(update), changes = structuredClone(update.changes), added: Pivot[] = [], ids = new Set<string>();
        let tail = this.preliminary;
        for (const change of changes) {
            if (change.kind === 'confirmed') {
                if (change.from !== this.confirmed.length + added.length)
                    throw new Error('Invalid confirmed offset');
                const p = copyPivot(change.pivot);
                checkPivot(p, header, 'confirmed');
                checkOrder(added.at(-1) ?? this.confirmed.at(-1), p);
                if (this.ids.has(p.id) || ids.has(p.id))
                    throw new Error('Duplicate confirmed ID');
                ids.add(p.id);
                added.push(p);
                tail = tail.filter(x => x.id !== p.id);
            }
            else if (change.kind === 'preliminary') {
                tail = change.pivots.map(copyPivot);
                // Промежуточный хвост пакета может относиться к более раннему processedBars.
                for (const p of tail)
                    checkPivot(p, header, 'preliminary');
            }
            else
                throw new Error('Unknown pivot operation');
        }
        checkTail(tail, added.at(-1) ?? this.confirmed.at(-1), header, id => ids.has(id) || this.ids.has(id));
        for (const p of added) {
            this.confirmed.push(p);
            this.ids.add(p.id);
        }
        this.preliminary = tail;
        this.continuity.commitDelta(header);
    }
    snapshot(): Pivot[] { return structuredClone([...this.confirmed, ...this.preliminary]); }
}
