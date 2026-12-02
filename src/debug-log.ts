export interface DebugEntry {
  kind: 'error' | 'network';
  message: string;
  time: Date;
}

export const debugEntryLimit = 50;

const entries: DebugEntry[] = [];
const listeners = new Set<(entry: DebugEntry) => void>();

export function getDebugEntries(): readonly DebugEntry[] {
  return entries;
}

export function onDebugEntry(listener: (entry: DebugEntry) => void): void {
  listeners.add(listener);
}

export function recordDebugEntry(kind: DebugEntry['kind'], message: string): void {
  const entry = { kind, message, time: new Date() };
  entries.unshift(entry);
  if (entries.length > debugEntryLimit) entries.pop();

  for (const listener of listeners) listener(entry);
}
