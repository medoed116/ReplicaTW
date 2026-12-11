import { adapterLimits } from './adapters';
import type { Adapter } from './adapters';
/** Проверка длины до structuredClone: содержимое oversized массива не читается. */
export function preflightInputLimits(adapter: Adapter, command: any): void {
    if (!command || typeof command !== 'object' || Array.isArray(command))
        throw new Error('Invalid worker command');
    const limits = adapterLimits[adapter];
    const length = (bars: unknown, max: number) => {
        if (!Array.isArray(bars) || !Number.isSafeInteger(bars.length) || bars.length > max)
            throw new Error('LIMIT: pilot input before clone');
    };
    if (['init', 'reset', 'updateSnapshot'].includes(command.kind))
        length(command.input?.bars, limits.history);
    if (command.kind === 'append')
        length(command.bars, limits.packet);
}
