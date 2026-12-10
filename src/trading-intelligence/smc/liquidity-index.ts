interface Entry<T> {
    id: string;
    low: number;
    high: number;
    value: T;
}
class Node<T> {
    left?: Node<T>;
    right?: Node<T>;
    height = 1;
    maxHigh: number;
    minLow: number;
    constructor(public entry: Entry<T>) { this.maxHigh = entry.high; this.minLow = entry.low; }
}
/** AVL-интервалы: и группы допуска, и диапазоны потенциального воздействия. */
export class LiquidityIndex<T> {
    private root?: Node<T>;
    private readonly entries = new Map<string, Entry<T>>();
    get size(): number { return this.entries.size; }
    private height(node?: Node<T>): number { return node?.height ?? 0; }
    private update(node: Node<T>): void {
        node.height = 1 + Math.max(this.height(node.left), this.height(node.right));
        node.maxHigh = Math.max(node.entry.high, node.left?.maxHigh ?? -Infinity, node.right?.maxHigh ?? -Infinity);
        node.minLow = Math.min(node.entry.low, node.left?.minLow ?? Infinity, node.right?.minLow ?? Infinity);
    }
    private compare(a: Entry<T>, b: Entry<T>): number { return a.low < b.low ? -1 : a.low > b.low ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0; }
    private rotateLeft(node: Node<T>): Node<T> {
        const next = node.right!;
        node.right = next.left;
        next.left = node;
        this.update(node);
        this.update(next);
        return next;
    }
    private rotateRight(node: Node<T>): Node<T> {
        const next = node.left!;
        node.left = next.right;
        next.right = node;
        this.update(node);
        this.update(next);
        return next;
    }
    private balance(node: Node<T>): Node<T> {
        this.update(node);
        if (this.height(node.left) - this.height(node.right) > 1) {
            if (this.height(node.left!.left) < this.height(node.left!.right))
                node.left = this.rotateLeft(node.left!);
            return this.rotateRight(node);
        }
        if (this.height(node.right) - this.height(node.left) > 1) {
            if (this.height(node.right!.right) < this.height(node.right!.left))
                node.right = this.rotateRight(node.right!);
            return this.rotateLeft(node);
        }
        return node;
    }
    private insert(node: Node<T> | undefined, entry: Entry<T>): Node<T> {
        if (!node)
            return new Node(entry);
        if (this.compare(entry, node.entry) < 0)
            node.left = this.insert(node.left, entry);
        else
            node.right = this.insert(node.right, entry);
        return this.balance(node);
    }
    private erase(node: Node<T> | undefined, entry: Entry<T>): Node<T> | undefined {
        if (!node)
            return undefined;
        const order = this.compare(entry, node.entry);
        if (order < 0)
            node.left = this.erase(node.left, entry);
        else if (order > 0)
            node.right = this.erase(node.right, entry);
        else {
            if (!node.left)
                return node.right;
            if (!node.right)
                return node.left;
            let successor = node.right;
            while (successor.left)
                successor = successor.left;
            node.entry = successor.entry;
            node.right = this.erase(node.right, successor.entry);
        }
        return this.balance(node);
    }
    set(id: string, low: number, high: number, value: T): void {
        if (Number.isNaN(low) || Number.isNaN(high) || low > high)
            throw new RangeError('Invalid interval');
        this.delete(id);
        const entry = { id, low, high, value };
        this.entries.set(id, entry);
        this.root = this.insert(this.root, entry);
    }
    delete(id: string): void {
        const entry = this.entries.get(id);
        if (!entry)
            return;
        this.root = this.erase(this.root, entry);
        this.entries.delete(id);
    }
    query(low: number, high: number): T[] {
        const result: T[] = [];
        const visit = (node?: Node<T>): void => {
            if (!node || node.maxHigh < low || node.minLow > high)
                return;
            visit(node.left);
            if (node.entry.low <= high && node.entry.high >= low)
                result.push(node.entry.value);
            visit(node.right);
        };
        visit(this.root);
        return result;
    }
}
