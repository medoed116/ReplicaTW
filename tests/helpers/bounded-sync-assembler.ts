import type { SyncAtom, SyncCheckpoint, SyncChunk, SyncRecord } from '../../src/trading-intelligence/smc/bounded-sync';
/** Только тестовый oracle/benchmark. Нет production publication или transport integration. */
export class TestSyncAssembler {
    private nodes: any[] = [];
    private slots = 0;
    private sequence = 0; private offset = 0; private a = 2166136261; private b = 5381;
    private rooted = false; private root: any; private finished = false;
    constructor(readonly checkpoint: Readonly<SyncCheckpoint>) {
        const seen = new Map<object, number>();
        const seed = (v: any): void => {
            if (v && typeof v === 'object') {
                if (seen.has(v)) { this.hash({ kind: 'root', value: ['ref', seen.get(v)!] }); return; }
                seen.set(v, seen.size); this.hash({ kind: 'root', value: Array.isArray(v) ? `array:${v.length}` : 'object' });
                for (const key of Object.keys(v).sort()) { this.hash({ kind: 'root', value: 'key' }); this.hash({ kind: 'root', value: key }); this.hash({ kind: 'root', value: 'value' }); seed(v[key]); }
                this.hash({ kind: 'root', value: 'end-container' });
            } else { this.hash({ kind: 'root', value: 'scalar' }); this.hash({ kind: 'root', value: v === undefined ? ['undefined'] : Object.is(v, -0) ? ['number', '-0'] : typeof v === 'number' && !Number.isFinite(v) ? ['number', Number.isNaN(v) ? 'NaN' : v > 0 ? '+Infinity' : '-Infinity'] : v }); }
        }; seed(checkpoint);
    }
    private hash(r: SyncRecord) { for (const c of Buffer.from(JSON.stringify(r))) { this.a = Math.imul(this.a ^ c, 16777619) >>> 0; this.b = (this.b * 33 ^ c) >>> 0; } }
    private atom(v: SyncAtom): any {
        if (!Array.isArray(v)) return v;
        if (v[0] === 'undefined') return undefined;
        if (v[0] === 'ref') { if (!Object.hasOwn(this.nodes, v[1])) throw new Error('Unknown node'); return this.nodes[v[1]]; }
        return ({ '-0': -0, NaN: NaN, '+Infinity': Infinity, '-Infinity': -Infinity })[v[1]];
    }
    apply(chunk: SyncChunk) {
        if (this.finished || chunk.sessionId !== this.checkpoint.sessionId || chunk.generation !== this.checkpoint.generation || chunk.sequence !== this.sequence || chunk.offset !== this.offset) throw new Error('Chunk continuity');
        for (const r of chunk.records) {
            this.hash(r);
            if (r.kind === 'node') {
                if (r.id !== this.nodes.length) throw new Error('Node offset');
                if (r.type === 'array') { if (!Number.isSafeInteger(r.length) || r.length! < 0 || r.length! > 500000 - this.slots) throw new Error('Array allocation'); this.slots += r.length!; }
                this.nodes.push(r.type === 'array' ? new Array(r.length!) : r.type === 'null-object' ? Object.create(null) : {});
            } else if (r.kind === 'edge') {
                const node = this.nodes[r.id]; if (!node || Object.hasOwn(node, r.key)) throw new Error('Duplicate/unknown edge');
                Object.defineProperty(node, r.key, { value: this.atom(r.value), enumerable: true, writable: true, configurable: true });
            } else { if (this.rooted) throw new Error('Duplicate root'); this.root = this.atom(r.value); this.rooted = true; }
        }
        this.offset += chunk.records.length; this.sequence++;
        const hash = `fnv1a32-djb2:${this.a.toString(16).padStart(8, '0')}${this.b.toString(16).padStart(8, '0')}`;
        if (hash !== chunk.integrity || chunk.totals.records !== this.offset || chunk.totals.nodes !== this.nodes.length || chunk.totals.chunks !== this.sequence) throw new Error('Chunk integrity/totals');
        if (chunk.final) { if (!this.rooted) throw new Error('Missing root'); this.finished = true; }
    }
    result<T = any>(): T { if (!this.finished) throw new Error('Incomplete test assembly'); return this.root; }
}
export function assembleSync(producer: import('../../src/trading-intelligence/smc/bounded-sync').BoundedSyncProducer) {
    const assembler = new TestSyncAssembler(producer.checkpoint);
    while (producer.status === 'open') { const chunk = producer.pull(); assembler.apply(structuredClone(chunk)); producer.acknowledge(chunk.sequence); }
    return assembler.result();
}
