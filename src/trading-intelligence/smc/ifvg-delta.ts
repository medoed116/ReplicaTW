import { createDeltaJournal, DeltaContinuity } from './delta-session';
import type { DeltaHeader, DeltaSession, DeltaSnapshot, DeltaUpdate } from './delta-session';
import type { FvgZone, FvgTransition } from './contracts';
import type { FvgChange } from './fvg-core';
import { ifvgParameters } from './ifvg';
import type { IfvgParameters, IfvgResult, IfvgEvent } from './ifvg';
import type { IfvgCoreChange } from './ifvg-changes';
import { displacementParameters } from './incremental-displacement-core';
export interface IfvgDeltaContext {
    symbol: string;
    timeframe: string;
    version: string;
    tickSize: number;
    parameters: IfvgParameters;
}
export type IfvgDeltaChange = IfvgCoreChange | {
    kind: 'create';
    collection: 'sourceFvgs';
    value: FvgZone;
} | {
    kind: 'append';
    collection: 'sourceFvgs';
    id: string;
    from: number;
    transition: FvgTransition;
};
export type IfvgDeltaHeader = DeltaHeader<IfvgDeltaContext>;
export type IfvgDeltaSnapshot = DeltaSnapshot<IfvgDeltaContext, {
    result: IfvgResult;
}>;
export type IfvgDeltaUpdate = DeltaUpdate<IfvgDeltaContext, IfvgDeltaChange>;
export type IfvgDeltaSession = DeltaSession<IfvgDeltaContext, {
    result: IfvgResult;
}, IfvgDeltaChange>;
export function createIfvgDeltaJournal(context: IfvgDeltaContext, metadata: () => {
    processedBars: number;
    asOf: number;
}, snapshot: () => IfvgResult, maxChanges: number) {
    const journal = createDeltaJournal<IfvgDeltaContext, {
        result: IfvgResult;
    }, IfvgDeltaChange>(context, metadata, () => ({ result: snapshot() }), maxChanges);
    return { session: journal.session, invalidate: journal.invalidate,
        record(change: IfvgCoreChange): void { journal.record(() => structuredClone(change)); },
        source(change: FvgChange): void {
            journal.record(() => {
                const z = change.source;
                return change.state === 'active' ? { kind: 'create', collection: 'sourceFvgs', value: structuredClone(z) } :
                    { kind: 'append', collection: 'sourceFvgs', id: z.id, from: z.transitions.length - 1, transition: { ...z.transitions[z.transitions.length - 1] } };
            });
        }
    };
}
function contextKey(c: IfvgDeltaContext): string {
    if (!c || !c.symbol || !c.timeframe || !c.version || typeof c.symbol !== 'string' || typeof c.timeframe !== 'string' || typeof c.version !== 'string' || !Number.isFinite(c.tickSize) || c.tickSize <= 0 || !c.parameters)
        throw new Error('Invalid IFVG context');
    const p = ifvgParameters({ ...c.parameters, fvgDisplacement: c.parameters.fvgDisplacement ?? undefined });
    if (p.fvgDisplacement)
        p.fvgDisplacement = displacementParameters(p.fvgDisplacement);
    return JSON.stringify({ symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, parameters: p });
}
type Collection = 'sourceFvgs' | 'observations' | 'candidates' | 'zones';
type Item = IfvgResult[Collection][number];
const collections: Collection[] = ['sourceFvgs', 'observations', 'candidates', 'zones'];
function history(item: Item, collection: Collection): (FvgTransition | IfvgEvent)[] { return collection === 'sourceFvgs' ? (item as FvgZone).transitions : (item as Exclude<Item, FvgZone>).history; }
export class IfvgDeltaConsumer {
    private result!: IfvgResult;
    private indexes = new Map<Collection, Map<string, Item>>();
    private continuity = new DeltaContinuity(contextKey);
    constructor(sync: IfvgDeltaSnapshot) { this.synchronize(sync); }
    /** Передача исключительного владения уже проверенным staging payload. */
    static adoptBounded(sync: IfvgDeltaSnapshot): IfvgDeltaConsumer {
        const consumer = Object.create(IfvgDeltaConsumer.prototype) as IfvgDeltaConsumer;
        consumer.continuity = new DeltaContinuity(contextKey);
        consumer.loadSnapshot(sync, true);
        return consumer;
    }
    static validateBounded(sync: IfvgDeltaSnapshot, clock = () => {}): IfvgDeltaConsumer {
        const validator = Object.create(IfvgDeltaConsumer.prototype) as IfvgDeltaConsumer;
        validator.continuity = new DeltaContinuity(contextKey);
        validator.loadSnapshot(sync, true, clock);
        return validator;
    }
    synchronize(sync: IfvgDeltaSnapshot): void { this.loadSnapshot(sync, false); }
    private loadSnapshot(sync: IfvgDeltaSnapshot, borrowed: boolean, clock = () => {}): void {
        const header = this.continuity.prepareSync(sync), result = borrowed ? sync.result : structuredClone(sync.result);
        if (contextKey({ ...result, parameters: result.parameters }) !== contextKey(sync.context))
            throw new Error('Snapshot context mismatch');
        const indexes = new Map<Collection, Map<string, Item>>();
        for (const collection of collections) {
            if (borrowed) clock();
            const index = new Map<string, Item>();
            for (const item of result[collection]) {
                if (borrowed) clock();
                if (!item.id || index.has(item.id) || !Array.isArray(history(item, collection)) || !history(item, collection).length)
                    throw new Error('Invalid IFVG snapshot');
                index.set(item.id, item);
            }
            indexes.set(collection, index);
        }
        this.result = result;
        this.indexes = indexes;
        this.continuity.commitSync(header);
    }
    get metadata(): IfvgDeltaHeader { return this.continuity.metadata; }
    apply(update: IfvgDeltaUpdate): void { try {
        this.accept(update);
    }
    catch (error) {
        this.continuity.fail();
        throw error;
    } }
    private accept(update: IfvgDeltaUpdate): void {
        const header = this.continuity.prepareDelta(update), changes = structuredClone(update.changes);
        const lengths = new Map<Collection, Map<string, number>>();
        for (const c of changes) {
            if (!collections.includes(c.collection))
                throw new Error('Invalid IFVG collection');
            let touched = lengths.get(c.collection);
            if (!touched) {
                touched = new Map();
                lengths.set(c.collection, touched);
            }
            const index = this.indexes.get(c.collection)!;
            if (c.kind === 'create') {
                if (!c.value.id || index.has(c.value.id) || touched.has(c.value.id) || history(c.value, c.collection).length !== 1)
                    throw new Error('Invalid IFVG creation');
                touched.set(c.value.id, 1);
            }
            else if (c.kind === 'append') {
                const item = index.get(c.id), length = touched.get(c.id) ?? (item ? history(item, c.collection).length : undefined);
                const event = c.collection === 'sourceFvgs' ? c.transition : c.event;
                if (length === undefined || c.from !== length || !event || (c.collection !== 'sourceFvgs' && c.event.ownerId !== c.id))
                    throw new Error('Invalid IFVG offset');
                touched.set(c.id, length + 1);
            }
            else
                throw new Error('Unknown IFVG operation');
        }
        for (const c of changes) {
            const index = this.indexes.get(c.collection)!;
            if (c.kind === 'create') {
                (this.result[c.collection] as Item[]).push(c.value);
                index.set(c.value.id, c.value);
            }
            else
                history(index.get(c.id)!, c.collection).push(c.collection === 'sourceFvgs' ? c.transition : c.event);
        }
        this.continuity.commitDelta(header);
    }
    snapshot(): IfvgResult { return structuredClone(this.result); }
}
