import { ifvgParameters } from './ifvg';
import { bprParameters } from './bpr';
import { pivotParameters } from './pivot-core';
import { structureParameters } from './structure-core';
import { liquidityParameters } from './liquidity-options';
import { dealingRangeParameters } from './dealing-range';
import { normalizeOrderBlockOptions } from './order-block-options';
import { validateOrderBlockContext } from './order-block-dependencies';
import { displacementParameters } from './incremental-displacement-core';
import { nonnegative } from './contracts';
import type { BoundedAdapter } from './bounded-sync-contracts';
export function fail(message: string): never { throw new Error(`STAGING: ${message}`); }
export function plain(v: any): asserts v is Record<string, any> {
    if (!v || typeof v !== 'object' || Array.isArray(v) || ![Object.prototype, null].includes(Object.getPrototypeOf(v)))
        fail('plain object required');
}
/** Проверка малых wire shapes до их копирования/сериализации. Hostile Proxy не transport data. */
export function shape(v: any, fields: readonly string[]): void {
    plain(v);
    let count = 0;
    for (const key in v)
        if (Object.hasOwn(v, key)) {
            if (++count > fields.length || !fields.includes(key))
                fail('unexpected field');
        }
    if (count !== fields.length || Reflect.ownKeys(v).length !== count)
        fail('missing/hidden field');
    for (const key of fields) {
        const d = Object.getOwnPropertyDescriptor(v, key);
        if (!d || !('value' in d) || !d.enumerable)
            fail('accessor/missing field');
    }
}
export function integer(n: any, min = 0): asserts n is number { if (!Number.isSafeInteger(n) || Object.is(n, -0) || n < min)
    fail('integer required'); }
export function canonicalEqual(a: any, b: any, depth = 0): boolean {
    if (depth > 32)
        return false;
    if (Object.is(a, b))
        return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
        return false;
    if (Array.isArray(a) && a.length !== b.length)
        return false;
    const ak = Object.keys(a), bk = Object.keys(b);
    return ak.length === bk.length && ak.every(k => Object.hasOwn(b, k) && canonicalEqual(a[k], b[k], depth + 1));
}
/** Только малый checkpoint context. Данные результата этим обходом не копируются. */
export function copyContext(source: any, maxString: number): any {
    let edges = 0, bytes = 0;
    const seen = new Map<object, any>();
    const utf8 = new TextEncoder();
    const string = (s: string) => { if (s.length > maxString)
        fail('context scalar'); const n = utf8.encode(s).length; if (n > maxString)
        fail('context scalar UTF8'); bytes += n; if (bytes > 32768)
        fail('context UTF8'); };
    const copy = (v: any, depth: number): any => {
        if (depth > 16)
            fail('context depth');
        if (typeof v === 'string') {
            string(v);
            return v;
        }
        if (!v || typeof v !== 'object') {
            if (['function', 'symbol', 'bigint'].includes(typeof v))
                fail('context value');
            return v;
        }
        if (seen.has(v))
            fail('cyclic/shared context not supported');
        if (seen.size >= 128)
            fail('context nodes');
        if (Array.isArray(v)) {
            integer(v.length);
            if (v.length > 1024)
                fail('context array');
        }
        else
            plain(v);
        const out: any = Array.isArray(v) ? new Array(v.length) : Object.create(Object.getPrototypeOf(v));
        seen.set(v, out);
        let own = 0;
        for (const k in v)
            if (Object.hasOwn(v, k)) {
                if (++edges > 1024)
                    fail('context edges');
                own++;
                string(k);
                const d = Object.getOwnPropertyDescriptor(v, k)!;
                if (!('value' in d))
                    fail('context accessor');
                Object.defineProperty(out, k, { value: copy(d.value, depth + 1), enumerable: true, writable: true, configurable: true });
            }
        if (Reflect.ownKeys(v).length !== own + (Array.isArray(v) ? 1 : 0))
            fail('context hidden fields');
        return out;
    };
    return copy(source, 0);
}
export function validateContext(adapter: BoundedAdapter, c: any): void {
    plain(c);
    const base = ['symbol', 'timeframe', 'version', 'tickSize'];
    shape(c, [...base, ...(adapter === 'fvg' ? ['minTicks', 'displacement'] : adapter === 'structure' ? ['pivotOptions', 'structureOptions'] : ['parameters'])]);
    if (![c.symbol, c.timeframe, c.version].every(x => typeof x === 'string' && x.trim()) || !Number.isFinite(c.tickSize) || c.tickSize <= 0)
        fail('market context');
    const input = { symbol: c.symbol, timeframe: c.timeframe, version: c.version, tickSize: c.tickSize, bars: [], asOf: 0 };
    let normalized: any;
    if (adapter === 'fvg') {
        nonnegative(c.minTicks);
        nonnegative(c.minTicks * c.tickSize);
        if (c.displacement !== null && !canonicalEqual(c.displacement, displacementParameters(c.displacement)))
            fail('displacement context');
        return;
    }
    if (adapter === 'structure') {
        if (!canonicalEqual(c.pivotOptions, pivotParameters(c.pivotOptions)) || !canonicalEqual(c.structureOptions, structureParameters(input, c.structureOptions)))
            fail('structure context');
        return;
    }
    const p = c.parameters;
    if (adapter === 'pivots')
        normalized = pivotParameters(p);
    else if (adapter === 'displacement')
        normalized = displacementParameters(p);
    else if (adapter === 'liquidity') {
        normalized = liquidityParameters(p);
        for (const n of [p.penetrationTicks, p.sweepReturnTicks, p.runTicks, p.invalidationTicks])
            nonnegative(n * c.tickSize);
        if (p.tolerance.mode === 'ticks')
            nonnegative(p.tolerance.value * c.tickSize);
    }
    else if (adapter === 'dealing-range')
        normalized = dealingRangeParameters(p);
    else if (adapter === 'order-block') {
        normalized = normalizeOrderBlockOptions({ ...p, fvg: p.fvg === null ? undefined : { ...p.fvg, required: true }, sweep: p.sweep === null ? undefined : { ...p.sweep, required: true, options: p.sweep.parameters } });
        validateOrderBlockContext(input, normalized);
    }
    else {
        normalized = adapter === 'ifvg' ? ifvgParameters({ ...p, fvgDisplacement: p.fvgDisplacement ?? undefined }) : bprParameters({ ...p, fvgDisplacement: p.fvgDisplacement ?? undefined });
        if (normalized.fvgDisplacement)
            normalized.fvgDisplacement = displacementParameters(normalized.fvgDisplacement);
        for (const n of adapter === 'ifvg' ? [p.minFvgTicks, p.breakTicks, p.retestDepthTicks] : [p.minFvgTicks, p.minWidthTicks])
            nonnegative(n * c.tickSize);
    }
    if (!canonicalEqual(p, normalized))
        fail('noncanonical parameters');
}
