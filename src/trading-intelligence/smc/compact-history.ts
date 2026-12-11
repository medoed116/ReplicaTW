export type CompactToken = null | boolean | number | string | [
    'i' | 'r',
    number
] | [
    'u'
] | [
    'n',
    '-0' | 'NaN' | '+Infinity' | '-Infinity'
];
type Entries = [
    string,
    CompactToken
][];
export type CompactNode = [
    0 | 2,
    Entries
] | [
    1,
    number,
    Entries
];
export interface CompactHistory {
    format: 'pricesketch-compact-history';
    version: 1;
    ids: string[];
    nodes: CompactNode[];
    root: CompactToken;
}
const idFields = new Set(['id', 'activationId', 'geometryId', 'levelId', 'zoneId', 'ownerId', 'pairId', 'candidateId', 'sourceFvgId', 'sourceInvalidationId', 'bullishFvgId', 'bearishFvgId', 'firstParentId', 'lastParentId', 'pivotId', 'startPivotId', 'endPivotId', 'lowPivotId', 'highPivotId', 'rangeId', 'parentBlockId', 'invalidationEventId', 'previousId', 'simultaneousId', 'originId', 'timelineId']);
const idArrays = new Set(['pivotIds', 'parentIds']);
function fail(): never { throw new RangeError('Invalid or unsupported compact history'); }
export function packCompactHistory(value: unknown): CompactHistory {
    const ids: string[] = [], nodes: CompactNode[] = [], dictionary = new Map<string, number>(), objects = new WeakMap<object, number>();
    function encode(v: unknown, id = false, arrayIds = false): CompactToken {
        if (v === undefined)
            return ['u'];
        if (v === null || typeof v === 'boolean')
            return v;
        if (typeof v === 'string') {
            if (!id)
                return v;
            let index = dictionary.get(v);
            if (index === undefined) {
                index = ids.length;
                ids.push(v);
                dictionary.set(v, index);
            }
            return ['i', index];
        }
        if (typeof v === 'number') {
            if (Object.is(v, -0))
                return ['n', '-0'];
            if (Number.isNaN(v))
                return ['n', 'NaN'];
            if (!Number.isFinite(v))
                return ['n', v > 0 ? '+Infinity' : '-Infinity'];
            return v;
        }
        if (typeof v !== 'object')
            return fail();
        const previous = objects.get(v);
        if (previous !== undefined)
            return ['r', previous];
        const array = Array.isArray(v), proto = Object.getPrototypeOf(v);
        if (!array && proto !== Object.prototype && proto !== null)
            return fail();
        if (array && (proto !== Array.prototype || !Object.getOwnPropertyDescriptor(v, 'length')!.writable))
            return fail();
        const index = nodes.length, entries: Entries = [];
        objects.set(v, index);
        nodes.push(array ? [1, v.length, entries] : [proto === null ? 2 : 0, entries]);
        for (const key of Reflect.ownKeys(v)) {
            if (array && key === 'length')
                continue;
            if (typeof key !== 'string')
                return fail();
            const d = Object.getOwnPropertyDescriptor(v, key)!;
            if (!('value' in d) || !d.enumerable || !d.writable || !d.configurable)
                return fail();
            entries.push([key, encode(d.value, idFields.has(key) || (array && arrayIds && String(Number(key)) === key && Number(key) >= 0 && Number(key) < v.length), idArrays.has(key))]);
        }
        return ['r', index];
    }
    const root = encode(value);
    return { format: 'pricesketch-compact-history', version: 1, ids, nodes, root };
}
export function restoreCompactHistory<T = unknown>(input: unknown): T {
    const f = input as CompactHistory;
    if (!f || typeof f !== 'object' || f.format !== 'pricesketch-compact-history' || f.version !== 1 || !Array.isArray(f.ids) || !Array.isArray(f.nodes))
        return fail();
    if (Array.from(f.ids).some(x => typeof x !== 'string') || new Set(f.ids).size !== f.ids.length)
        return fail();
    const objects: object[] = [], entries: Entries[] = [];
    const integer = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0) && v < max;
    for (const node of f.nodes) {
        if (!Array.isArray(node))
            return fail();
        if ((node[0] === 0 || node[0] === 2) && node.length === 2 && Array.isArray(node[1])) {
            objects.push(node[0] === 0 ? {} : Object.create(null));
            entries.push(node[1]);
        }
        else if (node[0] === 1 && node.length === 3 && integer(node[1], 2 ** 32) && Array.isArray(node[2])) {
            objects.push(new Array(node[1]));
            entries.push(node[2]);
        }
        else
            return fail();
    }
    function decode(token: unknown): unknown {
        if (token === null || typeof token === 'string' || typeof token === 'boolean')
            return token;
        if (typeof token === 'number') {
            if (!Number.isFinite(token) || Object.is(token, -0))
                return fail();
            return token;
        }
        if (!Array.isArray(token))
            return fail();
        if (token.length === 1 && token[0] === 'u')
            return undefined;
        if (token.length === 2) {
            if (token[0] === 'i' && integer(token[1], f.ids.length))
                return f.ids[token[1]];
            if (token[0] === 'r' && integer(token[1], objects.length))
                return objects[token[1]];
            if (token[0] === 'n') {
                if (token[1] === '-0')
                    return -0;
                if (token[1] === 'NaN')
                    return NaN;
                if (token[1] === '+Infinity')
                    return Infinity;
                if (token[1] === '-Infinity')
                    return -Infinity;
            }
        }
        return fail();
    }
    entries.forEach((pairs, index) => {
        const keys = new Set<string>(), object = objects[index];
        for (const pair of pairs) {
            if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || keys.has(pair[0]))
                return fail();
            const [key, token] = pair;
            keys.add(key);
            if (Array.isArray(object)) {
                if (key === 'length')
                    return fail();
                const n = Number(key);
                if (Number.isInteger(n) && n >= 0 && n < 2 ** 32 - 1 && String(n) === key && n >= object.length)
                    return fail();
            }
            Object.defineProperty(object, key, { value: decode(token), enumerable: true, writable: true, configurable: true });
        }
    });
    return decode(f.root) as T;
}
