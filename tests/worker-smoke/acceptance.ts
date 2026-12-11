import { SmcWorkerClient } from '../../src/trading-intelligence/workers/client';
import { BoundedSmcWorkerClient } from '../../src/trading-intelligence/workers/bounded-client';
import { adapters, adapterLimits } from '../../src/trading-intelligence/workers/adapters';
import type { Adapter } from '../../src/trading-intelligence/workers/adapters';
import { restoreCompactHistory } from '../../src/trading-intelligence/smc/compact-history';
import { workload } from '../../scripts/helpers/memory-workloads';
import { assertGraphEqual } from '../../scripts/helpers/memory-audit';
class ComparisonPort extends EventTarget {
    worker = new Worker(new URL('./comparison.worker.ts', import.meta.url), { type: 'module' });
    metrics = { wireJsonBytes: 0, wireExact: true, maxMessageJsonBytes: 0, encodeMs: 0, restoreMs: 0, sizeCountMs: 0, messages: 0 };
    constructor(readonly mode: string) { super(); this.worker.addEventListener('message', this.message); this.worker.addEventListener('error', this.error); this.worker.addEventListener('messageerror', this.error); }
    private message = (event: MessageEvent) => {
        const { response, telemetry } = event.data;
        this.metrics.messages++;
        this.metrics.wireJsonBytes += telemetry.wireJsonBytes;
        this.metrics.wireExact &&= telemetry.wireExact;
        this.metrics.maxMessageJsonBytes = Math.max(this.metrics.maxMessageJsonBytes, telemetry.wireJsonBytes);
        this.metrics.encodeMs += telemetry.encodeMs;
        this.metrics.sizeCountMs += telemetry.sizeCountMs;
        if (this.mode === 'compact' && response.ok && response.payload) {
            const t = performance.now();
            try {
                response.payload = restoreCompactHistory(response.payload);
            }
            catch {
                this.error();
                return;
            }
            this.metrics.restoreMs += performance.now() - t;
        }
        this.dispatchEvent(new MessageEvent('message', { data: response }));
    };
    private error = (e?: Event) => { console.error('comparison worker error', (e as ErrorEvent)?.message); this.dispatchEvent(new Event('error')); };
    postMessage(request: any) { this.worker.postMessage({ mode: this.mode, request }); }
    terminate() { this.worker.removeEventListener('message', this.message); this.worker.removeEventListener('error', this.error); this.worker.removeEventListener('messageerror', this.error); this.worker.terminate(); }
}
const phase = (name: string) => { (window as any).benchmarkPhase = name; };
const heap = () => { const m = (performance as any).memory; return m ? { usedJSHeapSize: m.usedJSHeapSize, totalJSHeapSize: m.totalJSHeapSize, jsHeapSizeLimit: m.jsHeapSizeLimit } : null; };
async function run() {
    const params = new URLSearchParams(location.search), adapter = params.get('adapter') as Adapter, mode = params.get('mode') ?? 'bounded', n = Number(params.get('n') ?? 500), scenario = params.get('scenario') ?? 'ordinary';
    if (!Object.hasOwn(adapters, adapter) || !['raw', 'compact', 'bounded'].includes(mode) || ![65, 500, 5000, 50000].includes(n))
        throw new Error('Invalid comparison');
    const info = { adapter, mode, n, scenario, transport: 'real Chromium structured clone', memoryScope: 'main page JS heap excludes Worker; process tree sampled by host', wireScope: 'JSON size counted without monolithic serialization; not structured-clone bytes', instrumentation: 'source size counting included in RTT, separate ms recorded' };
    phase('baseline');
    if (n + 11 > adapterLimits[adapter].history)
        return { ...info, status: 'resource-skip', reason: 'unchanged pilot history limit; no input generation/Worker' };
    const w = workload(adapter, n + 11, scenario), port = new ComparisonPort(mode), c = mode === 'bounded' ? new BoundedSmcWorkerClient(port, 15000, adapter) : new SmcWorkerClient(port, 15000, adapter);
    let heartbeatMaxMs = 0, ticks = 0;
    const phases: any[] = [];
    const measure = async (name: string, command: any) => {
        phase(name);
        const before = heap(), wireBefore = { ...port.metrics };
        let last = performance.now();
        const timer = setInterval(() => { const now = performance.now(); heartbeatMaxMs = Math.max(heartbeatMaxMs, now - last); last = now; ticks++; }, 2), start = performance.now();
        try {
            await c.request(command);
            const elapsedMs = performance.now() - start;
            await new Promise(r => setTimeout(r, 4));
            phases.push({ name, elapsedMs, applyMs: c.lastApplyMs, before, after: heap(), wireBefore, wireAfter: { ...port.metrics } });
        }
        finally {
            clearInterval(timer);
        }
    };
    try {
        await measure('initial-sync', { kind: 'init', input: { ...w.input, bars: w.input.bars.slice(0, n) }, ...w.command });
        await measure('append1', { kind: 'append', bars: w.input.bars.slice(n, n + 1), asOf: w.input.asOf });
        await measure('append10', { kind: 'append', bars: w.input.bars.slice(n + 1), asOf: w.input.asOf });
        // Прежний consumer удерживается во время resync, peak включает old+new.
        await measure('resync-old-plus-new', { kind: 'resync' });
        phase('verification-extra-graphs');
        const snapshot = c.snapshot(), expected = adapters[adapter].create(w.input, w.command as any).snapshot();
        assertGraphEqual(snapshot, expected);
        const count = Array.isArray(snapshot) ? snapshot.length : Object.fromEntries(Object.entries(snapshot).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as any[]).length]));
        await measure('dispose', { kind: 'dispose' });
        return { ...info, status: 'ok', count, equal: true, aliases: true, phases, heartbeatMaxMs, ticks, wire: { ...port.metrics }, afterCleanup: heap(), diagnostics: 'diagnostics' in c ? c.diagnostics : undefined };
    }
    catch (e) {
        return { ...info, status: /LIMIT|BUDGET/.test(String(e)) ? 'budget-refusal' : 'error', reason: String(e), phases, heartbeatMaxMs, ticks, wire: { ...port.metrics } };
    }
    finally {
        c.terminate();
        phase('done');
    }
}
(window as any).smoke = run().then(row => { document.querySelector('#result')!.textContent = JSON.stringify(row); return row; });
