import { ext, kindOf, Kind } from './formats';

export interface FileRef {
  id: string;
  name: string;
  kind: Kind;
  size: number;
  mtime: number;
  path?: string;
  file?: Blob;
}
export interface Filter {
  name: string;
  extensions: string[];
}
interface Desktop {
  call(name: string, ...a: unknown[]): Promise<any>;
  on(name: string, fn: (d: any) => void): () => void;
  pathOf(f: File): string;
  platform: string;
}
export const desktop = (window as unknown as { desktop?: Desktop }).desktop;
export const isDesktop = !!desktop;
interface CapWindow {
  Capacitor?: { isNativePlatform(): boolean; getPlatform(): string };
}
/** The Android and iPhone apps, as opposed to a phone browser. */
export const isNative = !!(window as unknown as CapWindow).Capacitor?.isNativePlatform();
export const isPhone = isNative || (!desktop && matchMedia('(pointer: coarse)').matches);
export const isMac = desktop ? desktop.platform === 'darwin' : /Mac/.test(navigator.platform);
export const modKey = isMac ? '⌘' : 'Ctrl';

let n = 0;
export const uid = (p = 'i') => p + Date.now().toString(36) + (n++).toString(36);
type Desc = { path: string; name: string; size: number; mtime: number; dir: boolean };
export const refFromDesc = (d: Desc): FileRef => ({ id: d.path, name: d.name, path: d.path, size: d.size, mtime: d.mtime, kind: kindOf(d.name) });
export const refFromBlob = (b: Blob, name: string): FileRef => ({ id: uid('m'), name, file: b, size: b.size, mtime: Date.now(), kind: kindOf(name) });
export async function refFromPath(p: string): Promise<FileRef> {
  return refFromDesc(await desktop!.call('stat', p));
}

const urls = new Map<string, string>();
/** A URL the browser engine can play or fetch, with seeking support. */
export function urlOf(r: FileRef): string {
  if (r.path) return 'ppfile://local/' + encodeURIComponent(r.path) + '?v=' + Math.round(r.mtime);
  let u = urls.get(r.id);
  if (!u) {
    u = URL.createObjectURL(r.file!);
    urls.set(r.id, u);
  }
  return u;
}
export function streamUrl(r: FileRef, o: { t?: number; audio?: number; height?: number; vcopy?: boolean; audioOnly?: boolean } = {}): string {
  const q = new URLSearchParams({ path: r.path!, t: String(o.t ?? 0), a: String(o.audio ?? 0), h: String(o.height ?? 0) });
  if (o.vcopy) q.set('vcopy', '1');
  if (o.audioOnly) q.set('audio', '1');
  return 'ppfile://stream/?' + q;
}
export async function bytesOf(r: FileRef): Promise<ArrayBuffer> {
  return r.path ? desktop!.call('read', r.path) : r.file!.arrayBuffer();
}
export async function textOf(r: FileRef): Promise<string> {
  return new TextDecoder().decode(await bytesOf(r));
}

export async function pickFiles(o: { filters?: Filter[]; multi?: boolean; title?: string } = {}): Promise<FileRef[]> {
  if (desktop) return (await desktop.call('pick-files', o)).map(refFromDesc);
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.multiple = o.multi !== false;
    const f = o.filters?.[0];
    if (f && !f.extensions.includes('*') && !isPhone) i.accept = f.extensions.map((e) => '.' + e).join(',');
    else if (f && isPhone)
      i.accept =
        /sound/i.test(f.name) && !/video/i.test(f.name)
          ? 'audio/*'
          : /^video$/i.test(f.name)
            ? 'video/*'
            : /picture/i.test(f.name) && !/video/i.test(f.name)
              ? 'image/*'
              : '';
    i.onchange = () => res([...(i.files ?? [])].map((x) => ({ ...refFromBlob(x, x.name), mtime: x.lastModified })));
    i.oncancel = () => res([]);
    i.click();
  });
}
export async function pickFolder(title?: string): Promise<{ path: string; name: string } | null> {
  if (!desktop) return null;
  const r = await desktop.call('pick-files', { folder: true, title });
  return r[0] ?? null;
}
export async function listFolder(dir: string, deep = false): Promise<FileRef[]> {
  const l: Desc[] = await desktop!.call('list-dir', dir, deep);
  return l.filter((d) => !d.dir).map(refFromDesc);
}
export async function siblings(r: FileRef, kinds: Kind[]): Promise<FileRef[]> {
  if (!r.path) return [r];
  const dir = r.path.replace(/[\\/][^\\/]*$/, '') || '/';
  try {
    const all = (await listFolder(dir)).filter((f) => kinds.includes(f.kind));
    return all.length ? all.sort((a, b) => byName(a, b)) : [r];
  } catch {
    return [r];
  }
}
const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const byName = (a: FileRef, b: FileRef) => coll.compare(a.name, b.name);

/** Saves through the system dialog on desktop, the share sheet on phones and a download elsewhere. */
export async function saveAs(name: string, data: Blob | string, filters?: Filter[]): Promise<FileRef | null> {
  const blob = typeof data === 'string' ? new Blob([data], { type: 'text/plain' }) : data;
  if (desktop) {
    const p = await desktop.call('pick-save', { name, filters: filters ?? [{ name: ext(name).toUpperCase(), extensions: [ext(name)] }] });
    if (!p) return null;
    return refFromDesc(await desktop.call('write', p, await blob.arrayBuffer()));
  }
  if (isNative) {
    const [{ saveOnPhone }, { toast }] = await Promise.all([import('./phone'), import('./ui')]);
    const { where } = await saveOnPhone(name, blob);
    toast(`Saved to ${where}.`, { kind: 'ok' });
    return refFromBlob(blob, name);
  }
  const f = new File([blob], name, { type: blob.type });
  if (isPhone && navigator.canShare?.({ files: [f] })) {
    try {
      await navigator.share({ files: [f] });
      return refFromBlob(f, name);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return refFromBlob(blob, name);
}
export async function pickSavePath(name: string, filters?: Filter[]): Promise<string | null> {
  return desktop!.call('pick-save', { name, filters: filters ?? [{ name: ext(name).toUpperCase(), extensions: [ext(name)] }] });
}
export async function writePath(p: string, data: Blob | string): Promise<FileRef> {
  return refFromDesc(await desktop!.call('write', p, typeof data === 'string' ? data : await data.arrayBuffer()));
}

export interface Probe {
  format: { duration?: string; bit_rate?: string; format_long_name?: string; tags?: Record<string, string> };
  streams: any[];
  chapters?: { start_time: string; end_time: string; tags?: { title?: string } }[];
}
export const probe = (r: FileRef): Promise<Probe> => desktop!.call('probe', r.path);
export async function ffmpeg(args: string[], onTime?: (s: number) => void, signal?: AbortSignal): Promise<string> {
  const id = uid('j');
  const off = desktop!.on('job-progress', (d) => {
    if (d.id === id) onTime?.(d.seconds);
  });
  const stop = () => desktop!.call('job-cancel', id);
  signal?.addEventListener('abort', stop);
  try {
    return await desktop!.call('ffmpeg', id, args);
  } catch (e) {
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    throw clean(e);
  } finally {
    off();
    signal?.removeEventListener('abort', stop);
  }
}
export async function ffmpegBytes(args: string[]): Promise<ArrayBuffer> {
  try {
    return await desktop!.call('ffmpeg-pipe', args);
  } catch (e) {
    throw clean(e);
  }
}
/** Where a new recording or processed file goes: the ProPixel folder in Music, Videos or Pictures. */
export const keepPath = (kind: 'music' | 'videos' | 'pictures', name: string): Promise<string> => desktop!.call('keep', kind, name);
export class Encoder {
  id = uid('e');
  static async start(args: string[]) {
    const e = new Encoder();
    await desktop!.call('encode-start', e.id, args);
    return e;
  }
  write(b: ArrayBuffer | ArrayBufferLike) {
    return desktop!.call('encode-write', this.id, b).catch((e) => {
      throw clean(e);
    });
  }
  end() {
    return desktop!.call('encode-end', this.id).catch((e) => {
      throw clean(e);
    });
  }
  cancel() {
    return desktop!.call('job-cancel', this.id);
  }
}
/** Electron wraps errors from the main process; keep only the useful part. */
export function clean(e: unknown): Error {
  return new Error(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ''));
}
export interface CodecInfo {
  type: string;
  id: string;
  name: string;
}
let codecs: Promise<{ encoders: CodecInfo[]; decoders: CodecInfo[] }> | null = null;
export const codecList = (): Promise<{ encoders: CodecInfo[]; decoders: CodecInfo[] }> =>
  (codecs ??= desktop ? desktop.call('codecs') : Promise.resolve({ encoders: [], decoders: [] }));

// ---------- Settings, kept on this device and shared between windows ----------
const chan = new BroadcastChannel('propixel');
type Msg = { t: string; [k: string]: any };
const subs = new Map<string, Set<(m: any) => void>>();
chan.onmessage = (e: MessageEvent<Msg>) => subs.get(e.data.t)?.forEach((f) => f(e.data));
export const bus = {
  send(t: string, m: object = {}) {
    chan.postMessage({ ...m, t });
  },
  /** Delivers to every window, this one included. */
  emit(t: string, m: object = {}) {
    const x = { ...m, t };
    chan.postMessage(x);
    subs.get(t)?.forEach((f) => f(x));
  },
  on(t: string, f: (m: any) => void) {
    if (!subs.has(t)) subs.set(t, new Set());
    subs.get(t)!.add(f);
    return () => {
      subs.get(t)!.delete(f);
    };
  },
};
export function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem('pp.' + key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function store(key: string, v: unknown) {
  try {
    localStorage.setItem('pp.' + key, JSON.stringify(v));
  } catch {
    /* storage full */
  }
  bus.emit('setting', { key, v });
}
export const onSetting = (key: string, f: (v: any) => void) =>
  bus.on('setting', (m) => {
    if (m.key === key) f(m.v);
  });
