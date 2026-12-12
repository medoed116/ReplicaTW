import { calculatePriceAction } from './transport';
import type { PaRequest } from './transport';
const scope = globalThis as unknown as {
    onmessage: ((event: MessageEvent<PaRequest>) => void) | null;
    postMessage(value: unknown): void;
};
scope.onmessage = event => scope.postMessage(calculatePriceAction(event.data));
