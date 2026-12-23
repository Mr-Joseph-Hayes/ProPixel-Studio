import type { Kind } from './formats';
import type { FileRef } from './platform';
export type AppId = 'image-viewer' | 'video-viewer' | 'photo' | 'film' | 'sound' | 'illustrator' | 'webcam';
export interface Command {
  id: string;
  label: string;
  key?: string;
  run: () => void;
  checked?: () => boolean;
  group?: string;
}
export interface AppCtx {
  root: HTMLElement;
  bar: HTMLElement;
  id: AppId;
  pro: boolean;
  setTitle(t: string): void;
  phone: boolean;
}
export interface AppInstance {
  open?(refs: FileRef[], extra?: Record<string, unknown>): void;
  key?(e: KeyboardEvent): boolean | void;
  keyup?(e: KeyboardEvent): void;
  destroy(): void;
  commands?(): Command[];
  setPro?(p: boolean): void;
  focus?(): void;
  resize?(): void;
  busy?(): boolean;
}
export interface AppDef {
  id: AppId;
  name: string;
  art: string;
  accent: string;
  icon: string;
  blurb: string;
  accepts: Kind[];
  mount: () => Promise<{ default: (c: AppCtx) => AppInstance }>;
}
export const APPS: AppDef[] = [
  {
    id: 'image-viewer',
    name: 'Image Viewer',
    art: 'image-viewer',
    accent: '#16DADF',
    icon: 'app:image-viewer',
    blurb: 'Browse, sort, filter and present pictures',
    accepts: ['image', 'raw', 'vector'],
    mount: () => import('../apps/image-viewer'),
  },
  {
    id: 'video-viewer',
    name: 'Video Viewer',
    art: 'video-viewer',
    accent: '#4483FF',
    icon: 'app:video-viewer',
    blurb: 'Play video and sound in any format',
    accepts: ['video', 'audio'],
    mount: () => import('../apps/video-viewer'),
  },
  {
    id: 'photo',
    name: 'Image Editor',
    art: 'image-editor',
    accent: '#10C9B9',
    icon: 'app:image-editor',
    blurb: 'Develop RAW, retouch and export photos',
    accepts: ['image', 'raw', 'project', 'vector'],
    mount: () => import('../apps/photo'),
  },
  {
    id: 'film',
    name: 'Video Editor',
    art: 'video-editor',
    accent: '#A077FF',
    icon: 'app:video-editor',
    blurb: 'Cut, grade, title and export video',
    accepts: ['video', 'audio', 'image', 'raw', 'project', 'vector'],
    mount: () => import('../apps/film'),
  },
  {
    id: 'illustrator',
    name: 'Illustrator',
    art: 'illustrator',
    accent: '#FF9F26',
    icon: 'app:illustrator',
    blurb: 'Draw logos and artwork that stay sharp',
    accepts: ['vector', 'image', 'project'],
    mount: () => import('../apps/illustrator'),
  },
  {
    id: 'sound',
    name: 'Sound Studio',
    art: 'sound-studio',
    accent: '#FFCF33',
    icon: 'app:sound-studio',
    blurb: 'Record, make music and sound effects',
    accepts: ['audio', 'video', 'project'],
    mount: () => import('../apps/sound'),
  },
  {
    id: 'webcam',
    name: 'Webcam Studio',
    art: 'webcam-studio',
    accent: '#FF514C',
    icon: 'app:webcam-studio',
    blurb: 'Record your camera and screen',
    accepts: [],
    mount: () => import('../apps/webcam'),
  },
];
export const appDef = (id: AppId) => APPS.find((a) => a.id === id)!;
/** Which app a file belongs to when it is opened on its own. */
export const homeFor = (k: Kind): AppId => (k === 'video' || k === 'audio' ? 'video-viewer' : 'image-viewer');
export const PROJECT_APP: Record<string, AppId> = { ppphoto: 'photo', ppfilm: 'film', ppsound: 'sound', ppart: 'illustrator' };
