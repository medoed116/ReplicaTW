import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { workload } from './helpers/memory-workloads';
import { assertGraphEqual } from './helpers/memory-audit';
import { BoundedStagingConsumer } from '../src/trading-intelligence/smc/bounded-staging';
import { adapters } from '../src/trading-intelligence/workers/adapters';
const mem = () => ({ ...process.memoryUsage(), lifetimeMaxRssBytes: process.resourceUsage().maxRSS * 1024 });
if (process.argv[2] !== '--child') {
    console.log(JSON.stringify({ phase: 'configuration', base: 'ffe2c70', runtime: Bun.version, timestamp: new Date().toISOString(), rssGuard: 512 * 2 ** 20, timeoutMs: 60000, scope: 'isolated Bun/Linux, not browser/mobile' }));
    for (const n of (process.env.SYNC_SIZES ?? '500,5000').split(',').map(Number))
        for (const adapter of ['fvg', 'liquidity', 'ifvg', 'bpr', 'displacement', 'pivots', 'structure', 'dealing-range', 'order-block'] as const)
            for (const scenario of ['ifvg', 'bpr', 'order-block', 'liquidity'].includes(adapter) ? ['ordinary', 'sticky', 'formation'] : ['ordinary'])
                for (const mode of ['raw', 'staging', 'old-staging']) {
                    const info = { n, adapter, scenario, mode };
                    if (n > 5000) {
                        console.log(JSON.stringify({ ...info, status: 'skip', reason: 'above 5000 outside staging audit safety scope' }));
                        continue;
                    }
                    await new Promise<void>(resolve => {
                        const child = spawn(process.execPath, [import.meta.path, '--child', adapter, String(n), scenario, mode]);
                        let buffer = '', stderr = '', phase = 'startup', peak = 0, reason = '';
                        const peaks: Record<string, number> = {};
                        child.stdout.on('data', b => {
                            buffer += b;
                            const lines = buffer.split('\n');
                            buffer = lines.pop()!;
                            for (const line of lines) {
                                const row = JSON.parse(line);
                                if (row.start)
                                    phase = row.start;
                                else
                                    console.log(JSON.stringify({ ...info, ...row }));
                            }
                        });
                        child.stderr.on('data', b => { stderr = (stderr + b).slice(-1500); });
                        const sample = setInterval(() => {
                            try {
                                const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1]) * 1024;
                                if (Number.isFinite(rss)) {
                                    peak = Math.max(peak, rss);
                                    peaks[phase] = Math.max(peaks[phase] ?? 0, rss);
                                }
                                if (rss > 512 * 2 ** 20) {
                                    reason = '512MiB RSS guard';
                                    child.kill('SIGKILL');
                                }
                            }
                            catch { /* Процесс завершён. */ }
                        }, 5);
                        const timer = setTimeout(() => { reason = '60s process guard'; child.kill('SIGKILL'); }, 60000);
                        child.on('close', (code, signal) => { clearInterval(sample); clearTimeout(timer); console.log(JSON.stringify({ ...info, phase: 'process', status: code === 0 ? 'ok' : 'incomplete', code, signal, sampledPeakRssBytes: peak, sampledPhasePeaks: peaks, ...(code !== 0 ? { reason: reason || stderr } : {}) })); resolve(); });
                    });
                }
}
else {
    const adapter = process.argv[3] as import('../src/trading-intelligence/workers/adapters').Adapter, n = Number(process.argv[4]), scenario = process.argv[5], mode = process.argv[6];
    const phase = <T>(name: string, run: () => T) => { console.log(JSON.stringify({ start: name })); const before = mem(), start = performance.now(), v = run(); console.log(JSON.stringify({ phase: name, elapsedMs: performance.now() - start, before, after: mem() })); return v; };
    Bun.gc(true);
    console.log(JSON.stringify({ phase: 'baseline', memory: mem() }));
    let fixture: any = phase('input', () => workload(adapter, n, scenario));
    let engine: any = phase('engine-init', () => adapters[adapter].create(fixture.input, fixture.command));
    let consumer: any, old: any, session: any;
    if (mode === 'raw') {
        session = engine.openDeltaSession();
        let raw: any = phase('raw-sync', () => session.synchronize());
        consumer = phase('raw-consumer-apply', () => adapters[adapter].consumer(raw));
        raw = undefined;
        let publicSnapshot: any = phase('raw-public-snapshot', () => consumer.snapshot());
        publicSnapshot = undefined;
        session.close();
        session = undefined;
        consumer = undefined;
    }
    else {
        consumer = new BoundedStagingConsumer(adapter);
        const run = (name: string) => {
            let producer: any = engine.openBoundedSync();
            consumer.begin(producer.checkpoint);
            let chunks = 0, maxChunkBytes = 0, bytes = 0, producerMs = 0, applyMs = 0;
            console.log(JSON.stringify({ start: name }));
            const before = mem(), started = performance.now();
            try {
                while (producer.status === 'open') {
                    let t = performance.now();
                    const chunk = producer.pull();
                    producerMs += performance.now() - t;
                    const size = Buffer.byteLength(JSON.stringify(chunk));
                    maxChunkBytes = Math.max(maxChunkBytes, size);
                    bytes += size;
                    t = performance.now();
                    consumer.apply(chunk);
                    applyMs += performance.now() - t;
                    producer.acknowledge(chunk.sequence);
                    chunks++;
                }
                console.log(JSON.stringify({ phase: name, elapsedMs: performance.now() - started, producerMs, applyMs, validationMs: consumer.metrics.validationMs, before, after: mem(), chunks, maxChunkBytes, bytes, oldRetained: !!old, diagnostics: consumer.diagnostics }));
                const pub = phase(name + '-commit', () => consumer.commit());
                console.log(JSON.stringify({ phase: 'publication', validation: pub.validation, deltaContinuity: pub.deltaContinuity, oldRetained: !!old }));
                return pub;
            }
            catch (e) {
                const budget = /SYNC_BUDGET|STAGING:.*(budget|elapsed|array allocation)/.test(String(e));
                const beforeCleanup = consumer.diagnostics;
                consumer.cancel();
                console.log(JSON.stringify({ phase: name, status: budget ? 'budget-refusal' : 'error', reason: String(e), elapsedMs: performance.now() - started, producerMs, applyMs, validationMs: consumer.metrics.validationMs, before, after: mem(), chunks, maxChunkBytes, bytes, oldPreserved: old ? consumer.lastKnown() === old : true, beforeCleanup, diagnostics: consumer.diagnostics }));
                consumer.cancel();
                if (!budget)
                    throw e;
                return undefined;
            }
            finally {
                producer.close();
                producer = undefined;
            }
        };
        if (mode === 'old-staging')
            old = run('initial-old');
        if (mode !== 'old-staging' || old) {
            const pub = run('drain-staging');
            if (pub)
                phase('verification-outside-staging', () => { let raw: any = engine.openDeltaSession().synchronize(); raw.sessionId = pub.payload.sessionId; raw.generation = pub.payload.generation; if (adapter === 'order-block')
                    assertGraphEqual(adapters[adapter].consumer(raw).snapshot(), pub.payload.result);
                else
                    assertGraphEqual(raw, pub.payload); raw = undefined; });
        }
        else
            console.log(JSON.stringify({ phase: 'drain-staging', status: 'skip', reason: 'old bootstrap refused; no old+staging full comparison' }));
        consumer.dispose();
        consumer = undefined;
        old = undefined;
    }
    fixture = undefined;
    engine = undefined;
    phase('cleanup-gc-request', () => Bun.gc(true));
    await new Promise(r => setTimeout(r, 20));
    Bun.gc(true);
    console.log(JSON.stringify({ phase: 'cleanup-retained', memory: mem(), note: 'GC request is not guaranteed RSS release' }));
}
