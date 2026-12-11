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
