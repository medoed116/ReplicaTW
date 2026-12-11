import type { Adapter } from './adapters';
import type { WorkerCommand, WorkerPayload } from './protocol';
import type { BoundedContext } from '../smc/bounded-sync-contracts';
import type { SyncCheckpoint, SyncChunk } from '../smc/bounded-sync';
export type BoundedWorkerCommand<A extends Adapter> = WorkerCommand<A> | {
    kind: 'pull';
} | {
    kind: 'ack';
    sequence: number;
    integrity: string;
} | {
    kind: 'cancel';
};
export interface BoundedWorkerRequest<A extends Adapter = Adapter> {
    protocol: 1;
    transport: 'bounded-v1';
    adapter: A;
    engineId: string;
    epoch: number;
    requestId: number;
    command: BoundedWorkerCommand<A>;
}
export type BoundedWorkerPayload<A extends Adapter> = {
    kind: 'checkpoint';
    checkpoint: Readonly<SyncCheckpoint<BoundedContext<A>>>;
} | {
    kind: 'chunk';
    chunk: SyncChunk;
} | {
    kind: 'committed';
    header: import('../smc/delta-session').DeltaHeader<BoundedContext<A>> & {
        kind: 'snapshot';
    };
} | Extract<WorkerPayload<A>, {
    kind: 'delta';
}> | null;
export type BoundedWorkerResponse<A extends Adapter = Adapter> = Omit<BoundedWorkerRequest<A>, 'command'> & ({
    ok: true;
    payload: BoundedWorkerPayload<A>;
} | {
    ok: false;
    error: {
        code: 'LIMIT' | 'PROTOCOL' | 'ENGINE';
        message: string;
        resyncRequired: true;
    };
});
