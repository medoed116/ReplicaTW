import { priceAction, priceActionParameters } from './patterns';
import type { PatternKind, PriceActionOptions, PriceActionSignal } from './patterns';
import { validateInput } from '../smc/contracts';
import type { SmcInput } from '../smc/contracts';
/** Защитные пределы нового PA-адаптера, не изменение бюджетов SMC Workers. */
export const priceActionLimits = { bars: 5000, signals: 12000, estimatedBytes: 2 * 1024 * 1024, timeoutMs: 15000 } as const;
export interface PaJob {
    kind: PatternKind;
    options: PriceActionOptions;
    direction: 'all' | 'bullish' | 'bearish';
}
export interface PaRequest {
    requestId: number;
    input: SmcInput;
    jobs: PaJob[];
}
export type PaResponse = {
    requestId: number;
    ok: true;
    signals: PriceActionSignal[];
    processedBars: number;
} | {
    requestId: number;
    ok: false;
    error: string;
};
export function preflightPriceAction(input: SmcInput, jobs: PaJob[]) {
    if (input.bars.length > priceActionLimits.bars)
        throw new RangeError(`Price Action: лимит ${priceActionLimits.bars} свечей; уменьшите историю`);
    validateInput(input);
    if (jobs.length > 7 || new Set(jobs.map(j => j.kind)).size !== jobs.length)
        throw new RangeError('Invalid PA jobs');
    for (const job of jobs) {
        priceActionParameters({ ...job.options, patterns: [job.kind] }, input.tickSize);
        if (!['all', 'bullish', 'bearish'].includes(job.direction))
            throw new RangeError('Invalid PA direction');
    }
}
export function calculatePriceAction(request: PaRequest): PaResponse {
    try {
        preflightPriceAction(request.input, request.jobs);
        const signals: PriceActionSignal[] = [];
        let processedBars = 0, estimatedBytes = 0;
        for (const job of request.jobs) {
            const result = priceAction(request.input, { ...job.options, patterns: [job.kind] });
            processedBars = result.processedBars;
            for (const signal of result.signals) {
                if (job.direction !== 'all' && signal.direction !== job.direction)
                    continue;
                // Консервативная оценка без монолитной JSON-сериализации, включая вложенные ссылки.
                estimatedBytes += 1200 + 3 * (signal.id.length + (signal.levelId?.length ?? 0) + (signal.context.support?.id.length ?? 0) + (signal.context.resistance?.id.length ?? 0) + (signal.context.structureEvent?.id.length ?? 0));
                if (signals.length >= priceActionLimits.signals || estimatedBytes > priceActionLimits.estimatedBytes)
                    throw new RangeError('Price Action: отказ по бюджету результата; уменьшите историю или число паттернов');
                signals.push(signal);
            }
        }
        signals.sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind) || a.direction.localeCompare(b.direction));
        return { requestId: request.requestId, ok: true, signals, processedBars };
    }
    catch (error) {
        return { requestId: request.requestId, ok: false, error: String(error) };
    }
}
