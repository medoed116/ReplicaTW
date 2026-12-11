import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { BoundedSmcWorkerClient } from '../src/trading-intelligence/workers/bounded-client';
import { createBoundedWorkerDispatcher } from '../src/trading-intelligence/workers/bounded-dispatcher';
import { workload, allAdapters } from './helpers/memory-workloads';
import { adapters } from '../src/trading-intelligence/workers/adapters';
import type { Adapter } from '../src/trading-intelligence/workers/adapters';
import { assertGraphEqual } from './helpers/memory-audit';
const memory = () => ({ ...process.memoryUsage(), lifetimeMaxRssBytes: process.resourceUsage().maxRSS * 1024 });
if (process.argv[2] !== '--child') {
    console.log(JSON.stringify({ phase: 'configuration', runtime: Bun.version, transport: 'simulated ports, actual structuredClone; NOT browser Worker RAM', rssGuard: 512 * 2 ** 20, timeoutMs: 60000 }));
    for (const adapter of allAdapters)
        for (const n of [500, 5000])
            for (const scenario of ['order-block', 'liquidity', 'ifvg', 'bpr'].includes(adapter) ? ['ordinary', 'sticky'] : ['ordinary']) {
                const info = { adapter, n, scenario };
                await new Promise<void>(resolve => {
                    const child = spawn(process.execPath, [import.meta.path, '--child', adapter, String(n), scenario]);
                    let buffer = '', stderr = '', peak = 0, reason = '';
                    child.stdout.on('data', b => { buffer += b; const lines = buffer.split('\n'); buffer = lines.pop()!; for (const line of lines)
                        console.log(JSON.stringify({ ...info, ...JSON.parse(line) })); });
                    child.stderr.on('data', b => { stderr = (stderr + b).slice(-1000); });
                    const sample = setInterval(() => { try {
                        const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1]) * 1024;
                        if (Number.isFinite(rss))
                            peak = Math.max(peak, rss);
                        if (rss > 512 * 2 ** 20) {
                            reason = '512MiB process guard';
                            child.kill('SIGKILL');
                        }
                    }
                    catch { } }, 5);
                    const timer = setTimeout(() => { reason = '60s process guard'; child.kill('SIGKILL'); }, 60000);
                    child.on('close', (code, signal) => { clearInterval(sample); clearTimeout(timer); console.log(JSON.stringify({ ...info, phase: 'process', status: code === 0 ? 'ok' : 'incomplete', code, signal, sampledPeakRssBytes: peak, ...(code ? { reason: reason || stderr } : {}) })); resolve(); });
                });
            }
}
else {
    const adapter = process.argv[3] as Adapter, n = Number(process.argv[4]), scenario = process.argv[5];
    const phase = async <T>(name: string, run: () => T | Promise<T>) => { const before = memory(), start = performance.now(), v = await run(); console.log(JSON.stringify({ phase: name, elapsedMs: performance.now() - start, before, after: memory() })); return v; };
    class Port extends EventTarget {
        d = createBoundedWorkerDispatcher();
        postMessage(r: any) { const response = structuredClone(this.d.dispatch(structuredClone(r))); queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: response }))); }
        terminate() { this.d.close(); }
    }
    Bun.gc(true);
    console.log(JSON.stringify({ phase: 'baseline', memory: memory() }));
    let fixture: any = await phase('input', () => workload(adapter, n + 11, scenario));
    let client: any = new BoundedSmcWorkerClient(new Port(), 15000, adapter);
    try {
        await phase('initial-sync-apply-commit', () => client.request({ kind: 'init', input: { ...fixture.input, bars: fixture.input.bars.slice(0, n) }, ...fixture.command }));
        console.log(JSON.stringify({ phase: 'sync-totals', ...client.lastSync }));
        for (const [from, to] of [[n, n + 1], [n + 1, n + 11]])
            await phase('append' + (to - from), () => client.request({ kind: 'append', bars: fixture.input.bars.slice(from, to), asOf: fixture.input.asOf }));
        let result: any = await phase('public-snapshot', () => client.snapshot());
        await phase('verification-extra-graph', () => assertGraphEqual(result, adapters[adapter].create(fixture.input, fixture.command).snapshot()));
        result = undefined;
        await phase('resync-old-plus-staging', () => client.request({ kind: 'resync' }));
        await phase('reset-old-plus-staging', () => client.request({ kind: 'reset', input: { ...fixture.input, bars: fixture.input.bars.slice(0, 20) }, ...fixture.command }));
        await phase('dispose', () => client.request({ kind: 'dispose' }));
    }
    catch (e) {
        const refusal = /LIMIT|SYNC_BUDGET/.test(String(e));
        console.log(JSON.stringify({ phase: 'refusal', status: refusal ? 'budget-refusal' : 'error', reason: String(e) }));
        if (!refusal)
            process.exitCode = 1;
    }
    finally {
        client.terminate();
        console.log(JSON.stringify({ phase: 'cleanup-diagnostics', ...client.diagnostics }));
        client = undefined;
        fixture = undefined;
    }
    await phase('cleanup-gc-request', () => Bun.gc(true));
    await new Promise(r => setTimeout(r, 20));
    Bun.gc(true);
    console.log(JSON.stringify({ phase: 'cleanup-retained', memory: memory(), note: 'GC request does not guarantee RSS release' }));
}
