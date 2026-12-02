import { parseMagnetMode } from '../drawings/model';
import type { DrawingDocument, MagnetMode } from '../drawings/model';

const magnetKey = 'replicatw.drawings.magnet';

export function readMagnetMode(): MagnetMode {
  try {
    return parseMagnetMode(localStorage.getItem(magnetKey));
  } catch {
    return 'off';
  }
}

export function saveMagnetMode(mode: MagnetMode): void {
  try {
    localStorage.setItem(magnetKey, mode);
  } catch {
    // При недоступном хранилище настройка остаётся в памяти.
  }
}

const store = 'by-ticker';
let database: Promise<IDBDatabase | undefined> | undefined;

function open(): Promise<IDBDatabase | undefined> {
  database ??= new Promise<IDBDatabase | undefined>(resolve => {
    const request = indexedDB.open('replicatw.drawings', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(undefined);
  }).catch(() => undefined);
  return database;
}

export async function readDrawings(ticker: string): Promise<DrawingDocument | undefined> {
  const connection = await open();
  if (!connection) return undefined;
  return new Promise<DrawingDocument | undefined>(resolve => {
    const request = connection.transaction(store, 'readonly').objectStore(store).get(ticker);
    request.onsuccess = () => {
      const document = request.result as DrawingDocument | undefined;
      resolve(document && Array.isArray(document.lines) && Array.isArray(document.undo) && Array.isArray(document.redo)
        ? document : undefined);
    };
    request.onerror = () => resolve(undefined);
  }).catch(() => undefined);
}

export async function saveDrawings(ticker: string, document: DrawingDocument): Promise<boolean> {
  const connection = await open();
  if (!connection) return false;
  return new Promise<boolean>(resolve => {
    const write = connection.transaction(store, 'readwrite');
    write.objectStore(store).put(document, ticker);
    write.oncomplete = () => resolve(true);
    write.onabort = write.onerror = () => resolve(false);
  }).catch(() => false);
}

export async function exportDrawings(): Promise<Record<string, DrawingDocument>> {
  const db = await open();
  if (!db) throw new Error('Хранилище рисунков недоступно');
  return new Promise((resolve, reject) => {
    const result: Record<string, DrawingDocument> = {};
    const request = db.transaction(store).objectStore(store).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve(result);
      result[String(cursor.key)] = cursor.value as DrawingDocument;
      cursor.continue();
    };
    request.onerror = () => reject(new Error('Не удалось прочитать рисунки'));
  });
}

export async function replaceDrawings(documents: Record<string, DrawingDocument>): Promise<void> {
  const db = await open();
  if (!db) throw new Error('Хранилище рисунков недоступно');
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    const target = transaction.objectStore(store);
    target.clear();
    for (const [ticker, document] of Object.entries(documents)) target.put(document, ticker);
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(new Error('Не удалось сохранить рисунки'));
  });
}
