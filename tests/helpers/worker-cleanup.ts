import {afterEach,expect} from 'bun:test';
/** Отдельный registry/hooks для каждого Worker test file; cleanup работает и при падении assertion. */
export function workerCleanup(){const clients=new Set<{state:string;terminate():void}>();afterEach(()=>{const pending=[...clients].filter(c=>c.state==='in-flight');try{expect(pending).toHaveLength(0);}finally{for(const c of clients)c.terminate();clients.clear();}});return <T extends {state:string;terminate():void}>(client:T):T=>{clients.add(client);return client;};}
