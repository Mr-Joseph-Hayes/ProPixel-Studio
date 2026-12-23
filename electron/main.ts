import { app, BrowserWindow, ipcMain, protocol, screen, dialog, shell, session, desktopCapturer, Menu, powerSaveBlocker } from 'electron';
import { spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import { register, unregister } from './defaults';

const DEV_URL = process.env.PROPIXEL_DEV_URL;
const ROOT = path.join(__dirname, '..');
const EXE = process.platform === 'win32' ? '.exe' : '';

// Portable builds keep their settings beside the program, so a USB stick carries everything.
// The zip versions do the same once a folder named "ProPixel Data" exists there.
const beside = process.env.APPIMAGE ? path.dirname(process.env.APPIMAGE) : path.dirname(process.execPath);
const portableDir =
  process.env.PORTABLE_EXECUTABLE_DIR ||
  process.env.PROPIXEL_DATA_DIR ||
  (app.isPackaged && fs.existsSync(path.join(beside, 'ProPixel Data')) ? beside : '');
if (portableDir) {
  const dir = process.env.PROPIXEL_DATA_DIR || path.join(portableDir, 'ProPixel Data');
  try {
    fs.mkdirSync(dir, { recursive: true });
    app.setPath('userData', dir);
  } catch {
    /* read-only media: use the default */
  }
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'propixel', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true } },
  { scheme: 'ppfile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,PlatformHEVCEncoderSupport');
app.commandLine.appendSwitch('enable-unsafe-swiftshader'); // Draws in software when there is no usable graphics card
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function tool(name: 'ffmpeg' | 'ffprobe'): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'bin', name + EXE);
  return name === 'ffmpeg'
    ? path.join(ROOT, 'node_modules/ffmpeg-static/ffmpeg' + EXE)
    : path.join(ROOT, 'node_modules/ffprobe-static/bin', process.platform, process.arch, 'ffprobe' + EXE);
}

// ---------- File access ----------
// The interface may only read what the person opened: the files themselves and the folders around them.
const allowed = new Set<string>();
const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
function allow(p: string) {
  allowed.add(norm(p));
}
function allowWithFolder(p: string) {
  allow(p);
  allow(path.dirname(p));
}
function isAllowed(p: string): boolean {
  const n = norm(p);
  if (allowed.has(n)) return true;
  let d = path.dirname(n);
  for (;;) {
    if (allowed.has(d)) return true;
    const up = path.dirname(d);
    if (up === d) return false;
    d = up;
  }
}
function need(p: string): string {
  if (!isAllowed(p)) throw new Error('Not opened in ProPixel: ' + p);
  return p;
}

const grantsFile = () => path.join(app.getPath('userData'), 'recent-folders.json');
async function saveGrants() {
  try {
    await fsp.writeFile(grantsFile(), JSON.stringify([...allowed].slice(-400)));
  } catch {
    /* best effort */
  }
}
function loadGrants() {
  try {
    for (const p of JSON.parse(fs.readFileSync(grantsFile(), 'utf8'))) allowed.add(p);
  } catch {
    /* first run */
  }
}

const MIME: Record<string, string> = {
  html: 'text/html',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  wasm: 'application/wasm',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  woff: 'font/woff',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
};
const mime = (p: string) => MIME[path.extname(p).slice(1).toLowerCase()] || 'application/octet-stream';

async function serveFile(file: string, req: Request): Promise<Response> {
  const st = await fsp.stat(file);
  const headers: Record<string, string> = {
    'Content-Type': mime(file),
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  };
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (range && st.size > 0) {
    let start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
    let end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
    if (end < start) end = start;
    headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
    headers['Content-Length'] = String(end - start + 1);
    return new Response(toWeb(fs.createReadStream(file, { start, end })), { status: 206, headers });
  }
  headers['Content-Length'] = String(st.size);
  return new Response(toWeb(fs.createReadStream(file)), { status: 200, headers });
}
function toWeb(s: Readable): ReadableStream {
  s.on('error', () => {
    /* the reader went away */
  });
  return Readable.toWeb(s) as unknown as ReadableStream;
}

/** Live conversion for formats the built-in player cannot decode. */
function serveStream(u: URL): Response {
  const file = need(u.searchParams.get('path')!);
  const at = Number(u.searchParams.get('t') || 0);
  const audio = Number(u.searchParams.get('a') || 0);
  const height = Number(u.searchParams.get('h') || 0);
  const copyVideo = u.searchParams.get('vcopy') === '1';
  const audioOnly = u.searchParams.get('audio') === '1';
  const args = ['-hide_banner', '-loglevel', 'error', '-ss', String(at), '-i', file];
  if (audioOnly) args.push('-vn', '-map', `0:a:${audio}?`, '-c:a', 'libopus', '-b:a', '256k', '-ac', '2', '-f', 'webm');
  else {
    args.push('-map', '0:v:0', '-map', `0:a:${audio}?`);
    if (copyVideo) args.push('-c:v', 'copy');
    else
      args.push(
        '-vf',
        `scale=-2:'min(${height || 1080},ih)',format=yuv420p`,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-tune',
        'zerolatency',
        '-crf',
        '18',
        '-g',
        '48',
      );
    args.push('-c:a', 'aac', '-b:a', '256k', '-ac', '2', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4');
  }
  args.push('pipe:1');
  const p = spawn(tool('ffmpeg'), args, { windowsHide: true });
  track(p);
  p.stderr.resume();
  p.stdout.on('close', () => p.kill('SIGKILL'));
  return new Response(toWeb(p.stdout), {
    headers: { 'Content-Type': audioOnly ? 'audio/webm' : 'video/mp4', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
  });
}

const children = new Set<ChildProcess>();
function track(p: ChildProcess) {
  children.add(p);
  p.on('close', () => children.delete(p));
  p.on('error', () => children.delete(p));
}

function registerProtocols() {
  protocol.handle('propixel', async (req) => {
    const u = new URL(req.url);
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
    const base = path.join(ROOT, 'dist');
    const file = path.normalize(path.join(base, rel));
    if (!file.startsWith(base)) return new Response('Forbidden', { status: 403 });
    try {
      return await serveFile(file, req);
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
  protocol.handle('ppfile', async (req) => {
    const u = new URL(req.url);
    try {
      if (u.host === 'stream') return serveStream(u);
      return await serveFile(need(decodeURIComponent(u.pathname.slice(1))), req);
    } catch (e) {
      return new Response(String((e as Error).message), { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
  });
}

// ---------- Windows ----------
/** Automated tests describe a monitor arrangement here, so multi-monitor behaviour can be checked on one virtual screen. */
const FAKE: Electron.Display[] | null = process.env.PROPIXEL_TEST_DISPLAYS ? JSON.parse(process.env.PROPIXEL_TEST_DISPLAYS) : null;
const allDisplays = () => FAKE ?? screen.getAllDisplays();
const mainDisplay = () => FAKE?.[0] ?? screen.getPrimaryDisplay();
interface WinInfo {
  win: BrowserWindow;
  role: string;
  displayId?: number;
  apps: string[];
  ready: boolean;
  queue: [string, unknown][];
}
const windows = new Map<number, WinInfo>();
let pendingOpen: string[] = [];

function openWindow(
  role: string,
  query: Record<string, string>,
  opts: Electron.BrowserWindowConstructorOptions,
  extra: Partial<WinInfo> = {},
): BrowserWindow {
  const win = new BrowserWindow({
    backgroundColor: '#040506',
    show: false,
    title: 'ProPixel Studio',
    minWidth: 720,
    minHeight: 480,
    icon: path.join(ROOT, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 14, y: 13 } }
      : { titleBarOverlay: { color: '#16181b', symbolColor: '#aab1b6', height: 38 } }),
    ...opts,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  const id = win.id;
  windows.set(id, { win, role, apps: [], ready: false, queue: [], ...extra });
  win.on('closed', () => {
    windows.delete(id);
    if (role === 'show') {
      /* outputs close on their own */
    } else if (![...windows.values()].some((w) => w.role !== 'show')) for (const w of windows.values()) w.win.close();
  });
  win.once('ready-to-show', () => {
    if (opts.show !== false) win.show();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(DEV_URL || 'propixel://app/')) e.preventDefault();
  });
  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const)
    win.on(ev as 'maximize', () => {
      if (!win.isDestroyed()) win.webContents.send('window-state', { maximized: win.isMaximized(), fullscreen: win.isFullScreen() });
    });
  const q = new URLSearchParams({ role, ...query }).toString();
  win.loadURL((DEV_URL || 'propixel://app/index.html') + '?' + q);
  return win;
}

function openBoot(view = '') {
  const existing = [...windows.values()].find((w) => w.role === 'boot');
  if (existing) {
    existing.win.focus();
    existing.win.webContents.send('boot-view', view);
    return;
  }
  const wa = mainDisplay().workArea;
  const width = Math.min(1600, Math.round(wa.width * 0.86)),
    height = Math.min(900, Math.round(wa.height * 0.86));
  const win = openWindow(
    'boot',
    { ...(view ? { view } : {}), ...([...windows.values()].some((w) => w.role === 'workspace') ? { ws: '1' } : {}) },
    {
      width,
      height,
      x: wa.x + Math.round((wa.width - width) / 2),
      y: wa.y + Math.round((wa.height - height) / 2),
      ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { color: '#00000000', symbolColor: '#d9e2ea', height: 38 } }),
    },
  );
  if (!FAKE) win.once('ready-to-show', () => win.maximize());
}

function send(id: number, channel: string, data: unknown) {
  const w = windows.get(id);
  if (!w) return;
  if (w.ready) w.win.webContents.send(channel, data);
  else w.queue.push([channel, data]);
}

function openInApp(appId: string, files: string[], extra: Record<string, unknown> = {}) {
  files.forEach(allowWithFolder);
  const host = [...windows.values()].find((w) => w.apps.includes(appId)) || [...windows.values()].find((w) => w.role === 'workspace');
  if (host) {
    send(host.win.id, 'open-in-app', { app: appId, files, ...extra });
    host.win.show();
    host.win.focus();
    return;
  }
  const wa = (FAKE ? mainDisplay() : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea;
  const win = openWindow(
    'workspace',
    { apps: appId },
    { width: Math.round(wa.width * 0.82), height: Math.round(wa.height * 0.86) },
    { apps: [appId] },
  );
  send(win.id, 'open-in-app', { app: appId, files, ...extra });
}

const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi|wmv|flv|mpg|mpeg|m2ts|mts|ts|3gp|3g2|ogv|vob|mxf|asf|divx|rm|rmvb|f4v|y4m)$/i;
const AUDIO = /\.(mp3|wav|flac|m4a|aac|ogg|oga|opus|wma|aif|aiff|ac3|eac3|dts|thd|amr|ape|mka|caf|au)$/i;
const appFor = (f: string) => (VIDEO.test(f) || AUDIO.test(f) ? 'video-viewer' : 'image-viewer');
function filesFromArgv(argv: string[]): string[] {
  return argv
    .slice(1)
    .filter((a) => !a.startsWith('-') && a !== '.' && !a.endsWith('main.cjs'))
    .filter((a) => {
      try {
        return fs.statSync(a).isFile();
      } catch {
        return false;
      }
    })
    .map((a) => path.resolve(a));
}

// ---------- IPC ----------
const describe = async (p: string) => {
  const s = await fsp.stat(p);
  return { path: p, name: path.basename(p), size: s.size, mtime: s.mtimeMs, dir: s.isDirectory() };
};
type Job = { p: ChildProcess; done: Promise<number>; err: string };
const jobs = new Map<string, Job>();

function startJob(id: string, args: string[], sender: Electron.WebContents, stdin: boolean): Job {
  // Filters that need a scratch file, such as stabilising, name it relative to this folder.
  const cwd = path.join(app.getPath('temp'), 'propixel');
  fs.mkdirSync(cwd, { recursive: true });
  const p = spawn(tool('ffmpeg'), ['-hide_banner', '-y', '-progress', 'pipe:1', '-nostats', ...args], {
    cwd,
    windowsHide: true,
    stdio: [stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
  track(p);
  const job: Job = { p, err: '', done: null as unknown as Promise<number> };
  p.stderr!.on('data', (d) => {
    job.err = (job.err + d).slice(-6000);
  });
  p.stdin?.on('error', () => {
    /* reported through the exit code */
  });
  let buf = '';
  p.stdout!.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      const m = /^out_time_us=(\d+)/.exec(line);
      if (m && !sender.isDestroyed()) sender.send('job-progress', { id, seconds: Number(m[1]) / 1e6 });
    }
  });
  job.done = new Promise((res) => {
    p.on('close', (c) => res(c ?? -1));
    p.on('error', (e) => {
      job.err += e.message;
      res(-1);
    });
  });
  jobs.set(id, job);
  return job;
}

function ipc() {
  const h = (name: string, fn: (e: Electron.IpcMainInvokeEvent, ...a: any[]) => unknown) => ipcMain.handle(name, fn);
  const winOf = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender)!;

  h('hello', (e, apps: string[]) => {
    const w = windows.get(winOf(e).id);
    if (!w) return null;
    w.apps = apps;
    w.ready = true;
    const q = w.queue.splice(0);
    setTimeout(() => q.forEach(([c, d]) => e.sender.send(c, d)), 0);
    return {
      platform: process.platform,
      version: app.getVersion(),
      home: os.homedir(),
      pictures: app.getPath('pictures'),
      videos: app.getPath('videos'),
      music: app.getPath('music'),
    };
  });
  h('set-apps', (e, apps: string[]) => {
    const w = windows.get(winOf(e).id);
    if (w) w.apps = apps;
  });
  h('displays', () => {
    const primary = mainDisplay().id;
    return allDisplays().map((d) => ({
      id: d.id,
      label: d.label || '',
      bounds: d.bounds,
      workArea: d.workArea,
      scale: d.scaleFactor,
      primary: d.id === primary,
      hz: d.displayFrequency,
    }));
  });
  h('launch-layout', async (e, layout: { screens: { display: number; apps: string[] }[]; raw: string }) => {
    const from = winOf(e);
    const old = [...windows.values()].filter((w) => w.role === 'workspace');
    const displays = allDisplays();
    let first: BrowserWindow | null = null;
    layout.screens.forEach((s) => {
      const d = displays.find((x) => x.id === s.display) || mainDisplay();
      const win = openWindow('workspace', { display: String(s.display), layout: layout.raw }, { ...d.workArea }, { displayId: d.id, apps: s.apps });
      if (!FAKE) win.once('ready-to-show', () => win.maximize());
      if (!first || d.id === mainDisplay().id) first = win;
    });
    if (first) {
      old.forEach((w) => w.win.close());
      if (windows.get(from.id)?.role === 'boot') from.close();
      (first as BrowserWindow).focus();
    }
  });
  h('boot', (_e, view?: string) => openBoot(view === 'arrange' ? 'arrange' : ''));
  h('open-in-app', (_e, appId: string, files: string[], extra) => openInApp(appId, files.map(need), extra));
  h('window', (e, action: string, v?: unknown) => {
    const w = winOf(e);
    if (action === 'close') w.close();
    else if (action === 'minimize') w.minimize();
    else if (action === 'maximize') w.isMaximized() ? w.unmaximize() : w.maximize();
    else if (action === 'fullscreen') {
      const on = v === undefined ? !w.isFullScreen() : !!v;
      w.setFullScreen(on);
      return on;
    } else if (action === 'top') w.setAlwaysOnTop(!!v);
    else if (action === 'title') w.setTitle(String(v));
  });

  // Slideshow outputs: one borderless window per chosen monitor.
  let blocker = -1;
  h('show-open', (e, ids: number[]) => {
    const all = allDisplays().filter((d) => ids.includes(d.id));
    const x0 = Math.min(...all.map((d) => d.bounds.x)),
      y0 = Math.min(...all.map((d) => d.bounds.y));
    const x1 = Math.max(...all.map((d) => d.bounds.x + d.bounds.width)),
      y1 = Math.max(...all.map((d) => d.bounds.y + d.bounds.height));
    all.forEach((d, i) => {
      openWindow(
        'show',
        { index: String(i), count: String(all.length), wall: JSON.stringify({ x: d.bounds.x - x0, y: d.bounds.y - y0, w: x1 - x0, h: y1 - y0 }) },
        {
          ...d.bounds,
          frame: false,
          titleBarOverlay: false,
          fullscreenable: true,
          skipTaskbar: i > 0,
          alwaysOnTop: true,
          minWidth: 100,
          minHeight: 100,
          enableLargerThanScreen: true,
          hasShadow: false,
          roundedCorners: false,
          parent: undefined,
        } as Electron.BrowserWindowConstructorOptions,
        { displayId: d.id },
      );
    });
    for (const w of windows.values())
      if (w.role === 'show')
        w.win.once('show', () => {
          const d = allDisplays().find((x) => x.id === w.displayId);
          if (d) w.win.setBounds(d.bounds);
          if (process.platform === 'darwin') w.win.setSimpleFullScreen(true);
        });
    if (blocker < 0) blocker = powerSaveBlocker.start('prevent-display-sleep');
    void e;
    return all.length;
  });
  h('show-close', () => {
    for (const w of [...windows.values()]) if (w.role === 'show') w.win.close();
    if (blocker >= 0) {
      powerSaveBlocker.stop(blocker);
      blocker = -1;
    }
  });

  h('pick-files', async (e, o: { filters?: Electron.FileFilter[]; multi?: boolean; folder?: boolean; title?: string }) => {
    const r = await dialog.showOpenDialog(winOf(e), {
      title: o.title,
      filters: o.filters,
      properties: [o.folder ? 'openDirectory' : 'openFile', ...(o.multi !== false && !o.folder ? ['multiSelections' as const] : [])],
    });
    r.filePaths.forEach(o.folder ? allow : allowWithFolder);
    saveGrants();
    return Promise.all(r.filePaths.map(describe));
  });
  h('pick-save', async (e, o: { name: string; filters?: Electron.FileFilter[] }) => {
    const r = await dialog.showSaveDialog(winOf(e), { defaultPath: o.name, filters: o.filters });
    if (r.canceled || !r.filePath) return null;
    allow(r.filePath);
    return r.filePath;
  });
  h('dropped', async (_e, paths: string[]) => {
    const out: Awaited<ReturnType<typeof describe>>[] = [];
    for (const p of paths) {
      try {
        const d = await describe(p);
        d.dir ? allow(p) : allowWithFolder(p);
        out.push(d);
      } catch {
        /* skipped */
      }
    }
    saveGrants();
    return out;
  });
  h('list-dir', async (_e, dir: string, deep?: boolean) => {
    need(path.join(dir, 'x'));
    const out: Awaited<ReturnType<typeof describe>>[] = [];
    const walk = async (d: string, level: number) => {
      const items = await fsp.readdir(d, { withFileTypes: true });
      for (const it of items) {
        if (it.name.startsWith('.')) continue;
        const p = path.join(d, it.name);
        try {
          if (it.isDirectory()) {
            if (deep && level < 6) await walk(p, level + 1);
            else out.push(await describe(p));
          } else if (it.isFile()) out.push(await describe(p));
        } catch {
          /* unreadable */
        }
        if (out.length > 20000) return;
      }
    };
    await walk(dir, 0);
    return out;
  });
  h('stat', (_e, p: string) => describe(need(p)));
  h('read', async (_e, p: string) => {
    const b = await fsp.readFile(need(p));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  });
  h('write', async (_e, p: string, data: ArrayBuffer | string) => {
    need(p);
    const tmp = p + '.pptmp';
    await fsp.writeFile(tmp, typeof data === 'string' ? data : Buffer.from(data));
    await fsp.rename(tmp, p);
    return describe(p);
  });
  /** Prints a drawing to a PDF page of its own size, which keeps shapes and text as vectors. */
  h('svg-pdf', async (_e, svg: string, w: number, ht: number) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
    });
    const f = path.join(app.getPath('temp'), `propixel-page-${Date.now()}.html`);
    try {
      await fsp.writeFile(
        f,
        `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>@page{size:${w}px ${ht}px;margin:0}html,body{margin:0;overflow:hidden}svg{display:block;width:${w}px;height:${ht}px}</style>${svg}`,
      );
      await win.loadFile(f);
      const b = await win.webContents.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    } finally {
      win.destroy();
      await fsp.rm(f, { force: true });
    }
  });
  h('exists', (_e, p: string) => fs.existsSync(need(p)));
  h('temp', async (_e, name: string) => {
    const d = path.join(app.getPath('temp'), 'propixel');
    await fsp.mkdir(d, { recursive: true });
    allow(d);
    return path.join(d, Date.now().toString(36) + '-' + name.replace(/[^\w.-]+/g, '_'));
  });
  /** Deletes a file that ProPixel made in its own temporary folder, and nothing else. */
  h('discard', async (_e, p: string) => {
    const d = path.join(app.getPath('temp'), 'propixel');
    if (path.dirname(path.resolve(p)) === path.resolve(d)) await fsp.rm(p, { force: true });
  });
  /** Removes the working copy of a recording after the finished file next to it is written. */
  h('drop-recording', async (_e, p: string) => {
    const d = path.resolve(process.env.PROPIXEL_DATA_DIR ?? app.getPath('videos'), 'ProPixel'),
      r = path.resolve(p);
    if (path.dirname(r) !== d || !/^Recording .*\.mkv$/.test(path.basename(r))) return;
    if (
      ['.mp4', '.mov'].some((x) => {
        try {
          return fs.statSync(r.replace(/\.mkv$/, x)).size > 0;
        } catch {
          return false;
        }
      })
    )
      await fsp.rm(r, { force: true });
  });
  /** A lasting place for things ProPixel makes, such as recordings: Music, Videos or Pictures, in a ProPixel folder. */
  h('keep', async (_e, kind: 'music' | 'videos' | 'pictures', name: string) => {
    const d = path.join(process.env.PROPIXEL_DATA_DIR ?? app.getPath(kind), 'ProPixel');
    await fsp.mkdir(d, { recursive: true });
    allow(d);
    const e = path.extname(name),
      b = path.basename(name, e).replace(/[<>:"/\\|?*]+/g, '_');
    let p = path.join(d, b + e);
    for (let i = 2; fs.existsSync(p); i++) p = path.join(d, `${b} ${i}${e}`);
    return p;
  });
  h('trash', async (_e, p: string) => shell.trashItem(need(p)));
  h('rename', async (_e, p: string, name: string) => {
    const to = path.join(path.dirname(need(p)), path.basename(name));
    if (fs.existsSync(to)) throw new Error('A file with that name already exists.');
    await fsp.rename(p, to);
    allow(to);
    return describe(to);
  });
  h('copy-to', async (_e, p: string, dir: string, move: boolean) => {
    need(p);
    need(path.join(dir, 'x'));
    let to = path.join(dir, path.basename(p));
    const { name, ext } = path.parse(p);
    for (let i = 2; fs.existsSync(to); i++) to = path.join(dir, `${name} (${i})${ext}`);
    if (move) {
      try {
        await fsp.rename(p, to);
      } catch {
        await fsp.copyFile(p, to);
        await fsp.unlink(p);
      }
    } else await fsp.copyFile(p, to);
    return describe(to);
  });
  h('reveal', (_e, p: string) => shell.showItemInFolder(need(p)));
  h('external', (_e, url: string) => {
    if (/^https:/.test(url)) return shell.openExternal(url);
  });

  h(
    'probe',
    (_e, p: string) =>
      new Promise((res, rej) => {
        const c = spawn(tool('ffprobe'), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', need(p)], {
          windowsHide: true,
        });
        let o = '',
          err = '';
        c.stdout.on('data', (d) => (o += d));
        c.stderr.on('data', (d) => (err += d));
        c.on('error', rej);
        c.on('close', (code) => {
          try {
            if (code) throw new Error(err || 'Could not read this file');
            res(JSON.parse(o));
          } catch (x) {
            rej(x);
          }
        });
      }),
  );
  h(
    'codecs',
    () =>
      new Promise((res) => {
        const run = (flag: string) =>
          new Promise<string>((r) => {
            const c = spawn(tool('ffmpeg'), ['-hide_banner', flag], { windowsHide: true });
            let o = '';
            c.stdout.on('data', (d) => (o += d));
            c.on('close', () => r(o));
            c.on('error', () => r(''));
          });
        Promise.all([run('-encoders'), run('-decoders')]).then(([a, b]) => {
          const parse = (t: string) =>
            t
              .split(/\r?\n/) // Windows ends its lines differently
              .map((l) => /^ ([VAS])[F.][S.][X.][B.][D.] (\S+)\s+(.*)$/.exec(l))
              .filter((m) => m && m[2] !== '=')
              .map((m) => ({ type: m![1], id: m![2], name: m![3] }));
          res({ encoders: parse(a), decoders: parse(b) });
        });
      }),
  );
  /** Runs ffmpeg. `in:` and `out:` prefixes mark file arguments, which are checked before use. */
  const args = (list: string[]) => list.map((a) => (a.startsWith('in:') ? need(a.slice(3)) : a.startsWith('out:') ? need(a.slice(4)) : a));
  h('ffmpeg', async (e, id: string, list: string[]) => {
    const j = startJob(id, args(list), e.sender, false);
    const code = await j.done;
    jobs.delete(id);
    if (code) throw new Error(lastLine(j.err));
    return j.err;
  });
  h('encode-start', (e, id: string, list: string[]) => {
    startJob(id, args(list), e.sender, true);
  });
  h('encode-write', async (_e, id: string, data: ArrayBuffer) => {
    const j = jobs.get(id);
    if (!j || j.p.exitCode !== null) throw new Error(j ? lastLine(j.err) : 'Export stopped');
    j.p.stdin!.setMaxListeners(20);
    if (!j.p.stdin!.write(Buffer.from(data))) await Promise.race([new Promise((r) => j.p.stdin!.once('drain', r)), j.done]);
  });
  h('encode-end', async (_e, id: string) => {
    const j = jobs.get(id);
    if (!j) throw new Error('Export stopped');
    j.p.stdin!.end();
    const code = await j.done;
    jobs.delete(id);
    if (code) throw new Error(lastLine(j.err));
  });
  h('job-cancel', (_e, id: string) => {
    jobs.get(id)?.p.kill('SIGKILL');
  });
  // Raw video frames on request. ffmpeg waits whenever nobody is asking, so memory use stays flat.
  const readers = new Map<string, { p: ChildProcess; next: () => Promise<Buffer | null> }>();
  h('frames-open', (_e, id: string, list: string[], size: number) => {
    const p = spawn(tool('ffmpeg'), ['-hide_banner', '-loglevel', 'error', ...args(list), 'pipe:1'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    track(p);
    const out = p.stdout!;
    let ended = false,
      err = '',
      wake: (() => void) | null = null;
    const poke = () => {
      wake?.();
      wake = null;
    };
    out.on('readable', poke);
    out.on('end', () => {
      ended = true;
      poke();
    });
    out.on('error', () => {
      ended = true;
      poke();
    });
    p.on('error', () => {
      ended = true;
      poke();
    });
    p.stderr!.on('data', (d) => (err = (err + d).slice(-2000)));
    let parts: Buffer[] = [],
      have = 0,
      any = false;
    const read = async () => {
      while (have < size) {
        const c = out.read(Math.min(size - have, out.readableLength || 1)) as Buffer | null;
        if (c) {
          parts.push(c);
          have += c.length;
          continue;
        }
        if (ended) {
          if (!any && err) throw new Error(lastLine(err));
          return null;
        }
        await new Promise<void>((r) => (wake = r));
      }
      const b = parts.length === 1 ? parts[0] : Buffer.concat(parts);
      parts = [];
      have = 0;
      any = true;
      return b;
    };
    // The window asks for a few frames ahead, so the requests take turns.
    let turn: Promise<unknown> = Promise.resolve();
    const next = () => {
      const r = turn.then(read);
      turn = r.catch(() => {});
      return r;
    };
    readers.set(id, { p, next });
  });
  h('frames-next', async (_e, id: string) => {
    const r = readers.get(id);
    if (!r) return null;
    const b = await r.next();
    return b ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : null;
  });
  h('frames-close', (_e, id: string) => {
    readers.get(id)?.p.kill('SIGKILL');
    readers.delete(id);
  });
  h(
    'ffmpeg-pipe',
    (_e, list: string[]) =>
      new Promise((res, rej) => {
        const c = spawn(tool('ffmpeg'), ['-hide_banner', '-loglevel', 'error', ...args(list), 'pipe:1'], { windowsHide: true });
        track(c);
        const parts: Buffer[] = [];
        let err = '';
        c.stdout.on('data', (d) => parts.push(d));
        c.stderr.on('data', (d) => (err += d));
        c.on('error', rej);
        c.on('close', (code) => {
          const b = Buffer.concat(parts);
          if (code && !b.length) rej(new Error(lastLine(err)));
          else res(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
        });
      }),
  );
  /** Waveform overview read as a stream, so the length of the recording does not matter. */
  h(
    'peaks',
    (e, id: string, p: string, stream: number, rate: number) =>
      new Promise((res, rej) => {
        const c = spawn(
          tool('ffmpeg'),
          ['-hide_banner', '-loglevel', 'error', '-i', need(p), '-map', `0:a:${stream}`, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'],
          { windowsHide: true },
        );
        track(c);
        const step = Math.max(1, Math.round(8000 / rate));
        let out = new Int8Array(1 << 16),
          n = 0,
          lo = 0,
          hi = 0,
          k = 0,
          carry: Buffer | null = null,
          err = '',
          last = 0;
        c.stdout.on('data', (d: Buffer) => {
          if (carry) {
            d = Buffer.concat([carry, d]);
            carry = null;
          }
          if (d.length & 1) {
            carry = d.subarray(d.length - 1);
            d = d.subarray(0, d.length - 1);
          }
          for (let i = 0; i < d.length; i += 2) {
            const v = d.readInt16LE(i);
            if (v < lo) lo = v;
            if (v > hi) hi = v;
            if (++k === step) {
              if (n + 2 > out.length) {
                const b = new Int8Array(out.length * 2);
                b.set(out);
                out = b;
              }
              out[n++] = Math.max(-127, lo >> 8);
              out[n++] = Math.min(127, hi >> 8);
              lo = hi = k = 0;
            }
          }
          if (n - last > 20000) {
            last = n;
            if (!e.sender.isDestroyed()) e.sender.send('job-progress', { id, seconds: n / 2 / (8000 / step) });
          }
        });
        c.stderr.on('data', (d) => (err += d));
        c.on('error', rej);
        c.on('close', (code) => (code && !n ? rej(new Error(lastLine(err))) : res({ rate: 8000 / step, data: out.slice(0, n).buffer })));
      }),
  );

  h('screens', async () => {
    // The first request after a start can come back empty, so ask again before giving up.
    let l: Electron.DesktopCapturerSource[] = [];
    for (let i = 0; i < 10 && !l.length; i++) {
      if (i) await new Promise((r) => setTimeout(r, 300));
      l = await desktopCapturer.getSources({ types: i % 2 ? ['screen'] : ['screen', 'window'], thumbnailSize: { width: 320, height: 200 } });
    }
    return l.map((s) => ({ id: s.id, name: s.name, thumb: s.thumbnail.toDataURL() }));
  });
  h('default-viewer', async (_e, on = true) => {
    if (!on) {
      await unregister();
      return 'done';
    }
    if (!app.isPackaged) return 'manual';
    const next = await register(
      process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE || process.execPath,
      path.join(process.resourcesPath, 'icon.png'),
    );
    if (next === 'settings') await shell.openExternal('ms-settings:defaultapps?registeredAppUser=ProPixel%20Studio');
    return next;
  });
}
const lastLine = (s: string) =>
  s
    .trim()
    .split('\n')
    .filter((l) => !/^(out_|frame=|progress=)/.test(l))
    .slice(-2)
    .join(' ') || 'The conversion stopped unexpectedly';

if (!process.env.PROPIXEL_MULTI && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    const f = filesFromArgv(argv);
    if (f.length) openInApp(appFor(f[0]), f);
    else if (windows.size) [...windows.values()][0].win.focus();
    else openBoot();
  });
  app.on('open-file', (e, p) => {
    e.preventDefault();
    if (app.isReady()) openInApp(appFor(p), [p]);
    else pendingOpen.push(p);
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(
      process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null,
    );
    loadGrants();
    registerProtocols();
    ipc();
    const ok = new Set([
      'media',
      'display-capture',
      'fullscreen',
      'clipboard-sanitized-write',
      'clipboard-read',
      'midi',
      'speaker-selection',
      'pointerLock',
      'local-fonts',
    ]);
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(ok.has(perm)));
    session.defaultSession.setPermissionCheckHandler((_wc, perm) => ok.has(perm));
    screen.on('display-added', () => windows.forEach((w) => w.win.webContents.send('displays-changed')));
    screen.on('display-removed', () => windows.forEach((w) => w.win.webContents.send('displays-changed')));
    pendingOpen.push(...filesFromArgv(process.argv));
    if (pendingOpen.length) openInApp(appFor(pendingOpen[0]), pendingOpen.splice(0));
    else openBoot();
    app.on('activate', () => {
      if (!windows.size) openBoot();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('will-quit', () => children.forEach((c) => c.kill('SIGKILL')));
}
