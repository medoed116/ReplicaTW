import { createBoundedWorkerDispatcher } from './bounded-dispatcher';
import { createWorkerDispatcher } from './dispatcher';
import type { WorkerRequest } from './protocol';
const dispatch = createWorkerDispatcher();
const bounded = createBoundedWorkerDispatcher();
let transport: 'bounded-v1' | 'legacy' | undefined;
self.onmessage = (e: MessageEvent<WorkerRequest>) => {
    const selected=(e.data as any)?.transport === 'bounded-v1' ? 'bounded-v1' : 'legacy';
    if(transport && transport!==selected) {
        const r=e.data as any;
        self.postMessage({protocol:1,...(selected==='bounded-v1'?{transport:'bounded-v1'}:{}),adapter:r?.adapter,engineId:r?.engineId,epoch:r?.epoch,requestId:r?.requestId,ok:false,error:{code:'PROTOCOL',message:'Worker transport locked',resyncRequired:true}});
        return;
    }
    const response=selected==='bounded-v1'?bounded.dispatch(e.data as any):dispatch(e.data);
    if(response.ok)transport=selected;
    self.postMessage(response);
};
