import { defaultFavorites, findInstrument, instruments, timeframes } from './instruments';
import type { Instrument, Timeframe } from './instruments';
import type { MarketPage } from './market';

const preferencesKey = 'replicatw.market.preferences';
const store = 'candles';

export interface Preferences {
  ticker: Instrument['ticker'];
  timeframe: Timeframe;
  favorites: Instrument['ticker'][];
}

export interface CachedHistory extends MarketPage {
  nextPage: number;
}

export function readPreferences(): Preferences {
  const defaults: Preferences = { ticker: instruments[0].ticker, timeframe: '1h', favorites: [...defaultFavorites] };

  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey) ?? 'null') as Partial<Preferences> | null;
    if (!saved) return defaults;
    return {
      ticker: findInstrument(saved.ticker)?.ticker ?? defaults.ticker,
      timeframe: saved.timeframe && timeframes.includes(saved.timeframe) ? saved.timeframe : defaults.timeframe,
      favorites: Array.isArray(saved.favorites)
        ? [...new Set(saved.favorites.filter(ticker => findInstrument(ticker)))]
        : defaults.favorites,
    };
  } catch {
    return defaults;
  }
}

export function savePreferences(preferences: Preferences): void {
  try {
    localStorage.setItem(preferencesKey, JSON.stringify(preferences));
  } catch {
    // Экран доступен и при выключенном локальном хранилище.
  }
}

let database: Promise<IDBDatabase | undefined> | undefined;
function openDatabase(): Promise<IDBDatabase | undefined> {
  database ??= new Promise<IDBDatabase | undefined>(resolve => {
    const request = indexedDB.open('replicatw.market', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(undefined);
  }).catch(() => undefined);
  return database;
}

export async function readHistory(key: string): Promise<CachedHistory | undefined> {
  try {
    const db = await openDatabase();
    if (!db) return undefined;
    return await new Promise<CachedHistory | undefined>(resolve => {
      const request = db.transaction(store, 'readonly').objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result as CachedHistory | undefined);
      request.onerror = () => resolve(undefined);
    });
  } catch {
    return undefined;
  }
}

export async function saveHistory(key: string, history: CachedHistory): Promise<void> {
  try {
    const db = await openDatabase();
    db?.transaction(store, 'readwrite').objectStore(store).put(history, key);
  } catch {
    // Сетевой ответ уже отображён на экране.
  }
}
