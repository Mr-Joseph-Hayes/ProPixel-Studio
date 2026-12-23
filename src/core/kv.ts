/** Small key-value store in IndexedDB for projects, edits and presets. Blobs are allowed. */
let db: Promise<IDBDatabase> | null = null;
const open = () =>
  (db ??= new Promise((res, rej) => {
    const q = indexedDB.open('propixel', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('kv');
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  }));
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await open();
  return new Promise((res, rej) => {
    const q = f(d.transaction('kv', mode).objectStore('kv'));
    q.onsuccess = () => res(q.result as T);
    q.onerror = () => rej(q.error);
  });
}
export const kv = {
  get: <T>(k: string) => run<T | undefined>('readonly', (s) => s.get(k)),
  set: (k: string, v: unknown) => run<void>('readwrite', (s) => s.put(v, k)),
  del: (k: string) => run<void>('readwrite', (s) => s.delete(k)),
  all: async <T>(prefix: string): Promise<[string, T][]> => {
    const r = IDBKeyRange.bound(prefix, prefix + '\uffff');
    const [k, v] = await Promise.all([run<string[]>('readonly', (s) => s.getAllKeys(r)), run<T[]>('readonly', (s) => s.getAll(r))]);
    return k.map((x, i) => [x, v[i]]);
  },
};
