import type { Adapter } from './adapters';
import type { IfvgOptions, IfvgResult } from '../smc/ifvg';
import type { BprOptions, BprResult } from '../smc/bpr';
import type { FvgZone } from '../smc/contracts';
import type { IfvgDeltaSnapshot, IfvgDeltaUpdate } from '../smc/ifvg-delta';
import type { BprDeltaSnapshot, BprDeltaUpdate } from '../smc/bpr-delta';
export type WorkerResult<A extends Adapter> = A extends 'fvg' ? FvgZone[] : A extends 'ifvg' ? IfvgResult : BprResult;
export type WorkerPayload<A extends Adapter> = A extends 'fvg' ? FvgDeltaSnapshot | FvgDeltaUpdate : A extends 'ifvg' ? IfvgDeltaSnapshot | IfvgDeltaUpdate : BprDeltaSnapshot | BprDeltaUpdate;
import type { SmcInput, SmcBar, DisplacementOptions } from '../smc/contracts';
import type { FvgDeltaSnapshot, FvgDeltaUpdate } from '../smc/fvg-delta';
export const workerLimits = { history: 6000, packet: 512, payloadItems: 20000 } as const;
export type WorkerCommand<A extends Adapter = 'fvg'> = {
    kind: 'init' | 'reset';
    input: SmcInput;
    journalCapacity?: number;
} & (A extends 'fvg' ? {
    minTicks?: number;
    displacement?: DisplacementOptions;
    options?: never;
} : {
    options?: A extends 'ifvg' ? IfvgOptions : BprOptions;
}) | {
    kind: 'append';
    bars: readonly SmcBar[];
    asOf: number;
} | {
    kind: 'updateOpen';
    index: number;
    bar: SmcBar;
    asOf: number;
} | {
    kind: 'advance';
    asOf: number;
} | {
    kind: 'updateSnapshot';
    input: SmcInput;
} | {
    kind: 'resync' | 'dispose';
};
export interface WorkerRequest<A extends Adapter = 'fvg'> {
    protocol: 1;
    adapter: A;
    engineId: string;
    epoch: number;
    requestId: number;
    command: WorkerCommand<A>;
}
export type WorkerResponse<A extends Adapter = 'fvg'> = Pick<WorkerRequest<A>, 'protocol' | 'adapter' | 'engineId' | 'epoch' | 'requestId'> & ({
    ok: true;
    payload: WorkerPayload<A> | null;
} | {
    ok: false;
    error: {
        code: 'LIMIT' | 'PROTOCOL' | 'ENGINE';
        message: string;
        resyncRequired: true;
    };
});
