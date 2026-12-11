/** Измерительный код: не используется production-вычислителями. */
export function assertGraphEqual(a: unknown, b: unknown): void {
    const forward = new Map<object, object>(), reverse = new Map<object, object>();
    const pending: [any, any][] = [[a, b]];
    while (pending.length) {
        const [x, y] = pending.pop()!;
        if (!x || typeof x !== 'object') {
            if (!Object.is(x, y)) throw new Error('Graph value mismatch');
            continue;
        }
        if (!y || typeof y !== 'object' || Array.isArray(x) !== Array.isArray(y) || Object.getPrototypeOf(x) !== Object.getPrototypeOf(y)) throw new Error('Graph shape mismatch');
        if (forward.has(x)) {
            if (forward.get(x) !== y) throw new Error('Lost alias');
            continue;
        }
        if (reverse.has(y)) throw new Error('Merged distinct objects');
        forward.set(x, y); reverse.set(y, x);
        const keys = Reflect.ownKeys(x), other = Reflect.ownKeys(y);
        if (keys.length !== other.length || keys.some(k => !Object.hasOwn(y, k))) throw new Error('Graph own keys mismatch');
        for (const key of keys) pending.push([x[key], y[key]]);
    }
}
/** Точный размер JSON для plain data без построения общего JSON/UTF-8 буфера.
 * Повторные aliases обходятся повторно, как JSON; при превышении бюджета — lower bound.
 * Поля undefined пропускаются, undefined/hole в массиве даёт null; NaN/Infinity — null.
 */
export function jsonByteCount(value: unknown, cap = 32 * 1024 * 1024): { bytes: number; exact: boolean } {
    if (!Number.isSafeInteger(cap) || cap < 1 || value === undefined) throw new TypeError('Expected JSON document and positive cap');
    let bytes = 0;
    const active = new Set<object>();
    const stop = Symbol();
    const add = (n: number) => { bytes += n; if (bytes > cap) throw stop; };
    const string = (s: string) => add(Buffer.byteLength(JSON.stringify(s)));
    const visit = (v: any): void => {
        if (v === undefined || v === null) { add(4); return; }
        if (typeof v === 'string') { string(v); return; }
        if (typeof v !== 'object') { add(Buffer.byteLength(JSON.stringify(v))); return; }
        if (active.has(v)) throw new TypeError('Cyclic JSON');
        active.add(v); add(2);
        if (Array.isArray(v)) {
            for (let i = 0; i < v.length; i++) { if (i) add(1); visit(v[i]); }
        } else {
            let first = true;
            for (const k of Object.keys(v)) {
                if (v[k] === undefined) continue;
                if (!first) add(1); first = false; string(k); add(1); visit(v[k]);
            }
        }
        active.delete(v);
    };
    try { visit(value); return { bytes, exact: true }; }
    catch (e) { if (e !== stop) throw e; return { bytes, exact: false }; }
}
export function graphInventory(value: unknown) {
    const seen = new Set<object>(), strings = new Set<string>();
    const idStrings = new Set<string>();
    let idOccurrences = 0, idUtf8Occurrences = 0;
    let objects = 0, arrays = 0, aliasEdges = 0, stringOccurrences = 0, stringUtf8Occurrences = 0, uniqueStringUtf8 = 0;
    const stack = [value];
    while (stack.length) {
        const v: any = stack.pop();
        if (typeof v === 'string') {
            stringOccurrences++; stringUtf8Occurrences += Buffer.byteLength(v);
            if (!strings.has(v)) { strings.add(v); uniqueStringUtf8 += Buffer.byteLength(v); }
        } else if (v && typeof v === 'object') {
            if (seen.has(v)) { aliasEdges++; continue; }
            seen.add(v); objects++; if (Array.isArray(v)) arrays++;
            for (const k of Object.keys(v)) {
                stack.push(v[k]);
                if (k === 'id' || k.endsWith('Id') || k.endsWith('Ids')) {
                    for (const id of Array.isArray(v[k]) ? v[k] : [v[k]]) if (typeof id === 'string') {
                        idStrings.add(id); idOccurrences++; idUtf8Occurrences += Buffer.byteLength(id);
                    }
                }
            }
        }
    }
    return { objects, arrays, aliasEdges, idOccurrences, uniqueIds: idStrings.size, idUtf8Occurrences, uniqueIdUtf8: [...idStrings].reduce((s, v) => s + Buffer.byteLength(v), 0), stringOccurrences, stringUtf8Occurrences, uniqueStrings: strings.size, uniqueStringUtf8 };
}
