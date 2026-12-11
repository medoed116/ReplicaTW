import { SmcWorkerClient, FvgWorkerClient, IfvgWorkerClient, BprWorkerClient } from './client';
import type { WorkerPort } from './client';
import type { IfvgResult } from '../smc/ifvg';
import type { BprResult } from '../smc/bpr';
import type { FvgZone } from '../smc/contracts';
/** Только compile-time регрессии; функция никогда не вызывается. Проверяется обычным tsc. */
function adapterTypes(port: WorkerPort) {
    // @ts-expect-error Runtime adapter обязателен даже при явном generic.
    new SmcWorkerClient<'ifvg'>(port);
    // @ts-expect-error Generic и runtime adapter должны совпадать.
    new SmcWorkerClient<'ifvg'>(port, 1000, 'bpr');
    const a: IfvgResult = new SmcWorkerClient(port, 1000, 'ifvg').snapshot();
    const b: BprResult = new BprWorkerClient(port).snapshot();
    const f: FvgZone[] = new FvgWorkerClient(port).snapshot();
    const i: IfvgResult = new IfvgWorkerClient(port).snapshot();
    // @ts-expect-error IFVG result нельзя объявлять BPR result.
    const bad: BprResult = new SmcWorkerClient(port, 1000, 'ifvg').snapshot();
    void [a, b, f, i, bad];
}
void adapterTypes;
function newAdapterTypes(port: WorkerPort) {
    // @ts-expect-error Runtime adapter должен соответствовать generic.
    new SmcWorkerClient<'displacement'>(port, 1000, 'pivots');
    const p = new SmcWorkerClient(port, 1000, 'pivots');
    // @ts-expect-error Pivot options обязательны.
    p.request({ kind: 'init', input: {} as any });
    // @ts-expect-error ATR snapshot не является массивом Pivot.
    const wrong: import('../smc/contracts').Pivot[] = new SmcWorkerClient(port, 1000, 'displacement').snapshot();
    const correct: import('../smc/incremental-displacement-core').DisplacementSnapshot = new SmcWorkerClient(port, 1000, 'displacement').snapshot();
    void [wrong, correct];
}
void newAdapterTypes;
function structureLiquidityTypes(port: WorkerPort) {
    const s = new SmcWorkerClient(port, 1000, 'structure');
    // @ts-expect-error Pivot options обязательны для structure.
    s.request({ kind: 'init', input: {} as any });
    // @ts-expect-error Runtime adapter и generic не могут различаться.
    new SmcWorkerClient<'liquidity'>(port, 1000, 'structure');
    const r: ReturnType<typeof import('../smc/structure').structure> = s.snapshot();
    const l: import('../smc/liquidity-types').LiquidityResult = new SmcWorkerClient(port, 1000, 'liquidity').snapshot();
    // @ts-expect-error Liquidity result не является StructureResult.
    const wrong: ReturnType<typeof import('../smc/structure').structure> = l;
    void [r, l, wrong];
}
void structureLiquidityTypes;
function finalAdapterTypes(port: WorkerPort) {
    // @ts-expect-error Generic и runtime adapter обязаны совпадать.
    new SmcWorkerClient<'order-block'>(port, 1000, 'dealing-range');
    const d: import('../smc/dealing-range').DealingRangeResult = new SmcWorkerClient(port, 1000, 'dealing-range').snapshot();
    const o: import('../smc/order-block-types').OrderBlockResult = new SmcWorkerClient(port, 1000, 'order-block').snapshot();
    // @ts-expect-error OB result нельзя подменять Dealing Range result.
    const wrong: typeof d = o;
    void [d, o, wrong];
}
void finalAdapterTypes;
