import type { Kind } from './formats';
import type { FileRef } from './platform';
export type AppId = 'image-viewer' | 'video-viewer' | 'photo' | 'film' | 'sound' | 'illustrator' | 'webcam';
export interface Command { id: string; label: string; key?: string; run: () => void; checked?: () => boolean; group?: string }
export interface AppCtx { root: HTMLElement; bar: HTMLElement; id: AppId; pro: boolean; setTitle(t: string): void; phone: boolean }
export interface AppInstance { open?(refs: FileRef[], extra?: Record<string, unknown>): void; key?(e: KeyboardEvent): boolean | void; keyup?(e: KeyboardEvent): void; destroy(): void; commands?(): Command[]; setPro?(p: boolean): void; focus?(): void; resize?(): void; busy?(): boolean }
export interface AppDef { id: AppId; name: string; icon: string; blurb: string; accepts: Kind[]; mount: () => Promise<{ default: (c: AppCtx) => AppInstance }> }
export const APPS: AppDef[] = [
  { id: 'image-viewer', name: 'Image Viewer', icon: 'image', blurb: 'Browse, sort, filter and present pictures', accepts: ['image', 'raw', 'vector'], mount: () => import('../apps/image-viewer') },
  { id: 'video-viewer', name: 'Video Viewer', icon: 'monitor-play', blurb: 'Play video and sound in any format', accepts: ['video', 'audio'], mount: () => import('../apps/video-viewer') },
  { id: 'photo', name: 'Photo Studio', icon: 'aperture', blurb: 'Develop RAW, retouch and export photos', accepts: ['image', 'raw', 'project', 'vector'], mount: () => import('../apps/photo') },
  { id: 'film', name: 'Film Studio', icon: 'clapperboard', blurb: 'Cut, grade, title and export video', accepts: ['video', 'audio', 'image', 'raw', 'project', 'vector'], mount: () => import('../apps/film') },
  { id: 'sound', name: 'Sound Studio', icon: 'audio-lines', blurb: 'Record, make music and sound effects', accepts: ['audio', 'video', 'project'], mount: () => import('../apps/sound') },
  { id: 'illustrator', name: 'Illustrator', icon: 'pen-tool', blurb: 'Draw logos and artwork that stay sharp', accepts: ['vector', 'image', 'project'], mount: () => import('../apps/illustrator') },
  { id: 'webcam', name: 'Webcam Studio', icon: 'webcam', blurb: 'Record your camera and screen', accepts: [], mount: () => import('../apps/webcam') },
];
export const appDef = (id: AppId) => APPS.find((a) => a.id === id)!;
/** Which app a file belongs to when it is opened on its own. */
export const homeFor = (k: Kind): AppId => (k === 'video' || k === 'audio' ? 'video-viewer' : 'image-viewer');
export const PROJECT_APP: Record<string, AppId> = { ppphoto: 'photo', ppfilm: 'film', ppsound: 'sound', ppart: 'illustrator' };
