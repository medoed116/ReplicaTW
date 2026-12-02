import type { DrawingDocument } from '../drawings/model';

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
