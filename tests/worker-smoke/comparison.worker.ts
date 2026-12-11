import { createWorkerDispatcher } from '../../src/trading-intelligence/workers/dispatcher';
import { createBoundedWorkerDispatcher } from '../../src/trading-intelligence/workers/bounded-dispatcher';
import { packCompactHistory } from '../../src/trading-intelligence/smc/compact-history';
import { checkPayload } from '../../src/trading-intelligence/workers/adapters';
// Счётчик JSON bytes для браузера: только scalar stringify, без общего JSON буфера.
function jsonByteCount(value: unknown, cap: number) {
    const encoder = new TextEncoder(), active = new Set<object>();
    let bytes = 0;
    const stop = Symbol();
    const add = (n: number) => {
        bytes += n;
        if (bytes > cap)
            throw stop;
    };
    const scalar = (s: string) => add(encoder.encode(s).length);
    const visit = (v: any) => {
        if (v == null) {
            add(4);
            return;
        }
        if (typeof v !== 'object') {
            scalar(JSON.stringify(v));
            return;
        }
        if (active.has(v))
            throw new Error('Cyclic JSON');
        active.add(v);
        add(2);
        if (Array.isArray(v)) {
            for (let i = 0; i < v.length; i++) {
                if (i)
                    add(1);
                visit(v[i]);
            }
        }
        else {
            let first = true;
            for (const k of Object.keys(v))
                if (v[k] !== undefined) {
                    if (!first)
                        add(1);
                    first = false;
                    scalar(JSON.stringify(k));
                    add(1);
                    visit(v[k]);
                }
        }
        active.delete(v);
    };
    try {
        visit(value);
        return { bytes, exact: true };
    }
    catch (e) {
        if (e !== stop)
            throw e;
        return { bytes, exact: false };
    }
}
const raw = createWorkerDispatcher(), bounded = createBoundedWorkerDispatcher();
self.onmessage = (event) => {
    const { mode, request } = event.data;
    let response: any = mode === 'bounded' ? bounded.dispatch(request) : raw(request), encodeMs = 0;
    try {
        if (mode === 'compact' && response.ok && response.payload) {
            const t = performance.now();
            const compact = packCompactHistory(response.payload);
            checkPayload(request.adapter, compact);
            response = { ...response, payload: compact };
            encodeMs = performance.now() - t;
        }
    }
    catch (e) {
        response = { ...response, ok: false, error: { code: 'LIMIT', message: String(e), resyncRequired: true } };
        delete response.payload;
    }
    const t = performance.now(), wire = jsonByteCount(response, 8 * 2 ** 20);
    self.postMessage({ response, telemetry: { encodeMs, wireJsonBytes: wire.bytes, wireExact: wire.exact, sizeCountMs: performance.now() - t } });
};
