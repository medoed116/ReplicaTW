import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { adapters, adapterLimits, checkPayload } from '../src/trading-intelligence/workers/adapters';
import type { Adapter } from '../src/trading-intelligence/workers/adapters';
import { SmcWorkerClient } from '../src/trading-intelligence/workers/client';
import { createWorkerDispatcher } from '../src/trading-intelligence/workers/dispatcher';
import { packCompactHistory, restoreCompactHistory } from '../src/trading-intelligence/smc/compact-history';
import { assertGraphEqual, graphInventory, jsonByteCount } from './helpers/memory-audit';
import { allAdapters, workload } from './helpers/memory-workloads';

// Каждый adapter/size/scenario/mode — новый процесс. Родитель следит за RSS независимо
// от синхронного event loop дочернего процесса. Это не browser/phone memory benchmark.
const memory = () => ({ ...process.memoryUsage(), lifetimeMaxRssBytes: process.resourceUsage().maxRSS * 1024 });
if (process.argv[2] !== '--child') {
    console.log(JSON.stringify({ phase: 'configuration', timestamp: new Date().toISOString(), base: '99a5dbee73e836f4bf9db8d2c2150fcdc5b4bfa4', runtime: Bun.version, rssLimitBytes: 768 * 1024 * 1024, timeoutMs: 60000, jsonCountingCap: 32 * 1024 * 1024, transport: 'Bun same-process structuredClone simulation; no browser measurements' }));
    const sizes = (process.env.MEMORY_SIZES ?? '500,5000').split(',').map(Number);
    const names = (process.env.MEMORY_ADAPTERS?.split(',') ?? allAdapters) as Adapter[];
    const modes = (process.env.MEMORY_MODES ?? 'raw,compact,lifecycle').split(',');
    for (const adapter of names) for (const n of sizes) {
        const scenarios = process.env.MEMORY_SCENARIOS?.split(',') ?? ['ordinary', ...(['ifvg', 'bpr', 'liquidity', 'order-block'].includes(adapter) ? ['sticky', 'formation'] : [])];
        for (const scenario of scenarios) for (const mode of modes) {
            const caseInfo = { adapter, n, scenario, mode };
            // 50k — только простые линейные ряды и raw; тяжёлые графы требуют отдельного бюджета.
            if (n > 5000 && (!['displacement', 'pivots'].includes(adapter) || scenario !== 'ordinary' || mode !== 'raw')) {
                console.log(JSON.stringify({ ...caseInfo, status: 'skip', reason: '50k graph/compact/lifecycle exceeds this audit safety scope; no mobile claim' })); continue;
            }
            await new Promise<void>(resolve => {
                const child = spawn(process.execPath, [import.meta.path, '--child', adapter, String(n), scenario, mode], { stdio: ['ignore', 'pipe', 'pipe'] });
                let output = '', errors = '', phase = 'startup', reason = '', peak = 0;
                const peaks: Record<string, number> = {};
                child.stdout.on('data', b => {
                    output += b;
                    const lines = output.split('\n'); output = lines.pop()!;
                    for (const line of lines) {
                        const row = JSON.parse(line);
                        if (row.start) { phase = row.start; continue; }
                        console.log(JSON.stringify({ ...caseInfo, ...row, sampledPhasePeakRssBytes: peaks[row.phase] ?? null }));
                    }
                });
                child.stderr.on('data', b => { errors = (errors + b).slice(-2000); });
                const sample = setInterval(() => {
                    try {
                        const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1]) * 1024;
                        if (Number.isFinite(rss)) { peak = Math.max(peak, rss); peaks[phase] = Math.max(peaks[phase] ?? 0, rss); }
                        if (rss > 768 * 1024 * 1024) { reason = 'parent sampled RSS > 768 MiB safety budget'; child.kill('SIGKILL'); }
                    } catch { /* Процесс уже завершился. */ }
                }, 5);
                const timeout = setTimeout(() => { reason = '60s per-process time budget'; child.kill('SIGKILL'); }, 60000);
                child.on('close', (code, signal) => {
                    clearInterval(sample); clearTimeout(timeout);
                    console.log(JSON.stringify({ ...caseInfo, phase: 'process', status: code === 0 ? 'ok' : 'incomplete', code, signal, sampledPeakRssBytes: peak, sampledPhasePeaks: peaks, ...(code !== 0 ? { reason: reason || errors } : {}) })); resolve();
                });
            });
        }
    }
} else {
    const adapter = process.argv[3] as Adapter, n = Number(process.argv[4]), scenario = process.argv[5], mode = process.argv[6];
    function phase<T>(name: string, run: () => T): T {
        console.log(JSON.stringify({ start: name }));
        const before = memory(), start = performance.now(), value = run(), elapsedMs = performance.now() - start;
        console.log(JSON.stringify({ phase: name, elapsedMs, before, after: memory() })); return value;
    }
    Bun.gc(true);
    console.log(JSON.stringify({ phase: 'baseline', runtime: Bun.version, platform: process.platform, memory: memory(), sampleIntervalMs: 5 }));
    let fixture: any = phase('input', () => workload(adapter, n + 11, scenario));
    let initialInput: any = { ...fixture.input, bars: fixture.input.bars.slice(0, n) };
    if (mode === 'lifecycle') {
        // Реальные client/dispatcher, но transport simulated, с настоящим structuredClone.
        class Port extends EventTarget {
            dispatch: any = createWorkerDispatcher();
            listeners = new Set<EventListenerOrEventListenerObject>();
            addEventListener(type: string, listener: any) { this.listeners.add(listener); super.addEventListener(type, listener); }
            removeEventListener(type: string, listener: any) { this.listeners.delete(listener); super.removeEventListener(type, listener); }
            postMessage(r: any) { const response = structuredClone(this.dispatch(structuredClone(r))); queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: response }))); }
            terminate() { this.dispatch = undefined; }
        }
        let port: any = new Port(), client: any = new SmcWorkerClient(port, 30000, adapter);
        const command = { kind: 'init', input: initialInput, ...fixture.command };
        const start = performance.now();
        try {
            await client.request(command);
            console.log(JSON.stringify({ phase: 'worker-init', elapsedMs: performance.now() - start, memory: memory(), transport: 'simulated structured clone, same process' }));
            for (let i = 0; i < 5; i++) {
                const t = performance.now();
                let step = performance.now();
                await client.request({ kind: 'resync' });
                console.log(JSON.stringify({ phase: 'worker-resync', cycle: i, elapsedMs: performance.now() - step, memory: memory() }));
                step = performance.now();
                await client.request({ ...command, kind: 'reset' });
                console.log(JSON.stringify({ phase: 'worker-reset', cycle: i, elapsedMs: performance.now() - step, memory: memory() }));
                Bun.gc(true);
                console.log(JSON.stringify({ phase: 'worker-cycle', cycle: i, elapsedMs: performance.now() - t, memory: memory(), sessionIds: client.sessions.size }));
            }
            const disposeStart = performance.now();
            await client.request({ kind: 'dispose' });
            console.log(JSON.stringify({ phase: 'worker-dispose', elapsedMs: performance.now() - disposeStart, listeners: port.listeners.size, dispatcherCleared: port.dispatch === undefined, memory: memory(), consumerCleared: client.consumer === undefined, sessions: client.sessions.size, pendingCleared: client.pending === undefined }));
        } catch (e) {
            if (!String(e).includes('LIMIT:')) throw e;
            console.log(JSON.stringify({ phase: 'worker-budget', status: 'skip', reason: String(e), historyLimit: adapterLimits[adapter].history }));
        } finally { client.terminate(); client = undefined; port = undefined; }
        // Отдельная серия create/dispose: прежние клиенты не сохраняются в массиве.
        if (scenario === 'ordinary' && n <= 500) for (let cycle = 0; cycle < 5; cycle++) {
            let nextPort: any = new Port(), nextClient: any = new SmcWorkerClient(nextPort, 30000, adapter);
            const before = memory(), started = performance.now();
            try {
                await nextClient.request(command);
                await nextClient.request({ kind: 'dispose' });
                nextClient.terminate(); nextClient.terminate();
                if (nextPort.listeners.size || nextClient.consumer || nextClient.pending || nextClient.sessions.size || nextPort.dispatch) throw new Error('Retained client references after dispose');
            } finally { nextClient.terminate(); nextClient = undefined; nextPort = undefined; }
            Bun.gc(true);
            console.log(JSON.stringify({ phase: 'repeated-dispose-retained', cycle, elapsedMs: performance.now() - started, before, after: memory(), cleared: true }));
        }
    } else {
        let engine: any = phase('engine-init', () => adapters[adapter].create(initialInput, fixture.command));
        let session: any = engine.openDeltaSession(4096);
        let sync: any = phase('initial-sync', () => session.synchronize());
        phase('inventory', () => {
            let workerBudget: string = 'allowed'; try { checkPayload(adapter, sync); } catch (e) { workerBudget = String(e); }
            console.log(JSON.stringify({ phase: 'payload-summary', rawJson: jsonByteCount(sync), graph: graphInventory(sync), workerHistoryAllowed: n <= adapterLimits[adapter].history, workerBudget }));
        });
        let transport: any, compact: any;
        if (mode === 'compact') {
            compact = phase('pack', () => packCompactHistory(sync));
            console.log(JSON.stringify({ phase: 'compact-summary', json: jsonByteCount(compact), ids: compact.ids.length, nodes: compact.nodes.length, idUtf8Bytes: compact.ids.reduce((s: number, v: string) => s + Buffer.byteLength(v), 0) }));
            transport = phase('compact-transport-clone', () => structuredClone(compact));
            let restored: any = phase('restore', () => restoreCompactHistory(transport));
            phase('graph-round-trip', () => assertGraphEqual(sync, restored));
            sync = undefined; compact = undefined; transport = restored; restored = undefined;
        } else {
            transport = phase('raw-transport-clone', () => structuredClone(sync)); sync = undefined;
        }
        let consumer: any = phase('consumer-apply', () => adapters[adapter].consumer(transport)); transport = undefined;
        let publicSnapshot: any = phase('public-snapshot', () => consumer.snapshot());
        console.log(JSON.stringify({ phase: 'result-summary', collections: Object.fromEntries(Object.entries(Array.isArray(publicSnapshot) ? {} : publicSnapshot).filter(([_, v]) => Array.isArray(v)).map(([k, v]: any) => [k, v.length])), resultLength: Array.isArray(publicSnapshot) ? publicSnapshot.length : undefined }));
        // Равенство и aliases проверяются вне таймера apply/snapshot.
        phase('result-equality', () => { const expected = engine.snapshot(); assertGraphEqual(expected, publicSnapshot); });
        publicSnapshot = undefined; Bun.gc(true);
        console.log(JSON.stringify({ phase: 'steady-retained', memory: memory() }));
        for (const [from, to] of [[n, n + 1], [n + 1, n + 11]]) {
            phase(`append${to - from}`, () => engine.append(fixture.input.bars.slice(from, to), fixture.input.asOf));
            let delta: any = phase('delta-extract', () => session.read());
            console.log(JSON.stringify({ phase: 'delta-summary', added: to - from, changes: delta.changes.length, bytes: jsonByteCount(delta) }));
            let wire: any = phase('delta-transport', () => structuredClone(delta)); delta = undefined;
            phase('delta-apply', () => consumer.apply(wire)); wire = undefined;
            phase('append-equality', () => assertGraphEqual(engine.snapshot(), consumer.snapshot()));
        }
        for (let i = 0; i < 5; i++) {
            phase('resync', () => { let v = session.synchronize(); consumer.synchronize(v); v = undefined; });
            const old = session;
            phase('reset', () => { engine.reset(initialInput); session = engine.openDeltaSession(); consumer.synchronize(session.synchronize()); });
            let invalidated = false; try { old.read(); } catch { invalidated = true; }
            if (!invalidated) throw new Error('Retired producer session still readable');
            Bun.gc(true);
            console.log(JSON.stringify({ phase: 'cycle-retained', cycle: i, memory: memory(), retiredSessionIds: consumer.continuity?.retired?.size ?? null, registryNodes: consumer.s?.registry?.size ?? null }));
        }
        phase('session-close', () => session.close());
        engine = undefined; session = undefined; consumer = undefined;
    }
    fixture = undefined; initialInput = undefined;
    phase('cleanup-gc-request', () => Bun.gc(true));
    await new Promise(resolve => setTimeout(resolve, 20)); Bun.gc(true);
    console.log(JSON.stringify({ phase: 'cleanup-retained', memory: memory(), note: 'GC requested; allocator/runtime retention and lifetime high water are not leak proof' }));
}
