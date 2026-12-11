import { createWorkerDispatcher } from './dispatcher';
import type { WorkerRequest } from './protocol';
const dispatch = createWorkerDispatcher();
self.onmessage = (e: MessageEvent<WorkerRequest>) => self.postMessage(dispatch(e.data));
