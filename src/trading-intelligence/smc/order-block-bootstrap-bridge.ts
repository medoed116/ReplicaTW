/** Legacy encoder postorder, но без registry fields и без копирования графа.
 * Различные объекты с одинаковым market ID получают разные локальные номера. */
export function orderBlockBootstrapBridge(root: object) {
    const ids = new WeakMap<object, number>(), registry = new Map<number, any>(), visiting = new WeakSet<object>();
    function walk(value: any, depth = 0): void {
        if (!value || typeof value !== 'object' || ids.has(value))
            return;
        if (depth > 64 || visiting.has(value))
            throw new Error('Invalid OB bootstrap graph');
        visiting.add(value);
        for (const k of Object.keys(value))
            walk(value[k], depth + 1);
        visiting.delete(value);
        if (registry.size >= 50000)
            throw new Error('LIMIT: OB bootstrap registry');
        const id = registry.size;
        ids.set(value, id);
        registry.set(id, value);
    }
    walk(root);
    return { ids, registry };
}
