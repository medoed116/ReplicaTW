import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { adapters } from '../src/trading-intelligence/workers/adapters';
import type { Adapter } from '../src/trading-intelligence/workers/adapters';
import { workload } from './helpers/memory-workloads';
import { assertGraphEqual, jsonByteCount } from './helpers/memory-audit';
import { TestSyncAssembler } from '../tests/helpers/bounded-sync-assembler';
const mem = () => ({ ...process.memoryUsage(), lifetimeMaxRssBytes: process.resourceUsage().maxRSS * 1024 });
if (process.argv[2] !== '--child') {
    console.log(JSON.stringify({ phase: 'configuration', base: '8793766539611a958fbe7c85dddc47a411d2095e', runtime: Bun.version, timestamp: new Date().toISOString(), rssGuard: 512 * 2 ** 20, timeoutMs: 60000, scope: 'isolated Bun/Linux, not browser/mobile' }));
    for (const n of (process.env.SYNC_SIZES ?? '500,5000').split(',').map(Number)) for (const adapter of ['ifvg', 'bpr', 'displacement', 'pivots', 'structure', 'dealing-range', 'order-block'] as const) for (const scenario of ['ifvg', 'bpr', 'order-block'].includes(adapter) ? ['ordinary', 'sticky', 'formation'] : ['ordinary']) for (const mode of ['raw', 'bounded', 'assemble']) {
        const info = { n, adapter, scenario, mode };
        if (n > 5000) { console.log(JSON.stringify({ ...info, status: 'skip', reason: '50k restricted to FVG producer/raw; assembler and Liquidity excluded by safety scope' })); continue; }
        await new Promise<void>(resolve => {
            const child = spawn(process.execPath, [import.meta.path, '--child', adapter, String(n), scenario, mode]);
            let buffer = '', stderr = '', phase = 'startup', peak = 0, reason = '';
            const peaks: Record<string, number> = {};
            child.stdout.on('data', b => { buffer += b; const lines = buffer.split('\n'); buffer = lines.pop()!; for (const line of lines) { const row = JSON.parse(line); if (row.start) phase = row.start; else console.log(JSON.stringify({ ...info, ...row })); } });
            child.stderr.on('data', b => { stderr = (stderr + b).slice(-1500); });
            const sample = setInterval(() => { try { const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1]) * 1024; if (Number.isFinite(rss)) { peak = Math.max(peak, rss); peaks[phase] = Math.max(peaks[phase] ?? 0, rss); } if (rss > 512 * 2 ** 20) { reason = '512MiB RSS guard'; child.kill('SIGKILL'); } } catch { /* Процесс завершён. */ } }, 5);
            const timer = setTimeout(() => { reason = '60s process guard'; child.kill('SIGKILL'); }, 60000);
            child.on('close', (code, signal) => { clearInterval(sample); clearTimeout(timer); console.log(JSON.stringify({ ...info, phase: 'process', status: code === 0 ? 'ok' : 'incomplete', code, signal, sampledPeakRssBytes: peak, sampledPhasePeaks: peaks, ...(code !== 0 ? { reason: reason || stderr } : {}) })); resolve(); });
        });
    }
} else {
    const adapter = process.argv[3] as Adapter, n = Number(process.argv[4]), scenario = process.argv[5], mode = process.argv[6];
    const phase = <T>(name: string, run: () => T) => { console.log(JSON.stringify({ start: name })); const before = mem(), start = performance.now(), result = run(); console.log(JSON.stringify({ phase: name, elapsedMs: performance.now() - start, before, after: mem() })); return result; };
    Bun.gc(true); console.log(JSON.stringify({ phase: 'baseline', memory: mem() }));
    let fixture: any = phase('input', () => workload(adapter, n, scenario));
    let engine: any = phase('engine-init', () => adapters[adapter].create(fixture.input, fixture.command));
    if (mode === 'raw') {
        let session: any = engine.openDeltaSession(), snapshot: any = phase('raw-initial-sync', () => session.synchronize());
        phase('raw-size', () => console.log(JSON.stringify({ phase: 'raw-bytes', bytes: jsonByteCount(snapshot), note: '32MiB counting cap; no monolithic JSON allocation' })));
        snapshot = undefined; session.close(); session = undefined;
    } else {
        let producer: any = phase('producer-open', () => engine.openBoundedSync()), assembler: TestSyncAssembler | undefined;
        if (mode === 'assemble') assembler = phase('assembler-create', () => new TestSyncAssembler(producer.checkpoint));
        let maxBytes = 0, totalWireBytes = Buffer.byteLength(JSON.stringify(producer.checkpoint)), maxNodes = 0, maxEdges = 0, maxTraversalNodes = 0, producerMs = 0, assemblyMs = 0, serializationMs = 0, final: any;
        console.log(JSON.stringify({ start: mode === 'assemble' ? 'drain-with-test-assembler' : 'drain-producer-only' }));
        const before = mem(), started = performance.now();
        try {
            while (producer.status === 'open') {
                let t = performance.now(); const chunk = producer.pull(); producerMs += performance.now() - t;
                maxTraversalNodes = Math.max(maxTraversalNodes, producer.diagnostics.traversalNodes);
                t = performance.now(); const bytes = Buffer.byteLength(JSON.stringify(chunk)); serializationMs += performance.now() - t;
                totalWireBytes += bytes; maxBytes = Math.max(maxBytes, bytes); maxNodes = Math.max(maxNodes, chunk.cost.nodes); maxEdges = Math.max(maxEdges, chunk.cost.edges);
                if (assembler) { t = performance.now(); assembler.apply(chunk); assemblyMs += performance.now() - t; }
                final = { totals: chunk.totals, integrity: chunk.integrity };
                t = performance.now(); producer.acknowledge(chunk.sequence); producerMs += performance.now() - t;
            }
            console.log(JSON.stringify({ phase: 'drain', elapsedMs: performance.now() - started, producerMs, assemblyMs, serializationMs, before, after: mem(), maxChunkBytes: maxBytes, totalWireBytes, maxChunkNodes: maxNodes, maxChunkEdges: maxEdges, maxTraversalNodes, ...final, cleanup: producer.diagnostics }));
            if (assembler) phase('oracle-and-graph-equality', () => { const old = engine.openDeltaSession().synchronize(); old.sessionId = producer.checkpoint.sessionId; old.generation = producer.checkpoint.generation; if (adapter === 'order-block') assertGraphEqual(adapters[adapter].consumer(old).snapshot(), assembler!.result<any>().result); else assertGraphEqual(old, assembler!.result()); });
        } catch (e) {
            if (!String(e).includes('SYNC_BUDGET')) throw e;
            console.log(JSON.stringify({ phase: 'drain', status: 'budget-refusal', reason: String(e), elapsedMs: performance.now() - started, producerMs, assemblyMs, maxChunkBytes: maxBytes, totalWireBytes, maxTraversalNodes, lastCompletedChunk: final, cleanup: producer.diagnostics, memory: mem() }));
        } finally { producer.close(); producer = undefined; assembler = undefined; }
    }
    fixture = undefined; engine = undefined;
    phase('cleanup-gc-request', () => Bun.gc(true)); await new Promise(r => setTimeout(r, 20)); Bun.gc(true);
    console.log(JSON.stringify({ phase: 'cleanup-retained', memory: mem(), note: 'GC request is not guaranteed return of RSS to OS' }));
}
