import type { Develop } from './engine';
import { kv } from './kv';
import { bus, FileRef } from './platform';
export interface Mark {
  stars: number;
  flag: -1 | 0 | 1;
  label?: string;
}
const marks = new Map<string, Mark>(),
  devs = new Map<string, Partial<Develop>>();
const none: Mark = { stars: 0, flag: 0 };
export const libraryReady = Promise.all([
  kv.all<Mark>('mark:').then((l) => l.forEach(([k, v]) => marks.set(k.slice(5), v))),
  kv.all<Partial<Develop>>('dev:').then((l) => l.forEach(([k, v]) => devs.set(k.slice(4), v))),
]).catch(() => {});
export const markOf = (r: FileRef) => marks.get(r.id) ?? none;
export function setMark(r: FileRef, m: Partial<Mark>) {
  const v = { ...markOf(r), ...m };
  marks.set(r.id, v);
  if (r.path) void kv.set('mark:' + r.id, v);
  bus.emit('mark', { id: r.id, v });
}
export const devOf = (r: FileRef) => devs.get(r.id);
/** Edits are stored beside the library, never written into the original file. */
export function setDev(r: FileRef, d: Partial<Develop> | null) {
  if (d) devs.set(r.id, d);
  else devs.delete(r.id);
  if (r.path) void (d ? kv.set('dev:' + r.id, d) : kv.del('dev:' + r.id));
  bus.emit('dev', { id: r.id, d });
}
bus.on('mark', (m) => marks.set(m.id, m.v));
bus.on('dev', (m) => (m.d ? devs.set(m.id, m.d) : devs.delete(m.id)));
