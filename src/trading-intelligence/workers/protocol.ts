import type { SmcInput, SmcBar, DisplacementOptions } from '../smc/contracts';
import type { FvgDeltaSnapshot, FvgDeltaUpdate } from '../smc/fvg-delta';
export const workerLimits = { history: 6000, packet: 512, payloadItems: 20000 } as const;
export type WorkerCommand = {
    kind: 'init' | 'reset';
    input: SmcInput;
    minTicks?: number;
    displacement?: DisplacementOptions;
    journalCapacity?: number;
} | {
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
export interface WorkerRequest {
    protocol: 1;
    adapter: 'fvg';
    engineId: string;
    epoch: number;
    requestId: number;
    command: WorkerCommand;
}
export type WorkerResponse = Pick<WorkerRequest, 'protocol' | 'adapter' | 'engineId' | 'epoch' | 'requestId'> & ({
    ok: true;
    payload: FvgDeltaSnapshot | FvgDeltaUpdate | null;
} | {
    ok: false;
    error: {
        code: 'LIMIT' | 'PROTOCOL' | 'ENGINE';
        message: string;
        resyncRequired: true;
    };
});
