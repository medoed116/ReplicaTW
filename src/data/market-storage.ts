import { defaultFavorites, findInstrument, instruments, timeframes } from './instruments';
import type { Instrument, Timeframe } from './instruments';
import { loadDataVersion } from './market';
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

const versionKey = '__dataVersion';

async function versionedStore(db: IDBDatabase, version: number, key?: string, history?: CachedHistory): Promise<CachedHistory | undefined> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    const candles = transaction.objectStore(store);
    let result: CachedHistory | undefined;
    const request = candles.get(versionKey);
    request.onsuccess = () => {
      if (request.result !== version) {
        candles.clear();
        candles.put(version, versionKey);
      } else if (key && !history) {
        const cached = candles.get(key);
        cached.onsuccess = () => { result = cached.result as CachedHistory | undefined; };
      }
      if (key && history && history.dataVersion === version) candles.put(history, key);
    };
    transaction.oncomplete = () => resolve(result?.dataVersion === version ? result : undefined);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

export async function clearCandleCache(): Promise<boolean> {
  try {
    const db = await openDatabase();
    if (!db) return false;
    return await new Promise<boolean>(resolve => {
      const transaction = db.transaction(store, 'readwrite');
      transaction.objectStore(store).clear();
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = transaction.onabort = () => resolve(false);
    });
  } catch {
    return false;
  }
}

export async function readHistory(key: string): Promise<CachedHistory | undefined> {
  try {
    const version = await loadDataVersion();
    const db = await openDatabase();
    return db ? await versionedStore(db, version, key) : undefined;
  } catch {
    return undefined;
  }
}

export async function saveHistory(key: string, history: CachedHistory): Promise<void> {
  try {
    const version = await loadDataVersion();
    const db = await openDatabase();
    if (db && history.dataVersion === version) await versionedStore(db, version, key, history);
  } catch {
    // Сетевой ответ уже отображён на экране.
  }
}
