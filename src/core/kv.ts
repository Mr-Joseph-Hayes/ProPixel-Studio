/** Small key-value store in IndexedDB for projects, edits and presets. Blobs are allowed. */
import { toast } from './ui';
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
// Safari can refuse to store files, in private windows for one. They then go in as plain bytes and come back as files.
type Packed = { __file: ArrayBuffer; type: string; name?: string; at?: number };
const plain = (v: unknown): v is Record<string, unknown> => !!v && Object.getPrototypeOf(v) === Object.prototype;
async function pack(v: unknown, room: { left: number }): Promise<unknown> {
  if (v instanceof Blob) {
    if ((room.left -= v.size) < 0) throw new Error('Too large to keep on this device.');
    const f = v instanceof File ? { name: v.name, at: v.lastModified } : {};
    return { __file: await v.arrayBuffer(), type: v.type, ...f } satisfies Packed;
  }
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (const x of v) out.push(await pack(x, room));
    return out;
  }
  if (!plain(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = await pack(x, room);
  return out;
}
function unpack(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(unpack);
  if (!plain(v)) return v;
  if (v.__file instanceof ArrayBuffer) {
    const p = v as Packed;
    return p.name === undefined ? new Blob([p.__file], { type: p.type }) : new File([p.__file], p.name, { type: p.type, lastModified: p.at });
  }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)]));
}
const put = (k: string, v: unknown) => run<void>('readwrite', (s) => s.put(v, k));
let warned = false;
export const kv = {
  get: async <T>(k: string) => unpack(await run<unknown>('readonly', (s) => s.get(k))) as T | undefined,
  set: (k: string, v: unknown): Promise<void> =>
    put(k, v).catch(async (e) => {
      if (e?.name !== 'UnknownError' && e?.name !== 'DataCloneError') throw e;
      await put(k, await pack(v, { left: 300e6 }));
    }),
  /** Automatic saving: says so once when it does not work, so nobody relies on it. */
  keep: (k: string, v: unknown): Promise<void> =>
    kv.set(k, v).catch((e) => {
      console.warn('Automatic saving failed', e);
      if (!warned) toast('Automatic saving is not working on this device. Save your project yourself.', { kind: 'bad', ms: 8000 });
      warned = true;
    }),
  del: (k: string) => run<void>('readwrite', (s) => s.delete(k)),
  all: async <T>(prefix: string): Promise<[string, T][]> => {
    const r = IDBKeyRange.bound(prefix, prefix + '\uffff');
    const [k, v] = await Promise.all([run<string[]>('readonly', (s) => s.getAllKeys(r)), run<T[]>('readonly', (s) => s.getAll(r))]);
    return k.map((x, i) => [x, unpack(v[i]) as T]);
  },
};
