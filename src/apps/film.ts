import { art } from '../core/icons';
import type { AppCtx, AppInstance, Command } from '../core/apps';
import { adjustPanel } from '../core/adjust';
import { drawPeaks, db, loadSource, Player, Source, SOUND_LOOKS, toDb } from '../core/audio';
import { clone, defaults, Develop, Engine } from '../core/engine';
import { ext, FILTERS, VIDEO_PRESETS } from '../core/formats';
import { encodeCanvas, thumb } from '../core/images';
import { kv } from '../core/kv';
import { mediaInfo, parseSubs } from '../core/media';
import {
  codecList,
  desktop,
  ffmpeg,
  FileRef,
  keepPath,
  load,
  modKey,
  pickFiles,
  pickSavePath,
  refFromBlob,
  refFromPath,
  saveAs,
  store,
  textOf,
  uid,
  writePath,
} from '../core/platform';
import { dragRefs, dropRefs, sendMenu, shelf } from '../core/shelf';
import {
  ask,
  btn,
  bytes,
  clamp,
  debounce,
  dialog,
  fail,
  fill,
  frame,
  h,
  icon,
  menu,
  MenuItem,
  progress,
  prompt,
  resizer,
  section,
  segmented,
  select,
  slider,
  SliderEl,
  time,
  toast,
  toggle,
} from '../core/ui';
import { exportFilm, Media } from './film-media';
import { FromNv12, Nv12, setCard } from './film-yuv';
import { ANIMS, Compositor, FClip, filmLength, FilmDoc, FTrack, Key, prevOf, Prop, soundOf, TitleStyle, Trans, TRANS, valueAt } from './film-render';

const TITLE = (o: Partial<TitleStyle> = {}): TitleStyle => ({
  text: 'Your title',
  font: 'Barlow Semi Condensed',
  size: 130,
  weight: 600,
  italic: false,
  color: '#ffffff',
  align: 'center',
  box: null,
  outline: 0,
  outlineColor: '#000000',
  shadow: 20,
  spacing: 0,
  anim: 'fade',
  roll: false,
  ...o,
});
const TITLES: { name: string; s: Partial<TitleStyle>; xf?: Partial<Record<Prop, number>>; dur?: number }[] = [
  { name: 'Title', s: {} },
  { name: 'Lower third', s: { text: 'Name\nWhat they do', size: 56, align: 'left', anim: 'slide', box: '#000000b0' }, xf: { x: -28, y: 33 } },
  { name: 'Subtitle', s: { text: 'Subtitle text', size: 54, font: 'Barlow', weight: 500, outline: 3, shadow: 0, anim: 'none' }, xf: { y: 39 } },
  { name: 'Cinema', s: { text: 'CINEMA', size: 150, spacing: 46, weight: 500, anim: 'track' } },
  { name: 'Typewriter', s: { text: 'It was a quiet night.', font: 'B612 Mono', size: 62, weight: 400, anim: 'type' } },
  { name: 'Big words', s: { text: 'ONE WORD AT A TIME', size: 210, weight: 600, anim: 'words' } },
  { name: 'Neon', s: { text: 'Neon', size: 190, color: '#9ff3ff', outlineColor: '#1177ff', outline: 5, shadow: 60, anim: 'blur' } },
  {
    name: 'Credits',
    s: { text: 'Directed by\nYour Name\n\nMusic\nYour Name\n\nThank you', size: 68, font: 'Barlow', weight: 500, roll: true, anim: 'none' },
    dur: 10,
  },
];
const FONTS = [
  'Barlow',
  'Barlow Semi Condensed',
  'B612 Mono',
  'Arial',
  'Georgia',
  'Impact',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
  'Courier New',
  'Segoe UI',
  'Calibri',
  'Comic Sans MS',
];
const SIZES: [string, number, number][] = [
  ['16:9 Full HD', 1920, 1080],
  ['16:9 4K', 3840, 2160],
  ['16:9 HD', 1280, 720],
  ['Vertical 9:16', 1080, 1920],
  ['Square', 1080, 1080],
  ['Portrait 4:5', 1080, 1350],
  ['Cinema 2.39:1', 2560, 1072],
  ['Cinema DCI 4K', 4096, 2160],
];
const RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];
const newTrack = (kind: 'video' | 'audio', n: number): FTrack => ({
  id: uid('t'),
  name: (kind === 'video' ? 'V' : 'A') + n,
  kind,
  clips: [],
  hide: false,
  mute: false,
  lock: false,
  vol: 0,
  solo: false,
});
const blank = (): FilmDoc => ({
  name: 'Untitled film',
  w: 1920,
  h: 1080,
  fps: 30,
  tracks: [newTrack('video', 1), newTrack('video', 2), newTrack('audio', 1)],
  markers: [],
  bin: [],
  vol: 0,
});
const COL = { video: '#8fa9b8', image: '#9fb294', audio: '#b4a184', title: '#a79bc0', solid: '#8d9499', adjust: '#c39a8e' };
const RULER = 26;
type Hit = { c: FClip; tr: FTrack; part: 'body' | 'l' | 'r' | 'tin' | 'tout' };

export class FilmApp implements AppInstance {
  doc: FilmDoc = blank();
  player: Player;
  media: Media;
  comp = new Compositor();
  page: 'edit' | 'colour' = 'edit';
  private sel = new Set<string>();
  private px = 60;
  private ox = 0;
  private oy = 0;
  private vh = 62;
  private ah = 46;
  private tool: 'select' | 'blade' | 'slip' = 'select';
  private snapOn = true;
  private magnet = load('film.magnet', true);
  private hist: { doc: FilmDoc; what: string }[] = [];
  private hi = -1;
  private srcs = new Map<string, Source | null>();
  private sound = soundOf(this.doc);
  private quality = load('film.q', 0.5);
  private screen = h('canvas', { class: 'fm-screen' });
  private xctx: OffscreenCanvasRenderingContext2D;
  private work = new OffscreenCanvas(960, 540);
  private stage = h('div', { class: 'fm-stage' });
  private ov = h('div', { class: 'fm-ov' });
  private cv = h('canvas', { class: 'sn-c' });
  private lane = h('div', { class: 'sn-lane' }, this.cv);
  private heads = h('div', { class: 'sn-heads' });
  private insp = h('div', { class: 'side-in' });
  private bin = h('div', { class: 'fm-bin-b' });
  private binTab: 'media' | 'titles' | 'trans' | 'extras' = 'media';
  private clock = h('span', { class: 'num fm-clock' });
  private playB: HTMLButtonElement;
  private scopes = h('canvas', { class: 'fm-scope', width: 520, height: 150 });
  private scopeKind = load('film.scope', 'parade');
  private raf = 0;
  private left: HTMLElement;
  private right: HTMLElement;
  private scopeW: HTMLElement;
  private adj: ReturnType<typeof adjustPanel>;
  private off: (() => void)[] = [];
  private inP = -1;
  private outP = -1;
  private clipb: { c: FClip; dt: number; kind: string; ti: number }[] = [];
  private sy: (() => void)[] = [];
  private scopeC = new OffscreenCanvas(256, 144);
  private scopeN = 0;
  private undoB;
  private redoB;
  private binSeg;
  private pageSeg;
  private busyT = h('span', { class: 'dim' });
  private itab: 'picture' | 'sound' = 'picture';
  private picking = false;
  private meters = h('canvas', { class: 'fm-vu', width: 12, height: 200 });
  private want = -1;
  private toolB: Record<string, HTMLElement> = {};
  private box: [number, number, number, number] | null = null;

  constructor(public ctx: AppCtx) {
    this.xctx = this.work.getContext('2d')!;
    this.media = new Media(
      () => this.draw(),
      (n) => {
        this.busyT.textContent = n ? `Preparing ${n} ${n > 1 ? 'files' : 'file'} for smooth editing` : '';
      },
    );
    this.player = new Player(
      () => this.sound,
      (c) => loadSource(c.ref!, c.stream ?? 0),
    );
    this.player.onEnd = () => {
      this.player.pause();
      this.paintPlay();
    };
    this.adj = adjustPanel({
      get: () => this.one()?.dev ?? defaults(),
      set: (d, done, what) => {
        const l = this.picked()
          .map((p) => p.c)
          .filter((c) => c.kind === 'media' || c.kind === 'adjust');
        if (!l.length) return;
        const f = this.one();
        l.forEach((c) => (c.dev = c === f ? d : { ...clone(d), crop: c.dev?.crop ?? d.crop }));
        this.draw();
        if (done) {
          this.push(what);
          this.keep();
          this.adj.sync();
        }
      },
      engine: () => this.comp.gradeEngine ?? (this.idle ??= new Engine(new OffscreenCanvas(8, 8))),
      pickWb: () => this.pickNeutral(),
    });
    this.playB = btn('Play', () => this.toggle(), { icon: 'play', iconOnly: true, key: 'Space', cls: 'sn-play' });
    const B = (l: string, f: () => void, i: string, k = '') => btn(l, f, { icon: i, iconOnly: true, key: k });
    this.left = h('aside', { class: 'side left fm-left' });
    this.binSeg = segmented(
      [
        { id: 'media', label: 'Media' },
        { id: 'titles', label: 'Titles' },
        { id: 'trans', label: 'Transitions' },
        { id: 'extras', label: 'Extras' },
      ],
      () => this.binTab,
      (v) => {
        this.binTab = v as typeof this.binTab;
        this.drawBin();
      },
    );
    this.left.append(resizer(this.left, 'left', 200, 520), h('div', { class: 'fm-bin' }, h('div', { class: 'fm-bin-h' }, this.binSeg), this.bin));
    this.right = h('aside', { class: 'side' });
    this.right.append(resizer(this.right, 'right', 240, 480), this.insp);
    const trans = h(
      'div',
      { class: 'fm-tr' },
      this.clock,
      h('span', { class: 'grow' }),
      B('Go to the start', () => this.seek(0), 'skip-back', 'Home'),
      B('Back one frame', () => this.step(-1), 'chevron-left', ','),
      this.playB,
      B('Forward one frame', () => this.step(1), 'chevron-right', '.'),
      B('Go to the end', () => this.seek(filmLength(this.doc)), 'skip-forward', 'End'),
      h('span', { class: 'grow' }),
      this.busyT,
      B('Save this frame as a picture', () => void this.still(), 'camera'),
      select(
        'Preview quality',
        [
          { id: '1', label: 'Full' },
          { id: '0.5', label: 'Half' },
          { id: '0.25', label: 'Quarter' },
        ],
        String(this.quality),
        (v) => {
          this.quality = +v;
          store('film.q', this.quality);
          this.draw();
        },
      ),
      B('Full screen', () => void this.full(), 'maximize', 'F'),
    );
    this.stage.append(this.screen, this.ov, this.hello);
    const T = (id: 'select' | 'blade' | 'slip', l: string, i: string, k: string) => {
      const b = B(l, () => this.setTool(id), i, k);
      this.toolB[id] = b;
      return b;
    };
    const tog = (l: string, i: string, get: () => boolean, set: (v: boolean) => void, k = '') => {
      const b = B(
        l,
        () => {
          set(!get());
          b.setAttribute('aria-pressed', String(get()));
        },
        i,
        k,
      );
      b.setAttribute('aria-pressed', String(get()));
      return b;
    };
    const tools = h(
      'div',
      { class: 'fm-tools' },
      T('select', 'Select and move', 'mouse-pointer-2', 'A'),
      T('blade', 'Blade: click a clip to cut it', 'scissors', 'B'),
      T('slip', 'Slip: change which part of the clip shows', 'move-horizontal', 'Y'),
      h('i', { class: 'sep' }),
      B('Cut at the playhead', () => this.split(), 'square-split-horizontal', 'S'),
      B('Delete and close the gap', () => this.del(true), 'trash-2', 'Delete'),
      B('Add a transition', () => this.addTrans('dissolve'), 'blend', 'T'),
      h('i', { class: 'sep' }),
      tog(
        'Close gaps automatically',
        'magnet',
        () => this.magnet,
        (v) => {
          this.magnet = v;
          store('film.magnet', v);
        },
      ),
      tog(
        'Snap',
        'ruler',
        () => this.snapOn,
        (v) => (this.snapOn = v),
        'N',
      ),
      h('span', { class: 'grow' }),
      btn(
        'Add track',
        (e) =>
          menu(e.currentTarget as HTMLElement, [
            { label: 'Video track', run: () => this.change('Add track', () => this.addTrack('video')) },
            { label: 'Sound track', run: () => this.change('Add track', () => this.addTrack('audio')) },
          ]),
        { icon: 'plus', cls: 'small' },
      ),
      B('Zoom out', () => this.zoom(1 / 1.5), 'zoom-out', '-'),
      B('Zoom in', () => this.zoom(1.5), 'zoom-in', '+'),
      B('Fit the whole film', () => this.fit(), 'unfold-horizontal', 'Shift+Z'),
    );
    this.scopeW = h(
      'div',
      { class: 'fm-scopes' },
      segmented(
        [
          { id: 'parade', label: 'RGB' },
          { id: 'wave', label: 'Light' },
          { id: 'vector', label: 'Colour' },
        ],
        () => this.scopeKind,
        (v) => {
          this.scopeKind = v;
          store('film.scope', v);
          this.scope(true);
        },
      ),
      this.scopes,
    );
    const bottom = h('div', { class: 'fm-bottom' });
    bottom.append(
      resizer(bottom, 'top', 130, 640, () => this.draw()),
      tools,
      h('div', { class: 'sn-main' }, h('div', { class: 'sn-left fm-heads' }, h('div', { class: 'sn-corner' }), this.heads), this.lane, this.meters),
    );
    ctx.root.append(
      h(
        'div',
        { class: 'fm' },
        h('div', { class: 'fm-top' }, this.left, h('div', { class: 'fm-mid' }, this.stage, this.scopeW, trans), this.right),
        bottom,
      ),
    );
    this.undoB = B('Undo', () => this.undo(), 'undo-2', `${modKey}+Z`);
    this.redoB = B('Redo', () => this.redo(), 'redo-2', `${modKey}+Shift+Z`);
    this.pageSeg = segmented(
      [
        { id: 'edit', label: 'Edit' },
        { id: 'colour', label: 'Colour' },
      ],
      () => this.page,
      (v) => this.setPage(v as typeof this.page),
    );
    ctx.bar.append(
      this.pageSeg,
      h('span', { class: 'grow' }),
      ...(ctx.phone ? [this.paneSeg()] : []),
      this.undoB,
      this.redoB,
      B('Open', () => void this.pick(), 'folder-open', `${modKey}+O`),
      B('Save the project', () => void this.save(), 'save', `${modKey}+S`),
      B('Film settings', () => this.settings(), 'settings-2'),
      btn('Export', () => void this.exportDialog(), { icon: 'download' }),
    );
    this.setTool('select');
    this.timeline();
    this.stageEvents();
    for (const el of [this.stage, this.left]) {
      el.addEventListener('dragover', (e) => e.preventDefault());
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        void dropRefs(e).then((r) => this.addFiles(r));
      });
    }
    const ro = new ResizeObserver(() => {
      this.layout();
      this.draw();
    });
    ro.observe(this.lane);
    ro.observe(this.stage);
    this.off.push(() => ro.disconnect());
    this.push('New film');
    this.setPro(ctx.pro);
    this.setPage('edit');
    const tick = () => {
      this.raf = requestAnimationFrame(tick);
      this.tick();
    };
    tick();
    void kv.get<FilmDoc>('auto:film').then((d) => {
      if (d?.tracks?.some((t) => t.clips.length) && this.hist.length === 1)
        toast(`Your last film, ${d.name}, was kept.`, { ms: 12000, action: { label: 'Open it', run: () => this.setDoc(d) } });
    });
    shelf.onChange(() => this.binTab === 'media' && this.drawBin());
  }
  private idle: Engine | null = null;

  // ---------- Document ----------
  private clip(o: Partial<FClip>): FClip {
    return {
      id: uid('k'),
      name: 'Clip',
      kind: 'media',
      t: 0,
      dur: 5,
      off: 0,
      rate: 1,
      gain: 0,
      fadeIn: 0,
      fadeOut: 0,
      mute: false,
      sfx: [],
      xf: { x: 0, y: 0, s: 100, r: 0, op: 100 },
      kf: {},
      crop: { l: 0, t: 0, r: 0, b: 0 },
      fit: 'fit',
      blend: 'source-over',
      round: 0,
      dev: null,
      key: null,
      tin: null,
      tout: null,
      ...o,
    };
  }
  addTrack(kind: 'video' | 'audio') {
    const n = this.doc.tracks.filter((t) => t.kind === kind).length,
      t = newTrack(kind, n + 1);
    if (kind === 'video') this.doc.tracks.splice(n, 0, t);
    else this.doc.tracks.push(t);
    return t;
  }
  private videos() {
    return this.doc.tracks.filter((t) => t.kind === 'video');
  }
  private audios() {
    return this.doc.tracks.filter((t) => t.kind === 'audio');
  }
  /** Rows as shown: highest video track first, then sound. */
  private rows() {
    const out: { tr: FTrack; y: number; h: number }[] = [];
    let y = 0;
    for (const tr of [...this.videos().reverse(), ...this.audios()]) {
      const hh = tr.kind === 'video' ? this.vh : this.ah;
      out.push({ tr, y, h: hh });
      y += hh;
    }
    return out;
  }
  byId(id: string): { c: FClip; tr: FTrack } | null {
    for (const tr of this.doc.tracks) for (const c of tr.clips) if (c.id === id) return { c, tr };
    return null;
  }
  picked() {
    return [...this.sel].map((i) => this.byId(i)!).filter(Boolean);
  }
  one() {
    return this.picked()[0]?.c ?? null;
  }
  get time() {
    return this.player.time;
  }
  private push(what: string) {
    this.hist = this.hist.slice(0, this.hi + 1);
    this.hist.push({ doc: structuredClone(this.doc), what });
    if (this.hist.length > 100) this.hist.shift();
    this.hi = this.hist.length - 1;
    this.undoB && (this.undoB.disabled = this.hi <= 0);
    this.redoB && (this.redoB.disabled = true);
  }
  private keep = debounce(() => void kv.keep('auto:film', structuredClone(this.doc)), 1500);
  change(what: string, f: () => void) {
    f();
    this.commit(what);
  }
  commit(what: string) {
    this.push(what);
    this.refresh();
    this.keep();
  }
  private restore() {
    this.doc = structuredClone(this.hist[this.hi].doc);
    this.refresh();
    this.keep();
  }
  undo() {
    if (this.hi > 0) {
      this.hi--;
      this.restore();
    }
  }
  redo() {
    if (this.hi < this.hist.length - 1) {
      this.hi++;
      this.restore();
    }
  }
  private hello = h(
    'div',
    { class: 'fm-empty' },
    art('video-editor'),
    h('h2', null, 'Start a film'),
    h('p', null, 'Add video, photos and music. RAW photos work too.'),
    h(
      'div',
      { class: 'row' },
      btn('Choose files', () => void this.start(), { kind: 'solid' }),
      btn('Open a project', () => void this.pick()),
    ),
  );
  private async start() {
    const r = await this.addFiles(
      await pickFiles({
        filters: [
          { name: 'Media', extensions: [...FILTERS.video.extensions, ...FILTERS.audio.extensions, ...FILTERS.pictures.extensions] },
          FILTERS.all,
        ],
      }),
    );
    if (r.length) await this.append(r);
  }
  private refresh() {
    this.hello.hidden = this.doc.tracks.some((t) => t.clips.length);
    for (const i of [...this.sel]) if (!this.byId(i)) this.sel.delete(i);
    this.doc.tracks.forEach((t) => t.clips.sort((a, b) => a.t - b.t));
    this.undoB.disabled = this.hi <= 0;
    this.redoB.disabled = this.hi >= this.hist.length - 1;
    this.audio();
    this.ctx.setTitle(this.doc.name);
    this.layout();
    this.drawHeads();
    this.drawInsp();
    this.draw();
  }
  /** Rebuilds the sound graph after an edit. */
  private audio() {
    this.sound = soundOf(this.doc);
    this.player.sync();
    if (this.player.playing) this.resound();
  }
  private resound = debounce(() => {
    if (this.player.playing) this.player.seek(this.player.time);
  }, 80);
  setDoc(d: FilmDoc) {
    this.player.pause();
    this.player.seek(0);
    this.doc = { ...blank(), ...d };
    this.sel.clear();
    this.hist = [];
    this.hi = -1;
    this.inP = this.outP = -1;
    this.push('Opened');
    this.refresh();
    this.drawBin();
    this.fit();
  }
  private snapT(t: number) {
    return Math.max(0, Math.round(t * this.doc.fps) / this.doc.fps);
  }

  // ---------- Files ----------
  open = (refs: FileRef[]) => {
    const p = refs.find((r) => ext(r.name) === 'ppfilm');
    if (p) void this.openProject(p);
    else {
      const had = filmLength(this.doc) > 0;
      void this.addFiles(refs).then((r) => {
        if (!had) this.append(r);
      });
    }
  };
  async pick() {
    const r = await pickFiles({
      filters: [
        {
          name: 'Video, sound, pictures and projects',
          extensions: [...FILTERS.video.extensions, ...FILTERS.audio.extensions, ...FILTERS.pictures.extensions, 'ppfilm', 'srt', 'vtt'],
        },
        FILTERS.all,
      ],
    });
    if (r.length) this.open(r);
  }
  async addFiles(refs: FileRef[]) {
    const subs = refs.filter((r) => /\.(srt|vtt|ass)$/i.test(r.name));
    for (const s of subs) await this.subtitles(s).catch(fail('Could not read the subtitles.'));
    const good = refs.filter((r) => ['video', 'audio', 'image', 'raw', 'vector'].includes(r.kind));
    if (!good.length && !subs.length && refs.length) toast('Video Editor opens video, sound and pictures.', { kind: 'bad' });
    const add = good.filter((r) => !this.doc.bin.some((b) => b.id === r.id));
    if (add.length) {
      this.doc.bin.push(...add);
      this.binTab = 'media';
      this.binSeg.sync();
      this.drawBin();
      this.keep();
    }
    return good;
  }
  /** Makes a clip from a file, reading its length and size. */
  private async make(r: FileRef): Promise<FClip> {
    const name = r.name.replace(/\.[^.]+$/, '');
    if (['image', 'raw', 'vector'].includes(r.kind)) {
      const s = await this.media.still(r);
      return this.clip({ name, ref: r, media: 'image', w: s.width, h: s.height, dur: 5 });
    }
    const i = await mediaInfo(r);
    return this.clip({
      name,
      ref: r,
      media: i.hasVideo ? 'video' : 'audio',
      w: i.width,
      h: i.height,
      len: i.duration,
      dur: Math.max(0.04, this.snapT(i.duration) || i.duration),
      hasAudio: i.hasAudio,
    });
  }
  private async first(c: FClip) {
    if (filmLength(this.doc) || c.media !== 'video' || !c.w || !c.h) return;
    const i = await mediaInfo(c.ref!),
      r = RATES.reduce((a, b) => (Math.abs(b - i.fps) < Math.abs(a - i.fps) ? b : a));
    this.doc.fps = r;
    const s = Math.min(1, 3840 / Math.max(c.w, c.h));
    this.doc.w = Math.round((c.w * s) / 2) * 2;
    this.doc.h = Math.round((c.h * s) / 2) * 2;
  }
  async append(refs: FileRef[], at?: number, tr?: FTrack | null) {
    const out: string[] = [];
    for (const r of refs) {
      try {
        const c = await this.make(r);
        await this.first(c);
        const kind = c.media === 'audio' ? 'audio' : 'video';
        let t =
          tr && tr.kind === kind && !tr.lock ? tr : ((kind === 'video' ? this.videos() : this.audios()).find((q) => !q.lock) ?? this.addTrack(kind));
        c.t = at !== undefined ? this.snapT(at) : Math.max(0, ...t.clips.map((q) => q.t + q.dur));
        if (at !== undefined) {
          if (this.magnet && kind === 'video' && t === this.videos()[0]) this.insertGap(t, c.t, c.dur);
          else this.carve(t, c.t, c.t + c.dur, new Set());
          at += c.dur;
        }
        t.clips.push(c);
        out.push(c.id);
      } catch (e) {
        fail(`Could not add ${r.name}.`)(e);
      }
    }
    if (out.length) {
      this.sel = new Set(out);
      this.commit(out.length > 1 ? 'Add clips' : 'Add clip');
      if (this.hi <= 1 || filmLength(this.doc) * this.px > this.lane.clientWidth) this.fit();
    }
  }
  private insertGap(t: FTrack, at: number, d: number) {
    const hit = t.clips.find((c) => at > c.t + 0.01 && at < c.t + c.dur - 0.01);
    if (hit) this.cut(hit, t, at);
    t.clips.forEach((c) => {
      if (c.t >= at - 0.005) c.t += d;
    });
  }
  /** Clears a part of a track, so a clip can go there. */
  private carve(t: FTrack, a: number, b: number, keep: Set<string>) {
    const add: FClip[] = [];
    t.clips = t.clips.filter((c) => {
      if (keep.has(c.id)) return true;
      const e = c.t + c.dur;
      if (e <= a + 1e-4 || c.t >= b - 1e-4) return true;
      if (c.t >= a - 1e-4 && e <= b + 1e-4) return false;
      if (c.t < a && e > b) {
        const n = { ...structuredClone(c), id: uid('k'), t: b, dur: e - b, off: c.off + (b - c.t) * c.rate, tin: null };
        add.push(n);
      }
      if (c.t < a) {
        c.dur = a - c.t;
        c.tout = null;
      } else {
        c.off += (b - c.t) * c.rate;
        c.dur = e - b;
        c.t = b;
        c.tin = null;
      }
      return true;
    });
    t.clips.push(...add);
  }
  private async subtitles(r: FileRef) {
    const cues = parseSubs(await textOf(r), r.name);
    if (!cues.length) throw new Error(`${r.name} has no subtitles in it.`);
    this.change('Subtitles', () => {
      const t = this.addTrack('video');
      t.name = 'Subtitles';
      const base = TITLES.find((q) => q.name === 'Subtitle')!;
      for (const c of cues) {
        const d = document.createElement('div');
        d.innerHTML = c.html.replace(/<br\s*\/?>/gi, '\n');
        const text = d.textContent ?? '';
        t.clips.push(
          this.clip({
            kind: 'title',
            name: text.slice(0, 40),
            t: c.a,
            dur: Math.max(0.1, c.b - c.a),
            title: TITLE({ ...base.s, text }),
            xf: { x: 0, y: 39, s: 100, r: 0, op: 100 },
          }),
        );
      }
    });
    toast(`Added ${cues.length} subtitles.`, { kind: 'ok' });
  }
  /** Phones have room for one panel at a time. */
  private paneSeg() {
    let pane = 'bin';
    const set = (v: string) => {
      pane = v;
      this.ctx.root.querySelector('.fm')!.setAttribute('data-pane', v);
    };
    requestAnimationFrame(() => set(pane));
    return segmented(
      [
        { id: 'bin', label: 'Add' },
        { id: 'clip', label: 'Adjust' },
      ],
      () => pane,
      set,
    );
  }

  private async save() {
    try {
      const enc = async (r: FileRef) =>
        r.path
          ? { ...r, file: undefined }
          : {
              ...r,
              file: undefined,
              data: await new Promise<string>((ok) => {
                const f = new FileReader();
                f.onload = () => ok(f.result as string);
                f.readAsDataURL(r.file!);
              }),
            };
      const d = structuredClone(this.doc) as any;
      for (const t of d.tracks) for (const c of t.clips) if (c.ref) c.ref = await enc(c.ref);
      d.bin = await Promise.all(d.bin.map(enc));
      const f = await saveAs(this.doc.name + '.ppfilm', new Blob([JSON.stringify({ propixel: 'film', v: 1, doc: d })]));
      if (f) {
        this.doc.name = f.name.replace(/\.ppfilm$/, '');
        this.ctx.setTitle(this.doc.name);
        toast(`Saved ${f.name}.`, { kind: 'ok' });
      }
    } catch (e) {
      fail('Could not save.')(e);
    }
  }
  private async openProject(r: FileRef) {
    try {
      const j = JSON.parse(await textOf(r));
      if (j.propixel !== 'film') throw new Error('This is not a Video Editor project.');
      const lost = new Set<string>(),
        fix = async (q: any) => {
          if (q?.data) return refFromBlob(await (await fetch(q.data)).blob(), q.name);
          if (q?.path && desktop && !(await desktop.call('exists', q.path))) lost.add(q.name);
          return q;
        };
      for (const t of j.doc.tracks) for (const c of t.clips) c.ref = c.ref && (await fix(c.ref));
      j.doc.bin = await Promise.all((j.doc.bin ?? []).map(fix));
      this.setDoc(j.doc);
      if (lost.size)
        toast(`Missing: ${[...lost].join(', ')}. Put the files back where they were and open the project again.`, { kind: 'bad', ms: 12000 });
    } catch (e) {
      fail('Could not open the project.')(e);
    }
  }

  // ---------- Playback ----------
  toggle() {
    if (this.player.playing) {
      this.player.pause();
      this.media.pause();
      this.paintPlay();
      this.seek(this.snapT(this.time));
      return;
    }
    const end = filmLength(this.doc);
    if (!end) {
      toast('Add a video first.');
      return;
    }
    if (this.time >= end - 0.05) this.player.seek(0);
    void this.player.play(this.player.time).then(() => this.paintPlay());
  }
  private paintPlay() {
    const p = this.player.playing;
    fill(this.playB, icon(p ? 'pause' : 'play'));
    this.playB.setAttribute('aria-label', p ? 'Pause' : 'Play');
  }
  seek(t: number) {
    this.player.seek(clamp(this.snapT(t), 0, Math.max(filmLength(this.doc), 0) + 3600));
    this.draw();
    this.syncKeys();
  }
  step(n: number) {
    if (this.player.playing) this.toggle();
    this.seek(this.snapT(this.time) + n / this.doc.fps);
  }
  private layout() {
    const r = this.stage.getBoundingClientRect(),
      d = this.doc,
      m = 14,
      s = Math.min((r.width - m * 2) / d.w, (r.height - m * 2) / d.h);
    if (s <= 0 || !r.width) return;
    const w = Math.round(d.w * s),
      hh = Math.round(d.h * s);
    for (const e of [this.screen, this.ov])
      Object.assign(e.style, { width: w + 'px', height: hh + 'px', left: (r.width - w) / 2 + 'px', top: (r.height - hh) / 2 + 'px' });
  }
  draw = frame(() => {
    this.paint();
    this.drawLane();
  });
  private paint() {
    const d = this.doc,
      k = Math.min(1, Math.max(320 / d.w, this.quality * (this.player.playing ? 1 : 1))),
      W = Math.round((d.w * k) / 2) * 2,
      H = Math.round((d.h * k) / 2) * 2;
    if (this.work.width !== W || this.work.height !== H || this.screen.width !== W || this.screen.height !== H) {
      this.work.width = W;
      this.work.height = H;
      this.screen.width = W;
      this.screen.height = H;
    }
    const t = this.time,
      p = this.player.playing;
    this.media.ahead(d, t, p);
    this.comp.render(d, t, this.xctx, W, H, (c) => this.media.get(c, t, p));
    const x = this.screen.getContext('2d')!;
    x.drawImage(this.work, 0, 0);
    this.want = t;
    this.handles();
    this.scope();
  }
  private tick() {
    const p = this.player,
      t = p.time;
    if (p.playing) {
      this.paint();
      const X = this.X(t),
        w = this.lane.clientWidth;
      if (X > w * 0.94 || X < 0) this.ox = Math.max(0, t - (w * 0.08) / this.px);
      this.drawLane();
      this.syncKeys();
    }
    const f = this.doc.fps,
      n = Math.floor(t * f + 0.001);
    this.clock.textContent = `${time(t)}:${String(Math.floor(n - Math.floor(t + 0.0005) * f + 0.001) < 0 ? 0 : Math.floor(n - Math.floor(t + 0.0005) * f + 0.001)).padStart(2, '0')}  /  ${time(filmLength(this.doc))}`;
    const x = this.meters.getContext('2d')!,
      v = clamp((toDb(p.level()) + 60) / 60, 0, 1),
      H = 200;
    x.fillStyle = '#000';
    x.fillRect(0, 0, 12, H);
    for (let i = 0; i < 40; i++) {
      const q = i / 40;
      x.fillStyle = q < v ? (q > 0.95 ? '#e5483b' : q > 0.8 ? '#d9a441' : '#aeb6ba') : '#1c2022';
      x.fillRect(1, H - 5 - i * 5, 10, 4);
    }
  }
  private async full() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await this.stage.requestFullscreen().catch(() => {});
  }
  private async still() {
    const d = this.doc,
      c = new OffscreenCanvas(d.w, d.h),
      t = this.time;
    this.comp.render(d, t, c.getContext('2d')!, d.w, d.h, (k) => this.media.get(k, t, false));
    try {
      const f = await saveAs(`${d.name} ${time(t).replace(/:/g, '.')}.png`, await encodeCanvas(c, { type: 'png', quality: 100 }));
      if (f) {
        shelf.add([f], true);
        toast(`Saved ${f.name}. It is also on the Shelf.`, { kind: 'ok' });
      }
    } catch (e) {
      fail('Could not save the frame.')(e);
    }
  }
  private pickNeutral() {
    if (!this.one()) return;
    this.picking = !this.picking;
    this.stage.classList.toggle('picking', this.picking);
    if (this.picking) toast('Click something in the picture that should be neutral grey or white.');
  }

  // ---------- Picture handles ----------
  private handles() {
    const c = this.one(),
      t = this.time;
    if (
      !c ||
      this.player.playing ||
      c.kind === 'adjust' ||
      c.media === 'audio' ||
      t < c.t ||
      t >= c.t + c.dur ||
      this.page !== 'edit' ||
      this.sel.size > 1
    ) {
      this.ov.replaceChildren();
      return;
    }
    const lt = t - c.t,
      W = this.ov.clientWidth,
      H = this.ov.clientHeight,
      s = valueAt(c, 's', lt) / 100;
    let bw = W,
      bh = H;
    if (c.kind === 'media' && c.w && c.h) {
      const f = (c.fit === 'fill' ? Math.max : Math.min)(W / c.w, H / c.h);
      bw = c.w * f;
      bh = c.h * f;
    }
    if (c.kind === 'title') {
      const q = c.title!,
        z = (q.size * H) / 1080,
        x = this.xctx;
      x.save();
      x.font = `${q.weight} ${z}px "${q.font}"`;
      (x as any).letterSpacing = (q.spacing * H) / 1080 + 'px';
      const ls = q.text.split('\n');
      bw = Math.max(...ls.map((l) => x.measureText(l).width)) + z * 0.4;
      bh = ls.length * z * 1.18 + z * 0.1;
      x.restore();
    }
    let b = this.ov.firstElementChild as HTMLElement;
    if (!b) {
      b = h(
        'div',
        { class: 'fm-box' },
        ...['nw', 'ne', 'se', 'sw'].map((q) => h('i', { class: 'ch ' + q, 'data-h': 's' })),
        h('i', { class: 'fm-rot', 'data-h': 'r' }),
      );
      this.ov.append(b);
    }
    Object.assign(b.style, {
      width: bw * s + 'px',
      height: bh * s + 'px',
      left: W / 2 + (valueAt(c, 'x', lt) / 100) * W + 'px',
      top: H / 2 + (valueAt(c, 'y', lt) / 100) * H + 'px',
      transform: `translate(-50%,-50%) rotate(${valueAt(c, 'r', lt)}deg)`,
    });
  }
  setProp(c: FClip, p: Prop, v: number) {
    const lt = clamp(this.time - c.t, 0, c.dur),
      k = c.kf[p];
    if (!k?.length) {
      c.xf[p] = v;
      return;
    }
    const i = k.findIndex((q) => Math.abs(q[0] - lt) < 0.5 / this.doc.fps);
    if (i >= 0) k[i][1] = v;
    else {
      k.push([lt, v, 'soft']);
      k.sort((a, b) => a[0] - b[0]);
    }
  }
  private stageEvents() {
    this.stage.addEventListener('pointerdown', (e) => {
      const r = this.ov.getBoundingClientRect(),
        W = r.width,
        H = r.height,
        u = (e.clientX - r.left) / W,
        v = (e.clientY - r.top) / H;
      if (this.picking) {
        this.picking = false;
        this.stage.classList.remove('picking');
        const c = this.one();
        if (!c || u < 0 || v < 0 || u > 1 || v > 1) return;
        const px = this.xctx.getImageData(Math.floor(u * this.work.width), Math.floor(v * this.work.height), 1, 1).data;
        void import('../core/engine').then(({ solveWb }) => {
          const dev = c.dev ? clone(c.dev) : defaults(),
            a = solveWb(...([px[0], px[1], px[2]].map((q) => Math.pow(q / 255, 2.2)) as [number, number, number]));
          dev.temp = clamp(dev.temp + a.temp, -100, 100);
          dev.tint = clamp(dev.tint + a.tint, -100, 100);
          this.change('White balance', () => (c.dev = dev));
          this.adj.sync();
        });
        return;
      }
      const hd = (e.target as HTMLElement).dataset.h;
      if (!hd && !(e.target as HTMLElement).closest('.fm-box')) {
        const t = this.time;
        const l = this.videos()
          .reverse()
          .flatMap((tr) => (tr.hide || tr.lock ? [] : tr.clips.filter((c) => t >= c.t && t < c.t + c.dur && c.kind !== 'adjust' && !c.off2)));
        this.sel = new Set(l[0] && this.page === 'edit' ? [l[0].id] : [...this.sel]);
        this.drawInsp();
        this.draw();
        if (!l[0]) return;
      }
      const c = this.one();
      if (!c || this.page !== 'edit') return;
      this.stage.setPointerCapture(e.pointerId);
      const lt = this.time - c.t,
        x0 = valueAt(c, 'x', lt),
        y0 = valueAt(c, 'y', lt),
        s0 = valueAt(c, 's', lt),
        r0 = valueAt(c, 'r', lt),
        cx = r.left + W / 2 + (x0 / 100) * W,
        cy = r.top + H / 2 + (y0 / 100) * H,
        d0 = Math.hypot(e.clientX - cx, e.clientY - cy),
        a0 = Math.atan2(e.clientY - cy, e.clientX - cx);
      let moved = false;
      const mv = (m: PointerEvent) => {
          if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 3) return;
          moved = true;
          if (hd === 's') this.setProp(c, 's', clamp((s0 * Math.hypot(m.clientX - cx, m.clientY - cy)) / Math.max(4, d0), 1, 1000));
          else if (hd === 'r') {
            let a = r0 + ((Math.atan2(m.clientY - cy, m.clientX - cx) - a0) * 180) / Math.PI;
            if (m.shiftKey) a = Math.round(a / 15) * 15;
            this.setProp(c, 'r', a);
          } else {
            let x = x0 + ((m.clientX - e.clientX) / W) * 100,
              y = y0 + ((m.clientY - e.clientY) / H) * 100;
            if (m.shiftKey) Math.abs(x - x0) > Math.abs(y - y0) ? (y = y0) : (x = x0);
            if (this.snapOn) {
              if (Math.abs(x) < 1) x = 0;
              if (Math.abs(y) < 1) y = 0;
            }
            this.setProp(c, 'x', x);
            this.setProp(c, 'y', y);
          }
          this.syncKeys();
          this.draw();
        },
        up = () => {
          this.stage.removeEventListener('pointermove', mv);
          this.stage.removeEventListener('pointerup', up);
          if (moved) this.commit('Move in picture');
        };
      this.stage.addEventListener('pointermove', mv);
      this.stage.addEventListener('pointerup', up);
    });
    this.stage.addEventListener('dblclick', () => {
      if (this.one()?.kind === 'title') this.insp.querySelector('textarea')?.focus();
    });
  }
  private scope(force = false) {
    if (this.scopeW.hidden || (!force && this.scopeN++ % 3)) return;
    const s = this.scopeC,
      q = s.getContext('2d', { willReadFrequently: true })!;
    q.drawImage(this.work, 0, 0, 256, 144);
    const p = q.getImageData(0, 0, 256, 144).data,
      x = this.scopes.getContext('2d')!,
      W = 520,
      H = 150,
      o = x.createImageData(W, H),
      a = o.data;
    for (let i = 3; i < a.length; i += 4) a[i] = 255;
    const put = (X: number, Y: number, r: number, g: number, b: number) => {
      const i = ((Y | 0) * W + (X | 0)) * 4;
      if (i < 0 || i >= a.length) return;
      a[i] = Math.min(255, a[i] + r);
      a[i + 1] = Math.min(255, a[i + 1] + g);
      a[i + 2] = Math.min(255, a[i + 2] + b);
    };
    if (this.scopeKind === 'vector') {
      const R = H / 2 - 4,
        cx = W / 2,
        cy = H / 2;
      for (let i = 0; i < p.length; i += 4) {
        const r = p[i],
          g = p[i + 1],
          b = p[i + 2],
          u = -0.1146 * r - 0.3854 * g + 0.5 * b,
          v = 0.5 * r - 0.4542 * g - 0.0458 * b;
        put(cx + (u / 128) * R, cy - (v / 128) * R, 20 + r / 6, 20 + g / 6, 20 + b / 6);
      }
      x.putImageData(o, 0, 0);
      x.strokeStyle = '#3a4145';
      x.beginPath();
      x.arc(cx, cy, R, 0, 7);
      x.moveTo(cx - R, cy);
      x.lineTo(cx + R, cy);
      x.moveTo(cx, cy - R);
      x.lineTo(cx, cy + R);
      x.stroke();
      x.strokeStyle = '#8a7a62';
      x.beginPath();
      x.moveTo(cx, cy);
      const sk = (123 * Math.PI) / 180;
      x.lineTo(cx + Math.cos(sk) * R, cy - Math.sin(sk) * R);
      x.stroke();
      return;
    }
    for (let y = 0; y < 144; y++)
      for (let X = 0; X < 256; X++) {
        const i = (y * 256 + X) * 4,
          r = p[i],
          g = p[i + 1],
          b = p[i + 2],
          Y = (v: number) => H - 6 - (v / 255) * (H - 12);
        if (this.scopeKind === 'wave') {
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          put(4 + X * 2, Y(l), 34, 37, 39);
          put(5 + X * 2, Y(l), 34, 37, 39);
        } else {
          const w = (W - 16) / 3 / 256;
          put(2 + X * w, Y(r), 70, 14, 12);
          put(8 + (W - 16) / 3 + X * w, Y(g), 10, 58, 22);
          put(14 + ((W - 16) * 2) / 3 + X * w, Y(b), 18, 34, 84);
        }
      }
    x.putImageData(o, 0, 0);
    x.fillStyle = '#343b3f';
    for (const v of [0, 0.25, 0.5, 0.75, 1]) x.fillRect(0, H - 6 - v * (H - 12), W, 1);
  }

  // ---------- Timeline drawing ----------
  private X(t: number) {
    return (t - this.ox) * this.px;
  }
  private sec(x: number) {
    return Math.max(0, this.ox + x / this.px);
  }
  private rowAt(y: number) {
    return this.rows().find((r) => y >= RULER + r.y - this.oy && y < RULER + r.y + r.h - this.oy) ?? null;
  }
  fit() {
    const l = filmLength(this.doc),
      w = this.lane.clientWidth;
    if (!l || !w) return;
    this.px = clamp((w - 60) / l, 0.02, 800);
    this.ox = 0;
    this.draw();
  }
  zoom(k: number, x = clamp(this.X(this.time), 0, this.lane.clientWidth)) {
    const t = this.sec(x);
    this.px = clamp(this.px * k, 0.02, 3000);
    this.ox = Math.max(0, t - x / this.px);
    this.draw();
  }
  private snap(t: number, skip: Set<string>) {
    t = this.snapT(t);
    if (!this.snapOn) return t;
    const r = 9 / this.px;
    let d = r,
      best = t;
    const c = [0, this.time, ...this.doc.markers.map((m) => m.t)];
    for (const tr of this.doc.tracks) for (const q of tr.clips) if (!skip.has(q.id)) c.push(q.t, q.t + q.dur);
    for (const v of c)
      if (Math.abs(v - t) < d) {
        d = Math.abs(v - t);
        best = v;
      }
    return Math.max(0, best);
  }
  private wave(c: FClip): Source | null {
    const k = c.ref!.id;
    if (!this.srcs.has(k)) {
      this.srcs.set(k, null);
      void loadSource(c.ref!, 0, () => this.draw()).then(
        (s) => {
          this.srcs.set(k, s);
          this.draw();
        },
        () => {},
      );
    }
    return this.srcs.get(k) ?? null;
  }
  private drawLane() {
    const w = this.lane.clientWidth,
      H = this.lane.clientHeight,
      k = devicePixelRatio || 1;
    if (!w) return;
    if (this.cv.width !== Math.round(w * k) || this.cv.height !== Math.round(H * k)) {
      this.cv.width = Math.round(w * k);
      this.cv.height = Math.round(H * k);
    }
    const x = this.cv.getContext('2d')!;
    x.setTransform(k, 0, 0, k, 0, 0);
    x.fillStyle = '#0a0b0c';
    x.fillRect(0, 0, w, H);
    x.textBaseline = 'middle';
    const d = this.doc;
    this.heads.style.transform = `translateY(${-this.oy}px)`;
    const rows = this.rows();
    for (const r of rows) {
      const y = RULER + r.y - this.oy;
      x.fillStyle = r.tr.kind === 'video' ? '#121516' : '#0f1211';
      x.fillRect(0, y, w, r.h - 1);
      for (const c of r.tr.clips) this.drawClip(x, r.tr, c, y, r.h, w);
    }
    if (!rows.some((r) => r.tr.clips.length)) {
      x.fillStyle = '#5d6468';
      x.font = '14px \"Segoe UI\", Selawik, sans-serif';
      x.fillText('Drop video, pictures and sound here', 18, RULER + this.vh);
    }
    x.fillStyle = '#131516';
    x.fillRect(0, 0, w, RULER);
    const st = [1 / d.fps, 5 / d.fps, 0.5, 1, 2, 5, 10, 30, 60, 300, 600, 1800, 3600].find((s) => s * this.px > 74) ?? 7200;
    x.font = '11px "B612 Mono", monospace';
    for (let n = Math.floor(this.ox / st); this.X(n * st) < w; n++) {
      const X = Math.round(this.X(n * st));
      x.fillStyle = '#4a5256';
      x.fillRect(X, 14, 1, 12);
      for (let i = 1; i < 5; i++) x.fillRect(Math.round(X + (i * st * this.px) / 5), 21, 1, 5);
      x.fillStyle = '#8c9499';
      x.fillText(time(n * st) + (st < 1 ? ':' + String(Math.round(((n * st) % 1) * d.fps)).padStart(2, '0') : ''), X + 4, 12);
    }
    if (this.inP >= 0 || this.outP >= 0) {
      const a = Math.max(0, this.inP),
        b = this.outP >= 0 ? this.outP : filmLength(d);
      x.fillStyle = 'rgba(217,164,65,.45)';
      x.fillRect(this.X(a), 0, (b - a) * this.px, 5);
    }
    for (const m of d.markers) {
      x.fillStyle = '#d9a441';
      const X = this.X(m.t);
      x.fillRect(X, 5, 1, H);
      x.beginPath();
      x.moveTo(X - 5, 3);
      x.lineTo(X + 5, 3);
      x.lineTo(X, 11);
      x.fill();
      x.font = '12px \"Segoe UI\", Selawik, sans-serif';
      x.fillText(m.name, X + 7, 8);
    }
    x.fillStyle = '#000';
    x.fillRect(0, RULER - 1, w, 1);
    const pt = Math.round(this.X(this.time));
    x.fillStyle = '#fff';
    x.fillRect(pt, 0, 1, H);
    x.beginPath();
    x.moveTo(pt - 5, 0);
    x.lineTo(pt + 6, 0);
    x.lineTo(pt + 6, 7);
    x.lineTo(pt + 0.5, 13);
    x.lineTo(pt - 5, 7);
    x.fill();
    if (this.guide >= 0) {
      x.fillStyle = '#d9a441';
      x.fillRect(this.X(this.guide), RULER, 1, H);
    }
    if (this.box) {
      x.strokeStyle = '#fff';
      x.strokeRect(...this.box);
    }
  }
  private guide = -1;
  private drawClip(x: CanvasRenderingContext2D, tr: FTrack, c: FClip, y: number, hh: number, w: number) {
    const X = this.X(c.t),
      W = Math.max(2, c.dur * this.px - 1),
      col = COL[c.kind === 'media' ? c.media! : c.kind],
      s = this.sel.has(c.id);
    if (X > w || X + W < 0) return;
    hh -= 3;
    y += 1;
    x.save();
    x.beginPath();
    x.rect(X, y, W, hh);
    x.clip();
    x.globalAlpha = tr.hide || c.off2 || (tr.kind === 'audio' && tr.mute) ? 0.35 : 1;
    x.fillStyle = '#202527';
    x.fillRect(X, y, W, hh);
    const wh = c.media === 'audio' ? hh - 14 : c.hasAudio && !c.mute ? Math.round(hh * 0.3) : 0,
      vh = hh - 14 - (c.media === 'audio' ? 0 : wh),
      top = y + 14;
    if (c.kind === 'media' && c.media !== 'audio') {
      const tw = Math.max(12, (vh * (c.w ?? 16)) / (c.h || 9));
      if (c.media === 'image') {
        const im = this.thumbs.get(c.ref!.id);
        if (im) for (let i = Math.max(0, Math.floor(-X / tw)); i * tw < W && X + i * tw < w; i++) x.drawImage(im, X + i * tw, top, tw, vh);
        else if (im === undefined) {
          this.thumbs.set(c.ref!.id, null);
          void thumb(c.ref!)
            .then((u) => {
              const i = new Image();
              i.onload = () => {
                this.thumbs.set(c.ref!.id, i);
                this.draw();
              };
              i.src = u;
            })
            .catch(() => {});
        }
      } else {
        const im = this.media.strip(c.ref!, c.len ?? c.dur);
        if (im) {
          const n = Math.round(im.width / 112),
            fw = vh * (112 / 63);
          for (let i = Math.max(0, Math.floor(-X / fw)); i * fw < W && X + i * fw < w; i++) {
            const st = c.off + ((i + 0.5) * fw * c.rate) / this.px,
              f = clamp(Math.floor((st / (c.len || 1)) * n), 0, n - 1);
            x.drawImage(im, f * 112, 0, 112, 63, X + i * fw, top, fw, vh);
          }
        }
        const st = this.media.proxyState(c.ref!);
        if (st && st.path === null) {
          x.fillStyle = 'rgba(0,0,0,.6)';
          x.fillRect(X, top, W, vh);
          x.fillStyle = '#d9a441';
          x.fillRect(X, top + vh - 3, W * st.p, 3);
        }
      }
    } else if (c.kind !== 'media') {
      x.fillStyle = col;
      x.globalAlpha *= 0.28;
      x.fillRect(X, top, W, vh);
      x.globalAlpha /= 0.28;
      x.fillStyle = '#d9dde0';
      x.font = '13px \"Segoe UI\", Selawik, sans-serif';
      x.fillText(c.kind === 'title' ? c.title!.text.replace(/\n/g, ' ') : '', Math.max(X, 0) + 7, top + vh / 2);
    }
    if (wh && c.ref) {
      const q = this.wave(c);
      x.fillStyle = '#171b1c';
      x.fillRect(X, y + hh - wh, W, wh);
      x.fillStyle = COL.audio;
      if (q?.peaks) drawPeaks(x, q.peaks, c.off, c.off + c.dur * c.rate, X, y + hh - wh, W, wh, db(c.gain), Math.max(0, -X), Math.min(W, w - X));
    }
    x.fillStyle = 'rgba(0,0,0,.45)';
    if (c.fadeIn && wh) {
      x.beginPath();
      x.moveTo(X, y + hh - wh);
      x.lineTo(X + c.fadeIn * this.px, y + hh - wh);
      x.lineTo(X, y + hh);
      x.fill();
    }
    if (c.fadeOut && wh) {
      x.beginPath();
      x.moveTo(X + W, y + hh - wh);
      x.lineTo(X + W - c.fadeOut * this.px, y + hh - wh);
      x.lineTo(X + W, y + hh);
      x.fill();
    }
    x.fillStyle = s ? '#cfd5d8' : col;
    x.fillRect(X, y, W, 14);
    x.fillStyle = '#0d0f10';
    x.font = '600 11.5px \"Segoe UI\", Selawik, sans-serif';
    x.fillText(c.name + (c.rate !== 1 ? `  ${Math.round(c.rate * 100)}%` : '') + (c.dev ? '  ◐' : ''), Math.max(X, 0) + 5, y + 7.5);
    for (const [t, left] of [
      [c.tin, true],
      [c.tout, false],
    ] as [Trans | null, boolean][])
      if (t) {
        const tw = t.dur * this.px,
          tx = left ? X : X + W - tw;
        x.fillStyle = 'rgba(217,221,224,.32)';
        x.fillRect(tx, top, tw, vh);
        x.strokeStyle = '#fff';
        x.lineWidth = 1;
        x.beginPath();
        x.moveTo(tx, left ? top + vh : top);
        x.lineTo(tx + tw, left ? top : top + vh);
        x.stroke();
        if (tw > 50) {
          x.fillStyle = '#fff';
          x.font = '11px \"Segoe UI\", Selawik, sans-serif';
          x.fillText(TRANS.find((q) => q.id === t.id)?.name ?? '', tx + 5, top + 9);
        }
      }
    for (const l of Object.values(c.kf))
      for (const q of l ?? []) {
        x.fillStyle = '#fff';
        x.save();
        x.translate(X + q[0] * this.px, y + hh - 5);
        x.rotate(Math.PI / 4);
        x.fillRect(-2.5, -2.5, 5, 5);
        x.restore();
      }
    if (s) {
      x.strokeStyle = '#fff';
      x.lineWidth = 2;
      x.strokeRect(X + 1, y + 1, W - 2, hh - 2);
    }
    x.restore();
  }
  private thumbs = new Map<string, HTMLImageElement | null>();
  private drawHeads() {
    fill(
      this.heads,
      this.rows().map(({ tr, h: hh }) => {
        const f = (k: 'hide' | 'mute' | 'solo' | 'lock', l: string, a: string, b: string) =>
          btn(l, () => this.change(l, () => (tr[k] = !tr[k])), { icon: tr[k] ? b : a, iconOnly: true });
        return h(
          'div',
          {
            class: 'fm-head' + (tr.lock ? ' lock' : ''),
            style: { height: hh + 'px' },
            oncontextmenu: (e: MouseEvent) => {
              e.preventDefault();
              menu({ x: e.clientX, y: e.clientY }, [
                { label: 'Rename', run: () => void prompt('Rename track', tr.name).then((n) => n && this.change('Rename', () => (tr.name = n))) },
                { label: 'Solo', checked: tr.solo, run: () => this.change('Solo', () => (tr.solo = !tr.solo)) },
                {
                  label: 'Close all gaps',
                  run: () =>
                    this.change('Close gaps', () => {
                      let t = 0;
                      for (const c of tr.clips) {
                        c.t = t;
                        t += c.dur;
                      }
                    }),
                },
                {
                  label: 'Delete track',
                  icon: 'trash-2',
                  disabled: this.doc.tracks.filter((q) => q.kind === tr.kind).length < 2,
                  run: () =>
                    this.change('Delete track', () => {
                      this.doc.tracks = this.doc.tracks.filter((q) => q !== tr);
                    }),
                },
              ]);
            },
          },
          h('b', { class: 'clip-t grow' }, tr.name),
          f('lock', tr.lock ? 'Unlock track' : 'Lock track', 'lock-open', 'lock'),
          tr.kind === 'video' && f('hide', tr.hide ? 'Show track' : 'Hide track', 'eye', 'eye-off'),
          f('mute', tr.mute ? 'Turn sound on' : 'Mute track', 'volume-2', 'volume-x'),
        );
      }),
    );
  }

  // ---------- Timeline editing ----------
  private hit(X: number, Y: number): Hit | null {
    const r = this.rowAt(Y);
    if (!r) return null;
    for (const c of [...r.tr.clips].reverse()) {
      const a = this.X(c.t),
        b = a + c.dur * this.px;
      if (X < a - 2 || X > b + 2) continue;
      const y = Y - (RULER + r.y - this.oy);
      if (y > 14) {
        if (c.tin && Math.abs(X - (a + c.tin.dur * this.px)) < 5) return { c, tr: r.tr, part: 'tin' };
        if (c.tout && Math.abs(X - (b - c.tout.dur * this.px)) < 5) return { c, tr: r.tr, part: 'tout' };
      }
      const e = Math.min(8, (b - a) / 4);
      return { c, tr: r.tr, part: X < a + e ? 'l' : X > b - e ? 'r' : 'body' };
    }
    return null;
  }
  private setTool(t: 'select' | 'blade' | 'slip') {
    this.tool = t;
    Object.entries(this.toolB).forEach(([k, b]) => b.setAttribute('aria-pressed', String(k === t)));
  }
  private timeline() {
    const cv = this.cv,
      at = (e: MouseEvent) => {
        const r = cv.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top];
      };
    let mv: null | ((x: number, y: number, e: PointerEvent) => void) = null,
      up: null | (() => void) = null;
    cv.style.touchAction = 'none';
    cv.onpointerdown = (e) => {
      if (e.button === 2) return;
      cv.setPointerCapture(e.pointerId);
      const [X, Y] = at(e);
      if (e.button === 1) {
        const o = this.ox,
          p = this.oy;
        mv = (x, y) => {
          this.ox = Math.max(0, o - (x - X) / this.px);
          this.oy = this.lim(p - (y - Y));
          this.draw();
        };
        return;
      }
      if (Y < RULER) {
        const go = (x: number) => this.seek(this.sec(x));
        if (this.player.playing) this.toggle();
        go(X);
        mv = go;
        return;
      }
      const g = this.hit(X, Y);
      if (!g) {
        if (!e.shiftKey) this.sel.clear();
        const had = new Set(this.sel);
        mv = (x, y) => {
          this.box = [Math.min(X, x), Math.min(Y, y), Math.abs(x - X), Math.abs(y - Y)];
          const [a, b, w, hh] = this.box;
          this.sel = new Set(had);
          for (const r of this.rows()) {
            const ry = RULER + r.y - this.oy;
            if (ry < b + hh && ry + r.h > b)
              r.tr.clips.forEach((c) => {
                if (this.X(c.t) < a + w && this.X(c.t + c.dur) > a) this.sel.add(c.id);
              });
          }
          this.draw();
        };
        up = () => {
          if (!this.box) this.seek(this.sec(X));
          this.box = null;
          this.drawInsp();
          this.draw();
        };
        return;
      }
      const { c, tr, part } = g;
      if (tr.lock) {
        toast(`${tr.name} is locked.`);
        return;
      }
      if (this.tool === 'blade') {
        const t = this.snapT(this.sec(X));
        if (t > c.t && t < c.t + c.dur) this.change('Cut', () => this.cut(c, tr, t));
        return;
      }
      if (e.shiftKey) this.sel.has(c.id) ? this.sel.delete(c.id) : this.sel.add(c.id);
      else if (!this.sel.has(c.id)) this.sel = new Set([c.id]);
      this.drawInsp();
      this.draw();
      let moved = false;
      const t0 = this.sec(X),
        me = { ...c, tin: c.tin && { ...c.tin }, tout: c.tout && { ...c.tout } },
        o = this.picked()
          .filter((p) => !p.tr.lock)
          .map((p) => ({ ...p, t: p.c.t, tr0: p.tr, vi: this.kindRows(p.tr.kind).indexOf(p.tr) })),
        max = c.media === 'video' || c.media === 'audio' ? (c.len ?? 1e9) : 1e9,
        nextT = Math.min(...tr.clips.filter((q) => q !== c && q.t >= c.t + c.dur - 0.001).map((q) => q.t), 1e9),
        prevE = Math.max(...tr.clips.filter((q) => q !== c && q.t + q.dur <= c.t + 0.001).map((q) => q.t + q.dur), 0),
        later = tr.clips.filter((q) => q !== c && q.t >= c.t + c.dur - 0.001).map((q) => ({ q, t: q.t })),
        rip = this.magnet && tr === this.videos()[0];
      let copied = false;
      mv = (x, y, m) => {
        if (!moved && Math.abs(x - X) + Math.abs(y - Y) < 4) return;
        moved = true;
        const dt = this.sec(x) - t0,
          sk = this.sel;
        if (part === 'tin') {
          c.tin!.dur = clamp(this.snapT((x - this.X(c.t)) / this.px), 2 / this.doc.fps, c.dur);
          this.draw();
          return;
        }
        if (part === 'tout') {
          c.tout!.dur = clamp(this.snapT((this.X(c.t + c.dur) - x) / this.px), 2 / this.doc.fps, c.dur);
          this.draw();
          return;
        }
        if (this.tool === 'slip' && part === 'body') {
          if (max < 1e8) c.off = clamp(me.off - dt * c.rate, 0, Math.max(0, max - c.dur * c.rate));
          this.draw();
          return;
        }
        if (part === 'l') {
          let n = this.snap(me.t + dt, sk);
          n = clamp(n, max < 1e8 ? me.t - me.off / c.rate : 0, me.t + me.dur - 1 / this.doc.fps);
          if (!rip) n = Math.max(n, prevE);
          else n = Math.max(n, me.t - me.off / c.rate);
          const d = n - me.t;
          c.off = max < 1e8 ? me.off + d * c.rate : me.off;
          c.dur = me.dur - d;
          if (rip) {
            c.t = me.t;
            later.forEach((q) => (q.q.t = q.t - d));
          } else c.t = n;
          this.guide = c.t;
          if (Object.keys(c.kf).length) for (const k of Object.keys(me.kf) as Prop[]) c.kf[k] = me.kf[k]!.map((q) => [q[0] - d, q[1], q[2]] as Key);
          this.draw();
          return;
        }
        if (part === 'r') {
          let n = this.snap(me.t + me.dur + dt, sk);
          n = clamp(n, c.t + 1 / this.doc.fps, max < 1e8 ? c.t + (max - c.off) / c.rate : 1e9);
          if (!rip) n = Math.min(n, nextT);
          c.dur = n - c.t;
          if (rip) later.forEach((q) => (q.q.t = q.t + c.dur - me.dur));
          this.guide = n;
          this.draw();
          return;
        }
        if (m.altKey && !copied) {
          copied = true;
          const ids = new Set<string>();
          o.forEach((q) => {
            const n = { ...structuredClone(q.c), id: uid('k') };
            q.c.t = q.t;
            q.tr.clips.push(n);
            ids.add(n.id);
            q.c = n;
          });
          this.sel = ids;
        }
        const lead = o.find((q) => q.t === me.t) ?? o[0],
          min = Math.min(...o.map((q) => q.t)),
          nt = me.t + dt,
          a = this.snap(nt, this.sel),
          b = this.snap(nt + me.dur, this.sel) - me.dur,
          f = Math.abs(a - nt) <= Math.abs(b - nt) ? a : b,
          ds = Math.max(this.snapT(f) - me.t, -min);
        void lead;
        this.guide = f === a ? a : b + me.dur;
        const row = this.rowAt(y);
        let dv = 0;
        if (row && row.tr.kind === tr.kind) dv = this.kindRows(tr.kind).indexOf(row.tr) - this.kindRows(tr.kind).indexOf(tr0);
        else if (tr.kind === 'video' && y < RULER - this.oy + 2) {
          /* above the top track */
        }
        for (const q of o) {
          q.c.t = q.t + ds;
          const ks = this.kindRows(q.tr0.kind),
            to = ks[clamp(q.vi + (q.tr0.kind === tr.kind ? dv : 0), 0, ks.length - 1)];
          if (to && !to.lock && to !== q.tr) {
            q.tr.clips = q.tr.clips.filter((z) => z !== q.c);
            to.clips.push(q.c);
            q.tr = to;
          }
        }
        this.draw();
      };
      const tr0 = tr;
      up = () => {
        this.guide = -1;
        if (!moved) return;
        if (part === 'body' && this.tool !== 'slip') {
          const keep = this.sel;
          for (const q of o) this.carve(q.tr, q.c.t, q.c.t + q.c.dur, keep);
          if (this.magnet && !copied) {
            const v1 = this.videos()[0];
            if (o.some((q) => q.tr === v1 || q.tr0 === v1)) this.pack(v1);
          }
        }
        this.commit(
          part === 'body'
            ? this.tool === 'slip'
              ? 'Slip'
              : copied
                ? 'Copy clip'
                : 'Move clip'
            : part === 'tin' || part === 'tout'
              ? 'Transition length'
              : 'Trim',
        );
      };
    };
    cv.onpointermove = (e) => {
      const [X, Y] = at(e);
      if (mv) {
        mv(X, Y, e);
        return;
      }
      const g = this.hit(X, Y);
      cv.style.cursor =
        Y < RULER
          ? 'pointer'
          : !g
            ? 'default'
            : this.tool === 'blade'
              ? 'crosshair'
              : g.part === 'body'
                ? this.tool === 'slip'
                  ? 'ew-resize'
                  : 'grab'
                : 'col-resize';
    };
    cv.onpointerup = cv.onpointercancel = () => {
      up?.();
      mv = up = null;
      this.draw();
    };
    cv.oncontextmenu = (e) => {
      e.preventDefault();
      const [X, Y] = at(e),
        g = this.hit(X, Y);
      if (g && !this.sel.has(g.c.id)) {
        this.sel = new Set([g.c.id]);
        this.drawInsp();
        this.draw();
      }
      menu(
        { x: e.clientX, y: e.clientY },
        g
          ? this.clipMenu(g)
          : [
              { label: 'Paste', disabled: !this.clipb.length, key: `${modKey}+V`, run: () => this.paste() },
              {
                label: 'Close this gap',
                run: () => {
                  const r = this.rowAt(Y);
                  if (r)
                    this.change('Close gap', () => {
                      const t = this.sec(X),
                        a = Math.max(0, ...r.tr.clips.filter((c) => c.t + c.dur <= t).map((c) => c.t + c.dur)),
                        n = r.tr.clips.filter((c) => c.t >= t);
                      if (n.length) {
                        const d = Math.min(...n.map((c) => c.t)) - a;
                        n.forEach((c) => (c.t -= d));
                      }
                    });
                },
              },
              { label: 'Add a marker', key: 'M', run: () => this.marker() },
            ],
      );
    };
    this.lane.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const [X] = at(e);
        if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-clamp(e.deltaY, -120, 120) * 0.003), X);
        else if (e.altKey) {
          const k = e.deltaY < 0 ? 1.12 : 1 / 1.12;
          this.vh = clamp(this.vh * k, 34, 200);
          this.ah = clamp(this.ah * k, 28, 160);
          this.drawHeads();
          this.draw();
        } else if (e.shiftKey) {
          this.oy = this.lim(this.oy + e.deltaY);
          this.draw();
        } else {
          this.ox = Math.max(0, this.ox + (e.deltaX || e.deltaY) / this.px);
          this.draw();
        }
      },
      { passive: false },
    );
    this.lane.addEventListener('dragover', (e) => {
      e.preventDefault();
      const [X] = at(e);
      this.guide = this.snap(this.sec(X), new Set());
      this.drawLane();
    });
    this.lane.addEventListener('dragleave', () => {
      this.guide = -1;
      this.draw();
    });
    this.lane.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const [X, Y] = at(e),
        t = this.snap(this.sec(X), new Set()),
        r = this.rowAt(Y);
      this.guide = -1;
      const tag = e.dataTransfer!.getData('text/x-film');
      if (tag) {
        this.dropTag(tag, t, r?.tr ?? null, this.hit(X, Y));
        return;
      }
      void dropRefs(e).then(async (fs) => {
        const g = await this.addFiles(fs);
        await this.append(g, t, r?.tr ?? (Y > RULER && fs.some((f) => f.kind !== 'audio') ? null : null));
      });
    });
  }
  private kindRows(k: 'video' | 'audio') {
    return k === 'video' ? this.videos().reverse() : this.audios();
  }
  private lim(v: number) {
    const r = this.rows(),
      l = r[r.length - 1];
    return clamp(v, 0, Math.max(0, (l ? l.y + l.h : 0) + RULER + 24 - this.lane.clientHeight));
  }
  private pack(t: FTrack) {
    t.clips.sort((a, b) => a.t - b.t);
    let at = 0;
    for (const c of t.clips) {
      c.t = at;
      at += c.dur;
    }
  }
  private cut(c: FClip, tr: FTrack, t: number) {
    const d = t - c.t,
      n: FClip = {
        ...structuredClone(c),
        id: uid('k'),
        t,
        dur: c.dur - d,
        off: c.media === 'image' || c.kind !== 'media' ? c.off : c.off + d * c.rate,
        tin: null,
        fadeIn: 0,
      };
    for (const k of Object.keys(n.kf) as Prop[]) {
      const v = valueAt(c, k, d);
      n.kf[k] = [[0, v, 'soft'] as Key, ...n.kf[k]!.filter((q) => q[0] > d + 1e-4).map((q) => [q[0] - d, q[1], q[2]] as Key)];
      c.kf[k] = [...c.kf[k]!.filter((q) => q[0] < d - 1e-4), [d, v, 'soft'] as Key];
    }
    c.dur = d;
    c.tout = null;
    c.fadeOut = 0;
    tr.clips.push(n);
    return n;
  }
  split() {
    const t = this.snapT(this.time),
      l = (this.sel.size ? this.picked() : this.doc.tracks.flatMap((tr) => tr.clips.map((c) => ({ c, tr })))).filter(
        ({ c, tr }) => !tr.lock && t > c.t + 0.001 && t < c.t + c.dur - 0.001,
      );
    if (!l.length) {
      toast('Move the playhead over a clip to cut it.');
      return;
    }
    this.change('Cut', () => {
      this.sel = new Set(l.map(({ c, tr }) => this.cut(c, tr, t).id));
    });
  }
  del(close = false) {
    const p = this.picked().filter((q) => !q.tr.lock);
    if (!p.length) return;
    this.change('Delete', () => {
      for (const { c, tr } of p) {
        tr.clips = tr.clips.filter((q) => q !== c);
        if (close || (this.magnet && tr === this.videos()[0]))
          tr.clips.forEach((q) => {
            if (q.t >= c.t + c.dur - 0.002) q.t -= c.dur;
          });
      }
    });
  }
  addTrans(id: string, c0?: FClip) {
    const p = c0 ? this.byId(c0.id) : null;
    let l = p ? [p] : this.picked();
    if (!l.length) {
      const t = this.time;
      l = this.videos()
        .flatMap((tr) => tr.clips.filter((c) => prevOf(tr, c)).map((c) => ({ c, tr })))
        .sort((a, b) => Math.abs(a.c.t - t) - Math.abs(b.c.t - t))
        .slice(0, 1);
    }
    l = l.filter(({ tr }) => tr.kind === 'video');
    if (!l.length) {
      toast('Select a clip, or put the playhead near a cut.');
      return;
    }
    this.change('Transition', () => {
      for (const { c, tr } of l) {
        const d = Math.min(1, c.dur / 2);
        c.tin = { id, dur: this.snapT(d) || d };
        void tr;
      }
    });
  }
  private marker() {
    void prompt('Name the marker', `Marker ${this.doc.markers.length + 1}`, 'Add').then(
      (n) =>
        n &&
        this.change('Marker', () => {
          this.doc.markers.push({ t: this.time, name: n });
          this.doc.markers.sort((a, b) => a.t - b.t);
        }),
    );
  }
  private copy() {
    const p = this.picked();
    if (!p.length) return;
    const m = Math.min(...p.map((q) => q.c.t));
    this.clipb = p.map(({ c, tr }) => ({
      c: structuredClone(c),
      dt: c.t - m,
      kind: tr.kind,
      ti: this.doc.tracks.filter((t) => t.kind === tr.kind).indexOf(tr),
    }));
    toast(`Copied ${p.length === 1 ? p[0].c.name : p.length + ' clips'}.`);
  }
  private paste() {
    if (!this.clipb.length) return;
    this.change('Paste', () => {
      this.sel.clear();
      for (const q of this.clipb) {
        const ks = this.doc.tracks.filter((t) => t.kind === q.kind),
          tr = ks[q.ti] ?? ks[0],
          n = { ...structuredClone(q.c), id: uid('k'), t: this.snapT(this.time) + q.dt };
        this.carve(tr, n.t, n.t + n.dur, this.sel);
        tr.clips.push(n);
        this.sel.add(n.id);
      }
    });
  }
  private clipMenu({ c, tr }: Hit): (MenuItem | false)[] {
    const v = c.media === 'video',
      f = (l: string, n: string, a: (i: string) => Promise<string[]> | string[], k = 1): MenuItem => ({
        label: l,
        run: () => void this.process(c, n, a, k),
      });
    return [
      { label: 'Cut at the playhead', icon: 'scissors', key: 'S', run: () => this.split() },
      { label: 'Copy', key: `${modKey}+C`, run: () => this.copy() },
      {
        label: 'Copy the look',
        disabled: !c.dev,
        run: () => {
          this.look = c.dev && clone(c.dev);
          toast('Copied the look.');
        },
      },
      {
        label: 'Paste the look',
        disabled: !this.look,
        run: () => this.change('Paste look', () => this.picked().forEach((p) => (p.c.dev = clone(this.look!)))),
      },
      {
        label: c.off2 ? 'Turn on' : 'Turn off',
        key: 'D',
        run: () => this.change('Turn off', () => this.picked().forEach((p) => (p.c.off2 = !c.off2))),
      },
      { label: 'Rename', run: () => void prompt('Rename clip', c.name).then((n) => n && this.change('Rename', () => (c.name = n))) },
      { sep: true, label: '' },
      v &&
        !!c.hasAudio && {
          label: 'Move the sound to its own track',
          run: () =>
            this.change('Move sound', () => {
              const a = this.audios().find((t) => !t.lock && !t.clips.some((q) => q.t < c.t + c.dur && q.t + q.dur > c.t)) ?? this.addTrack('audio');
              a.clips.push({ ...structuredClone(c), id: uid('k'), media: 'audio', dev: null, tin: null, tout: null, kf: {} });
              c.mute = true;
            }),
        },
      v && { label: 'Freeze this frame for 2 seconds', run: () => void this.freeze(c, tr) },
      !!desktop &&
        v && {
          label: 'Improve',
          icon: 'sparkles',
          sub: [
            f('Steady a shaky clip', 'steady', async (i) => {
              await ffmpeg([
                ...this.cutArgs(c),
                '-i',
                i,
                '-vf',
                `vidstabdetect=shakiness=7:accuracy=12:result=${c.id}.trf`,
                '-an',
                '-f',
                'null',
                '-',
              ]);
              return ['-vf', `vidstabtransform=input=${c.id}.trf:smoothing=24:interpol=bicubic:crop=black:zoom=3`];
            }),
            f('Clean up grain and noise', 'clean', () => ['-vf', 'hqdn3d=5:4:8:7']),
            f(
              'Smooth slow motion, half speed',
              'slow',
              () => [
                '-vf',
                `setpts=2*PTS,minterpolate=fps=${Math.max(24, Math.round(this.doc.fps))}:mi_mode=mci:mc_mode=aobmc:vsbmc=1`,
                '-af',
                'atempo=0.5',
              ],
              2,
            ),
            f('Play backwards', 'backwards', () => ['-vf', 'reverse', '-af', 'areverse']),
          ],
        },
      !!c.ref && { label: 'Send to another app', icon: 'share-2', run: () => sendMenu(this.cv, [c.ref!], 'film') },
      { sep: true, label: '' },
      { label: 'Delete', icon: 'trash-2', run: () => this.del() },
      { label: 'Delete and close the gap', key: 'Delete', run: () => this.del(true) },
    ];
  }
  private look: Develop | null = null;
  private cutArgs(c: FClip) {
    return ['-ss', String(c.off), '-t', String(c.dur * c.rate)];
  }
  private async process(c: FClip, note: string, a: (i: string) => Promise<string[]> | string[], k: number) {
    if (!c.ref?.path) return;
    const p = progress(`${c.name}: ${note}`);
    try {
      const src = 'in:' + c.ref.path,
        extra = await a(src),
        out = await keepPath('videos', `${c.name} (${note}).mov`);
      await ffmpeg(
        [
          ...this.cutArgs(c),
          '-i',
          src,
          ...(c.hasAudio ? extra : extra.filter((x, i) => x !== '-af' && extra[i - 1] !== '-af')),
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '12',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'pcm_s16le',
          'out:' + out,
        ],
        (s) => p.set(s / (c.dur * c.rate * k)),
        p.signal,
      );
      const r = await refFromPath(out),
        i = await mediaInfo(r);
      this.doc.bin.push(r);
      this.change(note, () => {
        const q = this.byId(c.id);
        if (!q) return;
        const d = i.duration - q.c.dur;
        Object.assign(q.c, { ref: r, off: 0, rate: 1, len: i.duration, dur: i.duration, w: i.width, h: i.height });
        if (Math.abs(d) > 0.05)
          q.tr.clips.forEach((z) => {
            if (z !== q.c && z.t > q.c.t) z.t += d;
          });
      });
      this.drawBin();
    } catch (e) {
      fail('Could not change the clip.')(e);
    } finally {
      p.done();
    }
  }
  private async freeze(c: FClip, tr: FTrack) {
    const t = this.snapT(this.time);
    if (t <= c.t || t >= c.t + c.dur) {
      toast('Move the playhead over the clip first.');
      return;
    }
    const pic = this.media.get(c, t, false);
    if (!pic) return;
    const cv = new OffscreenCanvas(pic.w, pic.h);
    cv.getContext('2d')!.drawImage(pic.src, 0, 0);
    const b = await cv.convertToBlob({ type: 'image/png' }),
      n = `${c.name} still.png`,
      r = desktop ? await writePath(await keepPath('pictures', n), b) : refFromBlob(b, n);
    this.change('Freeze frame', () => {
      const f = this.clip({
        name: c.name + ' still',
        ref: r,
        media: 'image',
        w: pic.w,
        h: pic.h,
        t,
        dur: 2,
        xf: { ...c.xf },
        fit: c.fit,
        crop: { ...c.crop },
        dev: c.dev && clone(c.dev),
      });
      this.cut(c, tr, t);
      tr.clips.forEach((q) => {
        if (q.t >= t - 0.001) q.t += 2;
      });
      tr.clips.push(f);
      this.sel = new Set([f.id]);
    });
  }
  private dropTag(tag: string, t: number, tr: FTrack | null, g: Hit | null) {
    const [k, v] = tag.split(':');
    if (k === 'trans') {
      if (g) {
        const l = t - g.c.t > g.c.dur / 2;
        if (l) {
          const nx = g.tr.clips.find((q) => prevOf(g.tr, q) === g.c);
          if (nx) this.addTrans(v, nx);
          else this.change('Transition', () => (g.c.tout = { id: v, dur: Math.min(1, g.c.dur / 2) }));
        } else this.addTrans(v, g.c);
      }
      return;
    }
    this.addMade(k, +v, t, tr?.kind === 'video' ? tr : null);
  }
  /** Adds a title, colour or adjustment layer above the video. */
  addMade(k: string, i: number, t = this.snapT(this.time), tr: FTrack | null = null) {
    const n = k === 'title' ? TITLES[i] : null,
      c =
        k === 'title'
          ? this.clip({ kind: 'title', name: n!.name, dur: n!.dur ?? 4, title: TITLE(n!.s), xf: { x: 0, y: 0, s: 100, r: 0, op: 100, ...n!.xf } })
          : k === 'solid'
            ? this.clip({ kind: 'solid', name: 'Colour', color: '#20262a' })
            : k === 'grad'
              ? this.clip({ kind: 'solid', name: 'Gradient', color: '#2c3a44', color2: '#0b0d0e' })
              : this.clip({ kind: 'adjust', name: 'Adjustment layer', dev: defaults() });
    c.t = t;
    if (!tr) {
      const vs = this.videos(),
        free = vs.slice(1).find((q) => !q.lock && !q.clips.some((z) => z.t < t + c.dur && z.t + z.dur > t));
      tr = free ?? this.addTrack('video');
    }
    this.change(`Add ${c.name.toLowerCase()}`, () => {
      this.carve(tr!, t, t + c.dur, new Set());
      tr!.clips.push(c);
      this.sel = new Set([c.id]);
    });
  }

  // ---------- Panels ----------
  setPage(p: 'edit' | 'colour') {
    this.page = p;
    this.pageSeg.sync();
    this.left.hidden = p === 'colour';
    this.scopeW.hidden = p !== 'colour';
    this.scopeW.parentElement!.classList.toggle('colour', p === 'colour');
    if (p === 'colour' && !this.one()) {
      const t = this.time,
        c = this.videos()
          .reverse()
          .flatMap((q) => q.clips)
          .find((q) => q.kind === 'media' && t >= q.t && t < q.t + q.dur);
      if (c) this.sel = new Set([c.id]);
    }
    this.drawInsp();
    this.layout();
    this.draw();
  }
  private drawBin() {
    if (this.binTab === 'media') {
      const l = this.doc.bin;
      fill(
        this.bin,
        h(
          'div',
          { class: 'row fm-add' },
          btn(
            'Add files',
            () =>
              void pickFiles({
                filters: [
                  {
                    name: 'Media',
                    extensions: [...FILTERS.video.extensions, ...FILTERS.audio.extensions, ...FILTERS.pictures.extensions, 'srt', 'vtt'],
                  },
                  FILTERS.all,
                ],
              }).then((r) => this.addFiles(r)),
            { icon: 'plus' },
          ),
          shelf.items.length > 0 && btn('From the Shelf', () => void this.addFiles(shelf.items), { icon: 'layers' }),
        ),
        l.length
          ? h(
              'div',
              { class: 'fm-grid' },
              l.map((r) => {
                const th = h('div', { class: 'th' }, icon(r.kind === 'audio' ? 'audio-lines' : 'film'));
                if (r.kind !== 'audio')
                  void thumb(r)
                    .then((u) => {
                      th.style.backgroundImage = `url("${u}")`;
                      th.classList.add('has');
                    })
                    .catch(() => {});
                const du = h('span', { class: 'num fm-dur' });
                if (r.kind === 'video' || r.kind === 'audio')
                  void mediaInfo(r)
                    .then((i) => (du.textContent = time(i.duration)))
                    .catch(() => {});
                return h(
                  'div',
                  {
                    class: 'fm-item',
                    draggable: true,
                    title: r.name,
                    ondragstart: (e: DragEvent) => dragRefs(e, [r]),
                    ondblclick: () => void this.append([r]),
                    oncontextmenu: (e: MouseEvent) => {
                      e.preventDefault();
                      menu({ x: e.clientX, y: e.clientY }, [
                        { label: 'Add to the end', run: () => void this.append([r]) },
                        { label: 'Add at the playhead', run: () => void this.append([r], this.time) },
                        { label: 'Send to another app', run: () => sendMenu({ x: e.clientX, y: e.clientY }, [r], 'film') },
                        {
                          label: 'Remove from this list',
                          run: () => {
                            this.doc.bin = this.doc.bin.filter((q) => q !== r);
                            this.drawBin();
                          },
                        },
                      ]);
                    },
                  },
                  th,
                  du,
                  btn('Add to the film', () => void this.append([r]), { icon: 'plus', iconOnly: true }),
                  h('span', { class: 'clip-t' }, r.name),
                );
              }),
            )
          : h('p', { class: 'dim pad' }, 'Drop video, sound and photos here, RAW included. Double-click a file to add it to the film.'),
      );
      return;
    }
    const card = (name: string, tag: string, f: () => void, pre?: Node) =>
      h(
        'button',
        {
          type: 'button',
          class: 'fm-card',
          draggable: true,
          ondragstart: (e: DragEvent) => {
            e.dataTransfer!.setData('text/x-film', tag);
            e.dataTransfer!.effectAllowed = 'copy';
          },
          onclick: f,
        },
        pre ?? icon('blend'),
        h('span', null, name),
      );
    if (this.binTab === 'titles') {
      fill(
        this.bin,
        h(
          'div',
          { class: 'fm-cards' },
          TITLES.map((t, i) => {
            const c = h('canvas', { width: 176, height: 99 }),
              o = new OffscreenCanvas(176, 99),
              x = o.getContext('2d')!;
            const q = this.clip({ kind: 'title', dur: 4, title: TITLE(t.s), xf: { x: 0, y: 0, s: 100, r: 0, op: 100, ...t.xf } }),
              d: FilmDoc = { ...blank(), tracks: [{ ...newTrack('video', 1), clips: [q] }] };
            const at = t.s.roll ? 2.2 : 2;
            void document.fonts.load(`600 40px "${q.title!.font}"`).then(() => {
              this.comp.render(d, at, x, 176, 99, () => null);
              c.getContext('2d')!.drawImage(o, 0, 0);
            });
            return card(t.name, 'title:' + i, () => this.addMade('title', i), c);
          }),
        ),
        h('p', { class: 'dim pad' }, 'To add subtitles from an SRT file, drop it on the timeline.'),
      );
      return;
    }
    if (this.binTab === 'trans') {
      fill(
        this.bin,
        h(
          'div',
          { class: 'fm-cards' },
          TRANS.map((t) => {
            const c = h('canvas', { width: 176, height: 99 }),
              o = new OffscreenCanvas(176, 99),
              x = o.getContext('2d')!,
              mk = (n: number, a: string, b: string, id?: string) =>
                this.clip({ kind: 'solid', color: a, color2: b, t: n, dur: 1, tin: id ? { id, dur: 1 } : null }),
              d: FilmDoc = {
                ...blank(),
                tracks: [{ ...newTrack('video', 1), clips: [mk(0, '#dfe4e6', '#7f8a90'), mk(1, '#3c474e', '#14181a', t.id)] }],
              };
            const p = (k: number) => {
              this.comp.render(d, 1 + k, x, 176, 99, () => null);
              c.getContext('2d')!.drawImage(o, 0, 0);
            };
            p(0.45);
            const cd = card(t.name, 'trans:' + t.id, () => this.addTrans(t.id), c);
            let r = 0;
            cd.onpointerenter = () => {
              const s = performance.now(),
                f = () => {
                  p((((performance.now() - s) / 1100) % 1) * 0.98);
                  r = requestAnimationFrame(f);
                };
              f();
            };
            cd.onpointerleave = () => {
              cancelAnimationFrame(r);
              p(0.45);
            };
            return cd;
          }),
        ),
        h('p', { class: 'dim pad' }, 'Drag one onto a cut, or select a clip and click.'),
      );
      return;
    }
    fill(
      this.bin,
      h(
        'div',
        { class: 'fm-cards' },
        card('Adjustment layer', 'adjust:0', () => this.addMade('adjust', 0), icon('sliders-horizontal')),
        card('Colour', 'solid:0', () => this.addMade('solid', 0), icon('square')),
        card('Gradient', 'grad:0', () => this.addMade('grad', 0), icon('blend')),
      ),
      h('p', { class: 'dim pad' }, 'An adjustment layer changes the colour of everything under it.'),
    );
  }
  private syncKeys() {
    this.sy.forEach((f) => f());
  }
  private prop(c: FClip, p: Prop, l: string, min: number, max: number, def: number, unit = '') {
    const v = () => valueAt(c, p, clamp(this.time - c.t, 0, c.dur)),
      s: SliderEl = slider(l, {
        min,
        max,
        value: Math.round(v() * 10) / 10,
        def,
        unit,
        step: p === 's' || p === 'r' ? 0.5 : 1,
        onInput: (n) => {
          this.setProp(c, p, n);
          this.draw();
        },
        onCommit: () => {
          this.push(l);
          this.keep();
          mark();
        },
      });
    if (!this.ctx.pro) {
      this.sy.push(() => s.set(Math.round(v() * 10) / 10));
      return s;
    }
    const here = () => c.kf[p]?.findIndex((k) => Math.abs(k[0] - (this.time - c.t)) < 0.6 / this.doc.fps) ?? -1,
      k = btn(
        'Keyframe: set a value at this moment',
        (e) => {
          const i = here();
          if ((e as MouseEvent).altKey && i >= 0) return;
          this.change('Keyframe', () => {
            const l = (c.kf[p] ??= []);
            if (i >= 0) {
              l.splice(i, 1);
              if (!l.length) {
                c.xf[p] = v();
                delete c.kf[p];
              }
            } else {
              l.push([clamp(this.time - c.t, 0, c.dur), v(), 'soft']);
              l.sort((a, b) => a[0] - b[0]);
            }
          });
        },
        { icon: 'diamond', iconOnly: true, cls: 'kfb' },
      );
    k.oncontextmenu = (e) => {
      e.preventDefault();
      const i = here();
      menu({ x: e.clientX, y: e.clientY }, [
        ...(['soft', 'line', 'hold'] as const).map((z) => ({
          label: { soft: 'Smooth', line: 'Steady', hold: 'Jump' }[z],
          checked: i >= 0 && c.kf[p]![i][2] === z,
          disabled: i < 0,
          run: () => this.change('Keyframe', () => (c.kf[p]![i][2] = z)),
        })),
        {
          label: 'Remove all keyframes',
          disabled: !c.kf[p],
          run: () =>
            this.change('Remove keyframes', () => {
              c.xf[p] = v();
              delete c.kf[p];
            }),
        },
      ]);
    };
    const nav = (d: number) => {
      const l = (c.kf[p] ?? []).map((q) => q[0] + c.t),
        t = this.time,
        n = d > 0 ? l.find((q) => q > t + 0.01) : [...l].reverse().find((q) => q < t - 0.01);
      if (n !== undefined) this.seek(n);
    };
    const mark = () => {
      k.classList.toggle('on', here() >= 0);
      k.classList.toggle('has', !!c.kf[p]?.length);
    };
    mark();
    this.sy.push(() => {
      s.set(Math.round(v() * 10) / 10);
      mark();
    });
    return h(
      'div',
      { class: 'kf' },
      s,
      btn('Earlier keyframe', () => nav(-1), { icon: 'chevron-left', iconOnly: true, cls: 'kfn' }),
      k,
      btn('Later keyframe', () => nav(1), { icon: 'chevron-right', iconOnly: true, cls: 'kfn' }),
    );
  }
  private num(l: string, get: () => number, set: (v: number) => void, min: number, max: number, def: number, unit = '', step = 1) {
    return slider(l, {
      min,
      max,
      step,
      def,
      value: get(),
      unit,
      onInput: (v) => {
        set(v);
        this.draw();
      },
      onCommit: () => {
        this.push(l);
        this.keep();
      },
    });
  }
  drawInsp() {
    this.sy = [];
    const c = this.one(),
      pro = this.ctx.pro;
    if (!c) {
      fill(
        this.insp,
        h(
          'div',
          { class: 'pad dim' },
          this.page === 'colour' ? 'Select a clip on the timeline to change its colour.' : 'Select a clip to change it.',
        ),
        this.page === 'edit' &&
          section(
            this.doc.name,
            [
              h(
                'dl',
                { class: 'info' },
                h('dt', null, 'Size'),
                h('dd', null, `${this.doc.w} × ${this.doc.h}`),
                h('dt', null, 'Frame rate'),
                h('dd', null, String(this.doc.fps)),
                h('dt', null, 'Length'),
                h('dd', null, time(filmLength(this.doc))),
              ),
              btn('Film settings', () => this.settings(), { cls: 'small' }),
            ],
            { id: 'fm-doc' },
          ),
      );
      return;
    }
    if (this.page === 'colour') {
      if (c.kind === 'title' || c.kind === 'solid' || c.media === 'audio') {
        fill(this.insp, h('p', { class: 'pad dim' }, 'Select a video, picture or adjustment layer to change its colour.'));
        return;
      }
      if (this.adj.el.parentElement !== this.insp) fill(this.insp, this.adj.el);
      this.adj.sync();
      return;
    }
    const P: any[] = [];
    const vis = c.media !== 'audio',
      C = (l: string, get: () => string, set: (v: string) => void) =>
        h(
          'div',
          { class: 'field' },
          h('span', { class: 'dim' }, l),
          h('input', {
            type: 'color',
            value: get().slice(0, 7),
            'aria-label': l,
            oninput: (e: Event) => {
              set((e.target as HTMLInputElement).value);
              this.draw();
            },
            onchange: () => this.commit(l),
          }),
        );
    if (c.kind === 'title') {
      const t = c.title!,
        ta = h('textarea', { class: 'text', rows: 3, 'aria-label': 'Title text' }) as HTMLTextAreaElement;
      ta.value = t.text;
      ta.oninput = () => {
        t.text = ta.value;
        this.draw();
      };
      ta.onchange = () => this.commit('Title text');
      P.push(
        section(
          'Text',
          [
            ta,
            h(
              'div',
              { class: 'field' },
              select(
                'Font',
                [...new Set([t.font, ...FONTS])].map((f) => ({ id: f, label: f })),
                t.font,
                (v) => this.change('Font', () => (t.font = v)),
              ),
              h('input', {
                type: 'color',
                value: t.color,
                'aria-label': 'Text colour',
                oninput: (e: Event) => {
                  t.color = (e.target as HTMLInputElement).value;
                  this.draw();
                },
                onchange: () => this.commit('Text colour'),
              }),
            ),
            this.num(
              'Size',
              () => t.size,
              (v) => (t.size = v),
              10,
              600,
              130,
            ),
            segmented(
              [
                { id: 'left', label: 'Left', icon: 'text-align-start' },
                { id: 'center', label: 'Centre', icon: 'text-align-center' },
                { id: 'right', label: 'Right', icon: 'text-align-end' },
              ],
              () => t.align,
              (v) => this.change('Align', () => (t.align = v as 'left')),
            ),
            h(
              'div',
              { class: 'field' },
              h('span', { class: 'dim' }, 'Movement'),
              select(
                'Movement',
                ANIMS.map((a) => ({ id: a.id, label: a.name })),
                t.anim,
                (v) => this.change('Movement', () => (t.anim = v)),
              ),
            ),
          ],
          { id: 'fm-t' },
        ),
        section(
          'Text style',
          [
            this.num(
              'Weight',
              () => t.weight,
              (v) => (t.weight = Math.round(v / 100) * 100),
              100,
              900,
              600,
            ),
            this.num(
              'Letter spacing',
              () => t.spacing,
              (v) => (t.spacing = v),
              -20,
              120,
              0,
            ),
            this.num(
              'Shadow',
              () => t.shadow,
              (v) => (t.shadow = v),
              0,
              100,
              20,
            ),
            this.num(
              'Outline',
              () => t.outline,
              (v) => (t.outline = v),
              0,
              40,
              0,
            ),
            t.outline > 0 &&
              C(
                'Outline colour',
                () => t.outlineColor,
                (v) => (t.outlineColor = v),
              ),
            toggle(
              'Box behind the text',
              () => !!t.box,
              (v) => this.change('Box', () => (t.box = v ? '#000000b0' : null)),
            ),
            t.box &&
              C(
                'Box colour',
                () => t.box!,
                (v) => (t.box = v + 'd0'),
              ),
            toggle(
              'Italic',
              () => t.italic,
              (v) => this.change('Italic', () => (t.italic = v)),
            ),
            toggle(
              'Roll up like credits',
              () => t.roll,
              (v) => this.change('Roll', () => (t.roll = v)),
            ),
          ],
          { id: 'fm-ts', open: pro },
        ),
      );
    }
    if (c.kind === 'solid')
      P.push(
        section(
          'Colour',
          [
            C(
              c.color2 ? 'Top' : 'Colour',
              () => c.color!,
              (v) => (c.color = v),
            ),
            c.color2 &&
              C(
                'Bottom',
                () => c.color2!,
                (v) => (c.color2 = v),
              ),
          ],
          { id: 'fm-sol' },
        ),
      );
    if (vis && c.kind !== 'adjust')
      P.push(
        section(
          'Position',
          [
            c.kind === 'media' &&
              segmented(
                [
                  { id: 'fit', label: 'Show all' },
                  { id: 'fill', label: 'Fill the frame' },
                ],
                () => c.fit,
                (v) => this.change('Fit', () => (c.fit = v as 'fit')),
              ),
            this.prop(c, 's', 'Size', 1, 400, 100, '%'),
            this.prop(c, 'x', 'Left and right', -150, 150, 0),
            this.prop(c, 'y', 'Up and down', -150, 150, 0),
            this.prop(c, 'r', 'Turn', -360, 360, 0, '°'),
            this.prop(c, 'op', 'Opacity', 0, 100, 100, '%'),
            h(
              'div',
              { class: 'looks' },
              (
                [
                  ['Slow zoom in', 's', 100, 118],
                  ['Slow zoom out', 's', 118, 100],
                  ['Drift right', 'x', -3, 3],
                  ['Drift left', 'x', 3, -3],
                ] as [string, Prop, number, number][]
              ).map(([l, p, a, b]) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'look',
                    onclick: () =>
                      this.change(l, () => {
                        if (p === 'x') {
                          c.xf.s = 112;
                          delete c.kf.s;
                        }
                        c.kf[p] = [
                          [0, a, 'line'],
                          [c.dur, b, 'line'],
                        ];
                      }),
                  },
                  l,
                ),
              ),
              Object.keys(c.kf).length > 0 &&
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'look',
                    onclick: () =>
                      this.change('Stop movement', () => {
                        c.kf = {};
                        c.xf.x = 0;
                        c.xf.s = 100;
                      }),
                  },
                  'No movement',
                ),
            ),
          ],
          { id: 'fm-p' },
        ),
      );
    if (c.kind === 'adjust')
      P.push(
        section(
          'Adjustment layer',
          [this.prop(c, 'op', 'Amount', 0, 100, 100, '%'), btn('Change the colour', () => this.setPage('colour'), { icon: 'palette' })],
          { id: 'fm-adj' },
        ),
      );
    if (c.kind === 'media' && vis)
      P.push(
        section('Colour', [btn(c.dev ? 'Change the colour' : 'Adjust colour and white balance', () => this.setPage('colour'), { icon: 'palette' })], {
          id: 'fm-c',
        }),
      );
    if (vis && c.kind !== 'adjust' && c.kind !== 'title')
      P.push(
        section(
          'Crop and corners',
          [
            this.num(
              'Left',
              () => c.crop.l,
              (v) => (c.crop.l = Math.min(v, 95 - c.crop.r)),
              0,
              95,
              0,
              '%',
            ),
            this.num(
              'Right',
              () => c.crop.r,
              (v) => (c.crop.r = Math.min(v, 95 - c.crop.l)),
              0,
              95,
              0,
              '%',
            ),
            this.num(
              'Top',
              () => c.crop.t,
              (v) => (c.crop.t = Math.min(v, 95 - c.crop.b)),
              0,
              95,
              0,
              '%',
            ),
            this.num(
              'Bottom',
              () => c.crop.b,
              (v) => (c.crop.b = Math.min(v, 95 - c.crop.t)),
              0,
              95,
              0,
              '%',
            ),
            this.num(
              'Round corners',
              () => c.round,
              (v) => (c.round = v),
              0,
              100,
              0,
            ),
          ],
          { id: 'fm-cr', open: false },
        ),
      );
    if (c.kind === 'media' && vis)
      P.push(
        section(
          'Green screen',
          [
            toggle(
              'Remove a colour',
              () => !!c.key?.on,
              (v) => this.change('Green screen', () => (c.key = { color: '#21b14b', tol: 38, soft: 22, spill: 80, ...c.key, on: v })),
            ),
            c.key?.on &&
              h(
                'div',
                null,
                h(
                  'div',
                  { class: 'row wrap' },
                  h('input', {
                    type: 'color',
                    value: c.key.color,
                    'aria-label': 'Screen colour',
                    oninput: (e: Event) => {
                      c.key!.color = (e.target as HTMLInputElement).value;
                      this.draw();
                    },
                    onchange: () => this.commit('Screen colour'),
                  }),
                  btn('Find the colour', () => this.findKey(c), { cls: 'small' }),
                ),
                this.num(
                  'Strength',
                  () => c.key!.tol,
                  (v) => (c.key!.tol = v),
                  0,
                  100,
                  38,
                ),
                this.num(
                  'Soft edge',
                  () => c.key!.soft,
                  (v) => (c.key!.soft = v),
                  0,
                  100,
                  22,
                ),
                this.num(
                  'Remove colour glow',
                  () => c.key!.spill,
                  (v) => (c.key!.spill = v),
                  0,
                  100,
                  80,
                ),
              ),
          ],
          { id: 'fm-k', open: !!c.key?.on },
        ),
      );
    if (c.media === 'video' || c.media === 'audio')
      P.push(
        section(
          'Speed',
          [
            slider('Speed', {
              min: 10,
              max: 800,
              value: Math.round(c.rate * 100),
              def: 100,
              unit: '%',
              onInput: () => {},
              onCommit: (v) => {
                if (v === Math.round(c.rate * 100)) return;
                this.change('Speed', () => {
                  const tr = this.byId(c.id)!.tr,
                    old = c.dur,
                    src = c.dur * c.rate;
                  c.rate = v / 100;
                  c.dur = this.snapT(src / c.rate) || src / c.rate;
                  for (const q of tr.clips) if (q.t > c.t) q.t += c.dur - old;
                });
              },
            }),
          ],
          { id: 'fm-sp', open: false },
        ),
      );
    if (c.hasAudio && c.kind === 'media')
      P.push(
        section(
          'Sound',
          [
            toggle(
              'Sound on',
              () => !c.mute,
              (v) => this.change('Sound', () => (c.mute = !v)),
            ),
            slider('Volume', {
              min: -40,
              max: 24,
              step: 0.5,
              value: c.gain,
              unit: ' dB',
              onInput: (v) => {
                c.gain = v;
                this.draw();
              },
              onCommit: () => this.commit('Volume'),
            }),
            this.numA(
              'Fade in',
              () => c.fadeIn,
              (v) => (c.fadeIn = v),
              c.dur,
            ),
            this.numA(
              'Fade out',
              () => c.fadeOut,
              (v) => (c.fadeOut = v),
              c.dur,
            ),
            h(
              'div',
              { class: 'looks' },
              SOUND_LOOKS.map((l) =>
                h('button', { type: 'button', class: 'look', onclick: () => this.change(l.name, () => (c.sfx = l.fx())) }, l.name),
              ),
            ),
          ],
          { id: 'fm-s' },
        ),
      );
    if (vis && (c.tin || c.tout))
      P.push(section('Transition', [c.tin && this.transUi(c, 'tin', 'In'), c.tout && this.transUi(c, 'tout', 'Out')], { id: 'fm-tr' }));
    if (pro && vis && c.kind !== 'adjust')
      P.push(
        section(
          'Blend',
          [
            select(
              'Blend mode',
              (
                [
                  ['source-over', 'Normal'],
                  ['screen', 'Screen'],
                  ['multiply', 'Multiply'],
                  ['overlay', 'Overlay'],
                  ['lighter', 'Add'],
                  ['soft-light', 'Soft light'],
                  ['hard-light', 'Hard light'],
                  ['darken', 'Darken'],
                  ['lighten', 'Lighten'],
                  ['color-dodge', 'Colour dodge'],
                  ['color-burn', 'Colour burn'],
                  ['difference', 'Difference'],
                  ['color', 'Colour'],
                  ['luminosity', 'Luminosity'],
                ] as const
              ).map(([id, label]) => ({ id, label })),
              c.blend,
              (v) => this.change('Blend', () => (c.blend = v as GlobalCompositeOperation)),
            ),
          ],
          { id: 'fm-b' },
        ),
      );
    fill(this.insp, h('div', { class: 'fm-name' }, h('b', { class: 'clip-t' }, c.name), h('span', { class: 'num dim' }, `${c.dur.toFixed(2)} s`)), P);
  }
  private numA(l: string, get: () => number, set: (v: number) => void, max: number) {
    return slider(l, {
      min: 0,
      max: Math.max(0.1, Math.min(10, max)),
      step: 0.05,
      value: get(),
      unit: ' s',
      onInput: (v) => {
        set(Math.min(v, max));
        this.draw();
      },
      onCommit: () => this.commit(l),
    });
  }
  private transUi(c: FClip, k: 'tin' | 'tout', l: string) {
    const t = c[k]!;
    return h(
      'div',
      null,
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'dim' }, l),
        select(
          'Transition ' + l,
          TRANS.map((q) => ({ id: q.id, label: q.name })),
          t.id,
          (v) => this.change('Transition', () => (t.id = v)),
        ),
        btn('Remove transition', () => this.change('Remove transition', () => (c[k] = null)), { icon: 'x', iconOnly: true }),
      ),
      this.num(
        'Length',
        () => t.dur,
        (v) => (t.dur = Math.min(v, c.dur)),
        0.05,
        Math.max(0.1, Math.min(5, c.dur)),
        1,
        ' s',
        0.05,
      ),
    );
  }
  /** Takes the screen colour from the edges of the picture, where the screen usually is. */
  private findKey(c: FClip) {
    const p = this.media.get(c, clamp(this.time, c.t, c.t + c.dur - 0.01), false);
    if (!p) return;
    const o = new OffscreenCanvas(64, 36),
      x = o.getContext('2d')!;
    x.drawImage(p.src, 0, 0, 64, 36);
    const d = x.getImageData(0, 0, 64, 36).data;
    let r = 0,
      g = 0,
      b = 0,
      n = 0;
    for (let y = 0; y < 30; y++)
      for (const X of [1, 2, 3, 60, 61, 62]) {
        const i = (y * 64 + X) * 4,
          m = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
        if (m < 25) continue;
        r += d[i];
        g += d[i + 1];
        b += d[i + 2];
        n++;
      }
    if (!n) {
      toast('No clear screen colour at the edges. Pick the colour yourself.');
      return;
    }
    this.change(
      'Screen colour',
      () =>
        (c.key!.color =
          '#' +
          [r, g, b]
            .map((v) =>
              Math.round(v / n)
                .toString(16)
                .padStart(2, '0'),
            )
            .join('')),
    );
  }
  settings() {
    const d = this.doc;
    let w = d.w,
      H = d.h,
      f = d.fps;
    const wi = h('input', { class: 'text num', type: 'number', value: String(w), 'aria-label': 'Width' }) as HTMLInputElement,
      hi = h('input', { class: 'text num', type: 'number', value: String(H), 'aria-label': 'Height' }) as HTMLInputElement,
      F = (l: string, ...c: Node[]) => h('div', { class: 'field' }, h('span', null, l), h('div', { class: 'row' }, ...c));
    dialog(
      'Film settings',
      [
        h(
          'div',
          { class: 'form' },
          h(
            'div',
            { class: 'looks' },
            SIZES.map(([n, a, b]) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'look',
                  onclick: () => {
                    wi.value = String(a);
                    hi.value = String(b);
                  },
                },
                n,
              ),
            ),
          ),
          F('Size in pixels', wi, h('span', null, '×'), hi),
          F(
            'Frames a second',
            select(
              'Frames a second',
              RATES.map((r) => ({ id: String(r), label: String(r) })),
              String(f),
              (v) => (f = +v),
            ),
          ),
        ),
      ],
      {
        actions: (c) => [
          btn('Cancel', c),
          btn(
            'Apply',
            () => {
              w = clamp(Math.round(+wi.value / 2) * 2, 16, 8192);
              H = clamp(Math.round(+hi.value / 2) * 2, 16, 8192);
              c();
              this.change('Film settings', () => Object.assign(d, { w, h: H, fps: f }));
            },
            { kind: 'solid' },
          ),
        ],
      },
    );
  }

  // ---------- Export ----------
  async exportDialog() {
    const end = filmLength(this.doc);
    if (!end) {
      toast('There is nothing to export yet.');
      return;
    }
    const d = this.doc,
      has = new Set((await codecList()).encoders.map((e) => e.id)),
      ps = desktop
        ? VIDEO_PRESETS.filter((p) => has.has(p.needs) && !(p.id === 'av1-aom' && has.has('libsvtav1')) && (this.ctx.pro || p.group !== 'Archive'))
        : [];
    let id = load('film.fmt', 'web'),
      size = '1',
      fps = String(d.fps),
      part = this.inP >= 0 || this.outP >= 0 ? 'range' : 'all';
    if (!ps.some((p) => p.id === id)) id = ps[0]?.id ?? '';
    const list = h('div', { class: 'preset-list two' });
    const draw = () => {
      const gs = [...new Set(ps.map((p) => p.group))];
      fill(
        list,
        gs.flatMap((g) => [
          h('h3', { class: 'full' }, g),
          ...ps
            .filter((p) => p.group === g)
            .map((p) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'preset',
                  'aria-pressed': String(p.id === id),
                  onclick: () => {
                    id = p.id;
                    draw();
                  },
                },
                h('b', null, `${p.name}  .${p.ext}`),
                h('span', { class: 'dim' }, p.note),
              ),
            ),
        ]),
      );
    };
    draw();
    const F = (l: string, c: Node) => h('div', { class: 'field' }, h('span', null, l), c),
      sz = (k: number) => `${Math.round((d.w * k) / 2) * 2} × ${Math.round((d.h * k) / 2) * 2}`;
    dialog(
      'Export film',
      [
        h(
          'div',
          { class: 'form' },
          desktop ? list : h('p', { class: 'dim' }, 'Your device picks the best format it can make, usually H.264 in an MP4 file.'),
          F(
            'Size',
            select(
              'Size',
              [2160, 1440, 1080, 720, 480]
                .filter((q) => Math.min(d.w, d.h) > q)
                .map((q) => q / Math.min(d.w, d.h))
                .reduce((a, k) => [...a, { id: String(k), label: sz(k) }], [{ id: '1', label: `${sz(1)}, as edited` }])
                .concat(
                  Math.min(d.w, d.h) < 2160 && desktop
                    ? [{ id: String(2160 / Math.min(d.w, d.h)), label: `${sz(2160 / Math.min(d.w, d.h))}, enlarged to 4K` }]
                    : [],
                ),
              size,
              (v) => (size = v),
            ),
          ),
          F(
            'Frames a second',
            select(
              'Frames a second',
              [...new Set([d.fps, ...RATES])].map((r) => ({ id: String(r), label: String(r) + (r === d.fps ? ', as edited' : '') })),
              fps,
              (v) => (fps = v),
            ),
          ),
          F(
            'Part',
            select(
              'Part',
              [
                { id: 'all', label: `Whole film, ${time(end)}` },
                ...(this.inP >= 0 || this.outP >= 0 ? [{ id: 'range', label: 'Between the In and Out marks' }] : []),
              ],
              part,
              (v) => (part = v),
            ),
          ),
        ),
      ],
      {
        wide: true,
        actions: (c) => [
          btn('Cancel', c),
          btn(
            'Export',
            () => {
              c();
              store('film.fmt', id);
              void this.export(id, +size, +fps, part === 'range' ? Math.max(0, this.inP) : 0, part === 'range' && this.outP > 0 ? this.outP : end);
            },
            { kind: 'solid' },
          ),
        ],
      },
    );
  }
  /** Sends frames the graphics card way even without one, for tests. */
  set fastFrames(on: boolean) {
    setCard(on);
  }
  /** Sends one NV12 frame through both converters, for tests. */
  async roundTrip(b: ArrayBuffer, w: number, h: number) {
    setCard(true);
    const a = new FromNv12(),
      n = Nv12.make(w, h)!,
      c = new OffscreenCanvas(w, h);
    c.getContext('2d')!.drawImage(a.show(b, w, h), 0, 0);
    n.push(c);
    const out = await n.pull(),
      rgb = c.getContext('2d')!.getImageData(0, 0, w, h).data;
    a.dispose();
    n.dispose();
    setCard(null);
    return { out: new Uint8Array(out), rgb };
  }
  async export(id: string, k = 1, fps = this.doc.fps, a = 0, b = filmLength(this.doc), path?: string): Promise<FileRef | null> {
    const p = VIDEO_PRESETS.find((q) => q.id === id) ?? null,
      d = structuredClone(this.doc),
      out = path ?? (desktop && p ? await pickSavePath(d.name + '.' + p.ext) : '');
    if (desktop && !out) return null;
    if (this.player.playing) this.toggle();
    const j = progress(`Exporting ${out ? out.split(/[\\/]/).pop() : d.name}`);
    try {
      const f = await exportFilm(d, {
        from: a,
        to: b,
        w: Math.round((d.w * k) / 2) * 2,
        h: Math.round((d.h * k) / 2) * 2,
        fps,
        preset: p,
        path: out || undefined,
        sound: true,
        on: (v, n) => j.set(v, n),
        signal: j.signal,
        media: this.media,
      });
      if (f) {
        shelf.add([f], true);
        toast(`Saved ${f.name}, ${bytes(f.size)}. It is also on the Shelf.`, {
          kind: 'ok',
          ms: 10000,
          action: f.path ? { label: 'Show in folder', run: () => desktop!.call('reveal', f.path) } : undefined,
        });
      }
      return f;
    } catch (e) {
      fail('The export stopped.')(e);
      return null;
    } finally {
      j.done();
    }
  }

  // ---------- App ----------
  commands(): Command[] {
    return [
      { id: 'play', label: 'Play or pause', key: 'Space', run: () => this.toggle() },
      { id: 'open', label: 'Open files or a project', key: `${modKey}+O`, run: () => void this.pick() },
      { id: 'save', label: 'Save the project', key: `${modKey}+S`, run: () => void this.save() },
      { id: 'exp', label: 'Export', key: `${modKey}+E`, run: () => void this.exportDialog() },
      {
        id: 'new',
        label: 'New film',
        run: () =>
          void ask('Start a new film?', 'Save the current one first if you want to keep it.', 'Start new').then((y) => y && this.setDoc(blank())),
      },
      { id: 'cut', label: 'Cut at the playhead', key: 'S', run: () => this.split() },
      {
        id: 'in',
        label: 'Mark In',
        key: 'I',
        run: () => {
          this.inP = this.time;
          this.draw();
        },
      },
      {
        id: 'out',
        label: 'Mark Out',
        key: 'O',
        run: () => {
          this.outP = this.time;
          this.draw();
        },
      },
      {
        id: 'clr',
        label: 'Clear In and Out',
        run: () => {
          this.inP = this.outP = -1;
          this.draw();
        },
      },
      { id: 'mk', label: 'Add a marker', key: 'M', run: () => this.marker() },
      { id: 'title', label: 'Add a title', run: () => this.addMade('title', 0) },
      { id: 'set', label: 'Film settings', run: () => this.settings() },
      { id: 'edit', label: 'Edit page', key: '1', run: () => this.setPage('edit') },
      { id: 'col', label: 'Colour page', key: '2', run: () => this.setPage('colour') },
      { id: 'still', label: 'Save this frame as a picture', run: () => void this.still() },
    ];
  }
  setPro(p: boolean) {
    this.ctx.pro = p;
    this.adj.setPro(p);
    this.toolB.slip.hidden = !p;
    this.meters.hidden = !p;
    this.drawInsp();
    this.drawBin();
    this.draw();
  }
  key(e: KeyboardEvent): boolean {
    const m = e.ctrlKey || e.metaKey,
      k = e.key.toLowerCase();
    if (m) {
      const f = (
        {
          z: () => (e.shiftKey ? this.redo() : this.undo()),
          y: () => this.redo(),
          c: () => this.copy(),
          x: () => {
            this.copy();
            this.del();
          },
          v: () => this.paste(),
          a: () => {
            this.sel = new Set(this.doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
            this.draw();
            this.drawInsp();
          },
          s: () => void this.save(),
          o: () => void this.pick(),
          e: () => void this.exportDialog(),
        } as Record<string, () => void>
      )[k];
      if (f) {
        f();
        return true;
      }
      return false;
    }
    const edges = () => [...new Set(this.doc.tracks.flatMap((t) => t.clips.flatMap((c) => [c.t, c.t + c.dur])))].sort((a, b) => a - b);
    const f = (
      {
        ' ': () => this.toggle(),
        k: () => this.toggle(),
        a: () => this.setTool('select'),
        v: () => this.setTool('select'),
        b: () => this.setTool('blade'),
        y: () => this.ctx.pro && this.setTool('slip'),
        s: () => this.split(),
        t: () => this.addTrans('dissolve'),
        i: () => {
          this.inP = this.time;
          this.draw();
        },
        o: () => {
          this.outP = this.time;
          this.draw();
        },
        m: () => this.marker(),
        n: () => {
          this.snapOn = !this.snapOn;
          toast(this.snapOn ? 'Snapping on' : 'Snapping off');
        },
        d: () => this.picked().length && this.change('Turn off', () => this.picked().forEach((p) => (p.c.off2 = !p.c.off2))),
        f: () => void this.full(),
        z: () => e.shiftKey && this.fit(),
        1: () => this.setPage('edit'),
        2: () => this.setPage('colour'),
        ',': () => this.step(-1),
        '.': () => this.step(1),
        arrowleft: () => this.step(e.shiftKey ? -Math.round(this.doc.fps) : -1),
        arrowright: () => this.step(e.shiftKey ? Math.round(this.doc.fps) : 1),
        arrowup: () => {
          const t = edges()
            .reverse()
            .find((q) => q < this.time - 0.01);
          this.seek(t ?? 0);
        },
        arrowdown: () => {
          const t = edges().find((q) => q > this.time + 0.01);
          if (t !== undefined) this.seek(t);
        },
        home: () => this.seek(0),
        end: () => this.seek(filmLength(this.doc)),
        delete: () => this.del(!e.shiftKey),
        backspace: () => this.del(!e.shiftKey),
        '+': () => this.zoom(1.5),
        '=': () => this.zoom(1.5),
        '-': () => this.zoom(1 / 1.5),
        escape: () => {
          this.sel.clear();
          this.setTool('select');
          this.drawInsp();
          this.draw();
        },
      } as Record<string, () => unknown>
    )[k];
    if (f) {
      f();
      return true;
    }
    return false;
  }
  resize() {
    this.layout();
    this.draw();
  }
  destroy() {
    cancelAnimationFrame(this.raf);
    this.off.forEach((f) => f());
    this.media.destroy();
    this.comp.dispose();
    this.idle?.dispose();
    this.player.dispose();
  }
}
export default function mount(ctx: AppCtx): AppInstance {
  return new FilmApp(ctx);
}
