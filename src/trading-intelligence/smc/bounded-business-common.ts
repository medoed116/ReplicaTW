import { fail, canonicalEqual } from './bounded-staging-validation';
import type { SyncCheckpoint } from './bounded-sync';
export function requireBusiness(ok: unknown, message: string): asserts ok { if (!ok)
    fail(`business ${message}`); }
/** Все штатные business collections плотные; structural codec остаётся sparse-capable. */
export function denseBusinessGraph(root: unknown, clock: () => void): void {
    const seen = new WeakSet<object>();
    const visit = (value: any, depth: number) => {
        clock();
        requireBusiness(depth <= 64, 'depth');
        if (!value || typeof value !== 'object' || seen.has(value))
            return;
        seen.add(value);
        if (Array.isArray(value)) {
            for (let i = 0; i < value.length; i++) {
                clock();
                requireBusiness(Object.hasOwn(value, i), 'sparse collection');
                visit(value[i], depth + 1);
            }
        }
        else
            for (const k in value)
                if (Object.hasOwn(value, k))
                    visit(value[k], depth + 1);
    };
    visit(root, 0);
}
export function resultContext(result: any, c: any): void {
    requireBusiness(result && ['symbol', 'timeframe', 'version', 'tickSize'].every(k => Object.is(result[k], c[k])) && canonicalEqual(result.parameters, c.parameters), 'result context');
}
export function unique<T extends {
    id: string;
}>(values: readonly T[], clock: () => void): Map<string, T> {
    const map = new Map<string, T>();
    for (const v of values) {
        clock();
        requireBusiness(v && typeof v.id === 'string' && !map.has(v.id), 'duplicate/missing ID');
        map.set(v.id, v);
    }
    return map;
}
export function stampRegistry(h: {
    processedBars: number;
    asOf: number;
}, clock: () => void) {
    const times = new Map<number, {
        t: number;
        a: number;
        o?: number;
    }>();
    return (v: any, occurred = false) => {
        clock();
        requireBusiness(v && Number.isSafeInteger(v.index) && v.index >= 0 && v.index < h.processedBars && Number.isFinite(v.confirmedAt) && Number.isFinite(v.availableAt) && v.confirmedAt <= v.availableAt && v.availableAt <= h.asOf, 'event time');
        if (occurred)
            requireBusiness(Number.isFinite(v.occurredAt) && v.occurredAt < v.confirmedAt, 'occurrence');
        const old = times.get(v.index);
        requireBusiness(!old || old.t === v.confirmedAt && old.a === v.availableAt && (!occurred || old.o === undefined || old.o === v.occurredAt), 'inconsistent bar times');
        times.set(v.index, { t: v.confirmedAt, a: v.availableAt, o: occurred ? v.occurredAt : old?.o });
    };
}
