import { BoundedSmcWorkerClient } from './bounded-client';
import type { WorkerPort } from './client';
import type { BoundedWorkerPayload } from './bounded-protocol';
/** Compile-time adapter/context/result regressions, без runtime вызова. */
function contracts(port: WorkerPort) {
    // @ts-expect-error runtime adapter обязателен.
    new BoundedSmcWorkerClient<'ifvg'>(port);
    // @ts-expect-error generic и runtime adapter должны совпадать.
    new BoundedSmcWorkerClient<'ifvg'>(port, 1000, 'bpr');
    const pivots = new BoundedSmcWorkerClient(port, 1000, 'pivots');
    // @ts-expect-error pivot options обязательны.
    pivots.request({ kind: 'init', input: {} as any });
    const correct: import('../smc/contracts').Pivot[] = pivots.snapshot();
    // @ts-expect-error Pivot[] не является IFVG result.
    const incorrect: import('../smc/ifvg').IfvgResult = pivots.snapshot();
    const cp: BoundedWorkerPayload<'fvg'> = { kind: 'checkpoint', checkpoint: {} as any };
    if (cp && cp.kind === 'checkpoint') {
        const min: number = cp.checkpoint.context.minTicks;
        // @ts-expect-error FVG context не содержит IFVG parameters.
        const wrong = cp.checkpoint.context.parameters;
        void [min, wrong];
    }
    void [correct, incorrect];
}
void contracts;
