import type { AppCtx, AppInstance, Command } from '../core/apps';
import {
  audible,
  autoAt,
  chansOf,
  Clip,
  db,
  docLength,
  drawPeaks,
  Fx,
  FXS,
  fxDef,
  INSTS,
  instOf,
  LAYOUTS,
  loadSource,
  LoudMeter,
  newFx,
  OutMode,
  Player,
  Recorder,
  renderDoc,
  Source,
  SoundDoc,
  SOUND_LOOKS,
  speakerGains,
  toDb,
  Track,
  wavBlob,
} from '../core/audio';
import { AUDIO_PRESETS, AudioPreset, FILTERS, ext } from '../core/formats';
import { kv } from '../core/kv';
import { mediaInfo } from '../core/media';
import {
  codecList,
  desktop,
  Encoder,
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
} from '../core/platform';
import { dropZone, sendMenu, shelf } from '../core/shelf';
import {
  ask,
  btn,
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
  time,
  toast,
  toggle,
} from '../core/ui';
import { MakeView } from './sound-make';
import { NAMES, NotesView, SCALES } from './sound-notes';

const COLORS = ['#9db4c0', '#c2ad8b', '#9abb9f', '#bd969b', '#ab9fc6', '#bdbb8c', '#86b5b0', '#c49d7c'];
const RULER = 26,
  HEAD = 214,
  blank = (): SoundDoc => ({
    name: 'Untitled song',
    bpm: 110,
    beats: 4,
    tracks: [],
    vol: 0,
    fx: [newFx('limit')],
    loop: null,
    loopOn: false,
    markers: [],
    key: 0,
    scale: 'happy',
  });
type Hit = { c: Clip; t: Track; part: 'body' | 'l' | 'r' | 'fi' | 'fo' };

export class SoundApp implements AppInstance {
  doc: SoundDoc = blank();
  player: Player;
  rec: Recorder;
  view: 'make' | 'studio' = 'make';
  lastRec: { clip: string; track: string } | null = null;
  private sel = new Set<string>();
  private track = '';
  private px = 60;
  private ox = 0;
  private oy = 0;
  private th = 78;
  private snapOn = true;
  private grid = 0.25;
  private hist: { doc: SoundDoc; what: string }[] = [];
  private hi = -1;
  private make: MakeView;
  private notes: NotesView;
  private srcs = new Map<string, Source>();
  private bad = new Set<string>();
  private cv = h('canvas', { class: 'sn-c' });
  private lane = h('div', { class: 'sn-lane' }, this.cv);
  private heads = h('div', { class: 'sn-heads' });
  private bottom = h('div', { class: 'sn-bot' });
  private botBody = h('div', { class: 'sn-bot-b' });
  private tab: 'track' | 'notes' | 'mix' | 'space' = 'track';
  private studio: HTMLElement;
  private hub = h('div', { class: 'sn-view' });
  private pos = h('span', { class: 'num sn-pos' }, '0:00.000');
  private barPos = h('span', { class: 'num dim' }, '1.1');
  private playB: HTMLButtonElement;
  private recB: HTMLButtonElement;
  private meterC = h('canvas', { class: 'sn-meter', width: 180, height: 22 });
  private lufs = h('span', { class: 'num sn-lufs', 'data-tip': 'Loudness so far (LUFS), and highest peak' });
  private raf = 0;
  private recAt = 0;
  private recTrack = '';
  private follow = true;
  private clipb: { c: Clip; dt: number; ti: number }[] = [];
  private empty: HTMLElement;
  private tabs;
  private seg;
  private off: (() => void)[] = [];
  private midiHeld = new Map<number, { t: number; v: number }>();
  private taps: number[] = [];
  private input = load('sound.input', '');
  private latency = load('sound.latency', 0);
  private undoB;
  private redoB;

  readonly presets = { AUDIO_PRESETS };
  constructor(public ctx: AppCtx) {
    this.player = new Player(
      () => this.doc,
      (c) => this.source(c),
    );
    this.player.onEnd = () => {
      this.player.pause();
      this.player.seek(0);
      this.paintPlay();
    };
    this.rec = new Recorder(this.player.ctx);
    this.playB = btn('Play', () => this.toggle(), { icon: 'play', iconOnly: true, key: 'Space', cls: 'sn-play' });
    this.recB = btn('Record', () => void this.record(), { icon: 'circle', iconOnly: true, key: 'R', cls: 'sn-rec' });
    this.notes = new NotesView({
      clip: () => {
        const c = this.one();
        return c?.notes ? c : null;
      },
      track: () => this.cur(),
      bpm: () => this.doc.bpm,
      beats: () => this.doc.beats,
      scale: () => ({ key: this.doc.key, n: (SCALES[this.doc.scale] ?? SCALES.all).n }),
      time: () => this.player.time,
      edit: (w) => this.commit(w),
      hit: (p, v) => {
        const t = this.cur();
        if (t) void this.player.hit(t, p, v);
      },
      snap: () => (this.snapOn ? this.grid : 0),
    });
    this.tabs = segmented(
      [
        { id: 'track', label: 'Track' },
        { id: 'notes', label: 'Notes' },
        { id: 'mix', label: 'Mixer' },
        { id: 'space', label: 'Space' },
      ],
      () => this.tab,
      (v) => {
        this.tab = v as typeof this.tab;
        this.drawBottom();
      },
    );
    this.empty = h(
      'div',
      { class: 'empty sn-empty' },
      h('h2', null, 'Start with a sound'),
      h('p', null, 'Drop in music, a recording or a video of any length. ProPixel uses the sound from the video.'),
      h(
        'div',
        { class: 'row' },
        btn('Open sound or video', () => void this.pick(), { kind: 'solid' }),
        btn('Add an instrument', (e) => this.addMenu(e.currentTarget as HTMLElement)),
        btn('Record', () => void this.record()),
      ),
    );
    const bot = h('div', { class: 'sn-bot-w' }, this.bottom);
    this.bottom.append(
      resizer(this.bottom, 'top', 120, 560, () => this.draw()),
      h('div', { class: 'sn-bot-h' }, this.tabs),
      this.botBody,
    );
    this.studio = h(
      'div',
      { class: 'sn-studio' },
      h(
        'div',
        { class: 'sn-main' },
        h(
          'div',
          { class: 'sn-left' },
          h(
            'div',
            { class: 'sn-corner' },
            btn('Add track', (e) => this.addMenu(e.currentTarget as HTMLElement), { icon: 'plus', cls: 'small' }),
          ),
          this.heads,
        ),
        this.lane,
        this.empty,
      ),
      bot,
    );
    this.lane.after(this.empty);
    this.make = new MakeView(this);
    const tempo = h('input', {
      class: 'text num sn-bpm',
      type: 'number',
      min: 30,
      max: 300,
      value: String(this.doc.bpm),
      'aria-label': 'Tempo in beats per minute',
    }) as HTMLInputElement;
    tempo.onchange = () => this.setBpm(+tempo.value);
    this.bpmEl = tempo;
    const loopB = btn(
        'Loop',
        () =>
          this.change('Loop', () => {
            this.doc.loopOn = !this.doc.loopOn;
            if (!this.doc.loop) this.doc.loop = [0, Math.max((60 / this.doc.bpm) * this.doc.beats * 2, 0)];
          }),
        { icon: 'repeat', iconOnly: true, key: 'L' },
      ),
      clickB = btn(
        'Metronome',
        () => {
          this.player.click = !this.player.click;
          clickB.setAttribute('aria-pressed', String(this.player.click));
        },
        { icon: 'metronome', iconOnly: true, key: 'K' },
      );
    this.loopB = loopB;
    const trans = h(
      'div',
      { class: 'sn-tr' },
      btn(
        'Back to start',
        () => {
          this.player.seek(0);
          this.ox = 0;
          this.draw();
        },
        { icon: 'skip-back', iconOnly: true, key: 'Home' },
      ),
      this.playB,
      this.recB,
      loopB,
      h('div', { class: 'sn-time' }, this.pos, this.barPos),
      clickB,
      tempo,
      btn('Tap the tempo', () => this.tap(), { icon: 'hand', iconOnly: true, key: 'T' }),
      h('span', { class: 'grow' }),
      this.lufs,
      this.meterC,
    );
    ctx.root.append(h('div', { class: 'sn' }, this.hub, trans));
    this.hub.append(this.make.el, this.studio);
    this.seg = segmented(
      [
        { id: 'make', label: 'Make' },
        { id: 'studio', label: 'Studio' },
      ],
      () => this.view,
      (v) => this.setView(v as typeof this.view),
    );
    this.undoB = btn('Undo', () => this.undo(), { icon: 'undo-2', iconOnly: true, key: `${modKey}+Z` });
    this.redoB = btn('Redo', () => this.redo(), { icon: 'redo-2', iconOnly: true, key: `${modKey}+Shift+Z` });
    ctx.bar.append(
      this.seg,
      h('span', { class: 'grow' }),
      this.undoB,
      this.redoB,
      btn('Open', () => void this.pick(), { icon: 'folder-open', iconOnly: true, key: `${modKey}+O` }),
      btn('Save the project', () => void this.save(), { icon: 'save', iconOnly: true, key: `${modKey}+S` }),
      btn('Tools', (e) => this.toolsMenu(e.currentTarget as HTMLElement), { icon: 'wrench', iconOnly: true }),
      btn('Export', () => this.exportDialog(), { icon: 'download' }),
    );
    this.events();
    const ro = new ResizeObserver(() => this.draw());
    ro.observe(this.lane);
    this.off.push(() => ro.disconnect());
    dropZone(this.lane, (r, e) => {
      const b = this.lane.getBoundingClientRect();
      void this.addFiles(r, this.snap(this.sec(e.clientX - b.left)), this.trackAt(e.clientY - b.top));
    });
    dropZone(this.make.el, (r) => {
      void this.addFiles(r, 0);
      this.setView('studio');
    });
    dropZone(this.empty, (r) => void this.addFiles(r, 0));
    this.push('New song');
    this.setView(load('sound.view', 'make') as 'make');
    this.setPro(ctx.pro);
    void this.midi();
    const tick = () => {
      this.raf = requestAnimationFrame(tick);
      this.tick();
    };
    tick();
    void kv.get<SoundDoc>('auto:sound').then((d) => {
      if (d?.tracks?.some((t) => t.clips.length) && this.hist.length === 1)
        toast(`Your last song, ${d.name}, was kept.`, { ms: 12000, action: { label: 'Open it', run: () => this.setDoc(d) } });
    });
  }
  private bpmEl!: HTMLInputElement;
  private loopB!: HTMLButtonElement;

  // ---------- Document ----------
  newId = () => uid('k');
  newClip(o: Partial<Clip>): Clip {
    return { id: uid('k'), name: 'Clip', t: 0, dur: 1, off: 0, gain: 0, fadeIn: 0, fadeOut: 0, rate: 1, ...o };
  }
  addTrack(kind: 'audio' | 'notes', name: string, inst = 'piano', select = true): Track {
    const n = this.doc.tracks.length,
      t: Track = {
        id: uid('t'),
        name,
        color: COLORS[n % COLORS.length],
        kind,
        inst,
        vol: 0,
        pan: 0,
        mute: false,
        solo: false,
        arm: false,
        fx: [],
        clips: [],
        auto: [],
        pos: null,
      };
    this.doc.tracks.push(t);
    if (select) this.track = t.id;
    return t;
  }
  cur() {
    return this.doc.tracks.find((t) => t.id === this.track) ?? null;
  }
  clipById(id: string) {
    for (const t of this.doc.tracks) for (const c of t.clips) if (c.id === id) return c;
    return null;
  }
  private trackOf(id: string) {
    return this.doc.tracks.find((t) => t.clips.some((c) => c.id === id)) ?? null;
  }
  private one() {
    const id = [...this.sel][0];
    return id ? this.clipById(id) : null;
  }
  private picked() {
    return [...this.sel].map((id) => ({ c: this.clipById(id)!, t: this.trackOf(id)! })).filter((x) => x.c);
  }
  private push(what: string) {
    this.hist = this.hist.slice(0, this.hi + 1);
    this.hist.push({ doc: structuredClone(this.doc), what });
    if (this.hist.length > 100) this.hist.shift();
    this.hi = this.hist.length - 1;
  }
  begin() {
    /* Edits are recorded when they finish, in commit(). */
  }
  commit(what: string) {
    this.push(what);
    this.refresh();
    this.keep();
  }
  change(what: string, f: () => void) {
    f();
    this.commit(what);
  }
  private keep = debounce(() => void kv.keep('auto:sound', structuredClone(this.doc)), 1500);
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
  setDoc(d: SoundDoc) {
    this.player.pause();
    this.player.seek(0);
    this.doc = d;
    this.sel.clear();
    this.track = d.tracks[0]?.id ?? '';
    this.hist = [];
    this.hi = -1;
    this.lastRec = null;
    this.push('Opened');
    this.ox = 0;
    this.setView('studio');
    this.refresh();
    this.fit();
  }
  private refresh() {
    for (const id of [...this.sel]) if (!this.clipById(id)) this.sel.delete(id);
    if (!this.cur()) this.track = this.doc.tracks[0]?.id ?? '';
    this.player.sync();
    if (this.player.playing) this.reloadSoon();
    this.undoB.disabled = this.hi <= 0;
    this.redoB.disabled = this.hi >= this.hist.length - 1;
    this.bpmEl.value = String(this.doc.bpm);
    this.loopB.setAttribute('aria-pressed', String(this.doc.loopOn));
    this.empty.hidden = this.doc.tracks.length > 0;
    this.ctx.setTitle(this.doc.name);
    if (this.view === 'make') this.make.draw();
    this.drawHeads();
    this.drawBottom();
    this.draw();
  }
  private reloadSoon = debounce(() => {
    if (this.player.playing) this.player.seek(this.player.time);
  }, 60);
  private async source(c: Clip): Promise<Source> {
    const k = c.ref!.id + (c.stream ?? 0);
    try {
      const s = await loadSource(c.ref!, c.stream ?? 0, () => this.draw());
      this.srcs.set(k, s);
      return s;
    } catch (e) {
      if (!this.bad.has(k)) {
        this.bad.add(k);
        fail(`${c.name} could not be read.`)(e);
        this.draw();
      }
      throw e;
    }
  }

  // ---------- Files ----------
  open = (refs: FileRef[]) => {
    const p = refs.find((r) => ext(r.name) === 'ppsound');
    if (p) void this.openProject(p);
    else {
      this.setView('studio');
      void this.addFiles(refs, this.doc.tracks.length ? this.player.time : 0);
    }
  };
  async pick() {
    const r = await pickFiles({
      filters: [
        { name: 'Sound, video and projects', extensions: [...FILTERS.audio.extensions, ...FILTERS.video.extensions, 'ppsound'] },
        FILTERS.all,
      ],
    });
    if (r.length) this.open(r);
  }
  async addFiles(refs: FileRef[], t: number, on: Track | null = null) {
    const good = refs.filter((r) => r.kind === 'audio' || r.kind === 'video');
    if (!good.length) {
      if (refs.length) toast('Sound Studio opens sound and video files.', { kind: 'bad' });
      return;
    }
    for (const r of good) {
      await this.addFile(r, t, undefined, good.length === 1 ? on : null).catch(fail(`Could not open ${r.name}.`));
    }
    if (this.doc.tracks.length === good.length) this.fit();
  }
  async addFile(r: FileRef, t: number, trackName?: string, on: Track | null = null): Promise<Clip> {
    const s = await loadSource(r, 0, () => this.draw());
    this.srcs.set(r.id + 0, s);
    let tr = on?.kind === 'audio' ? on : trackName ? (this.doc.tracks.find((x) => x.name === trackName && x.kind === 'audio') ?? null) : null;
    const n = r.name.replace(/\.[^.]+$/, '');
    tr ??= this.addTrack('audio', trackName ?? n);
    const c = this.newClip({ name: n, ref: r, t, dur: s.duration });
    tr.clips.push(c);
    this.sel = new Set([c.id]);
    this.track = tr.id;
    this.commit(`Add ${n}`);
    return c;
  }
  private async save() {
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
    try {
      const d = structuredClone(this.doc) as any;
      for (const t of d.tracks) for (const c of t.clips) if (c.ref) c.ref = await enc(c.ref);
      const f = await saveAs(this.doc.name + '.ppsound', new Blob([JSON.stringify({ propixel: 'sound', v: 1, doc: d })]));
      if (f) {
        this.doc.name = f.name.replace(/\.ppsound$/, '');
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
      if (j.propixel !== 'sound') throw new Error('This is not a Sound Studio project.');
      const lost: string[] = [];
      for (const t of j.doc.tracks)
        for (const c of t.clips) {
          if (c.ref?.data) c.ref = refFromBlob(await (await fetch(c.ref.data)).blob(), c.ref.name);
          else if (c.ref?.path && desktop && !(await desktop.call('exists', c.ref.path))) lost.push(c.ref.name);
        }
      this.setDoc({ ...blank(), ...j.doc });
      if (lost.length)
        toast(`Missing: ${lost.join(', ')}. Put the files back where they were and open the project again.`, { kind: 'bad', ms: 12000 });
    } catch (e) {
      fail('Could not open the project.')(e);
    }
  }

  // ---------- Transport ----------
  setView(v: 'make' | 'studio') {
    this.view = v;
    store('sound.view', v);
    this.seg.sync();
    this.make.el.hidden = v !== 'make';
    this.studio.hidden = v !== 'studio';
    if (v === 'make') this.make.draw();
    this.draw();
    this.drawBottom();
  }
  toggle() {
    if (this.rec.active) {
      void this.record();
      return;
    }
    if (this.player.playing) {
      this.player.pause();
      this.paintPlay();
      return;
    }
    if (this.view === 'make') {
      const l = (60 / this.doc.bpm) * 8;
      if (!this.doc.loop || this.doc.tracks.every((t) => t.clips.length < 2)) {
        this.doc.loop = [0, l];
        this.doc.loopOn = true;
      }
    }
    if (this.player.time >= docLength(this.doc) && !this.doc.loopOn) this.player.seek(0);
    this.player.loud.reset();
    void this.player
      .play(
        this.doc.loopOn && this.doc.loop && (this.player.time < this.doc.loop[0] || this.player.time >= this.doc.loop[1])
          ? this.doc.loop[0]
          : this.player.time,
      )
      .then(() => this.paintPlay());
  }
  private paintPlay() {
    const p = this.player.playing;
    fill(this.playB, icon(p ? 'pause' : 'play'));
    this.playB.setAttribute('aria-label', p ? 'Pause' : 'Play');
    this.recB.classList.toggle('on', this.rec.active);
    this.draw();
  }
  playClip(id: string) {
    const c = this.clipById(id);
    if (!c) return;
    this.doc.loopOn = false;
    this.loopB.setAttribute('aria-pressed', 'false');
    void this.player.play(c.t).then(() => this.paintPlay());
  }
  setBpm(v: number) {
    v = clamp(Math.round(v * 10) / 10 || 110, 30, 300);
    if (v === this.doc.bpm) return;
    const k = this.doc.bpm / v;
    this.change('Tempo', () => {
      this.doc.bpm = v;
      for (const t of this.doc.tracks)
        for (const c of t.clips)
          if (c.notes) {
            c.t *= k;
            c.dur *= k;
            c.off *= k;
          }
      if (this.doc.loop) this.doc.loop = [this.doc.loop[0] * k, this.doc.loop[1] * k];
    });
  }
  private tap() {
    const n = performance.now();
    this.taps = this.taps.filter((x) => n - x < 6000 && n - (this.taps.at(-1) ?? n) < 2200);
    this.taps.push(n);
    if (this.taps.length > 2) this.setBpm(Math.round(60000 / ((n - this.taps[0]) / (this.taps.length - 1))));
  }
  async record() {
    try {
      if (this.rec.active) {
        const r = await this.rec.stop('Recording');
        this.player.pause();
        this.rec.close();
        const secs = this.rec.seconds;
        if (secs < 0.1) {
          this.paintPlay();
          return;
        }
        let t = this.doc.tracks.find((x) => x.id === this.recTrack);
        if (!t) t = this.addTrack('audio', 'Recording');
        const lag = (this.player.ctx.outputLatency || 0) + (this.player.ctx.baseLatency || 0) + this.latency / 1000,
          over = this.doc.tracks.some((x) => x.id !== t!.id && x.clips.length) ? lag : 0;
        const c = this.newClip({
          name: r.name.replace(/\.wav$/, ''),
          ref: r,
          t: this.recAt,
          off: Math.min(over, secs / 2),
          dur: Math.max(0.05, secs - over),
        });
        t.clips.push(c);
        t.arm = false;
        this.sel = new Set([c.id]);
        this.track = t.id;
        this.lastRec = { clip: c.id, track: t.id };
        shelf.add([r], true);
        this.player.seek(this.recAt);
        this.commit('Record');
        this.paintPlay();
        return;
      }
      await this.rec.open(this.input, !load('sound.clean', false));
      if (load('sound.monitor', false)) this.rec.mon!.gain.value = 1;
      const arm = this.doc.tracks.find((t) => t.arm && t.kind === 'audio');
      this.recTrack = arm?.id ?? '';
      this.recAt = this.view === 'make' ? (this.doc.tracks.length && docLength(this.doc)) || 0 : this.player.time;
      const count = this.view === 'studio' && load('sound.count', false) && this.player.click;
      if (count) {
        const q = 60 / this.doc.bpm,
          n = this.player.ctx.currentTime + 0.05;
        for (let i = 0; i < this.doc.beats; i++) this.player.tick(n + i * q, i === 0);
        await new Promise((r) => setTimeout(r, q * this.doc.beats * 1000));
      }
      await this.rec.start('Recording ' + new Date().toISOString().slice(0, 10));
      if (this.view === 'studio') {
        const l = this.doc.loopOn;
        this.doc.loopOn = false;
        await this.player.play(this.recAt);
        this.doc.loopOn = l && false;
      }
      this.paintPlay();
    } catch (e) {
      this.rec.close();
      fail(
        (e as Error).name === 'NotAllowedError'
          ? 'Microphone access is turned off for ProPixel in your system settings.'
          : 'Could not record. Check that a microphone is connected.',
      )('');
      console.warn(e);
    }
  }
  private async midi() {
    try {
      const m = await (navigator as any).requestMIDIAccess?.();
      if (!m) return;
      const bind = () =>
        m.inputs.forEach((i: any) => {
          i.onmidimessage = (e: any) => {
            const [s, p, v] = e.data,
              on = (s & 0xf0) === 0x90 && v > 0;
            if (on || (s & 0xf0) === 0x80 || (s & 0xf0) === 0x90) this.noteIn(p, on ? v / 127 : 0);
          };
        });
      m.onstatechange = bind;
      bind();
    } catch {
      /* no MIDI on this device */
    }
  }
  /** A key pressed or let go on a MIDI keyboard or the computer keyboard. It is written into the selected clip while playing. */
  private noteIn(p: number, v: number) {
    const t = this.cur();
    if (!t || t.kind !== 'notes') return;
    const now = this.player.time,
      q = 60 / this.doc.bpm;
    if (v) {
      void this.player.hit(t, p, v, 0.4);
      this.midiHeld.set(p, { t: now, v });
      return;
    }
    const s = this.midiHeld.get(p);
    this.midiHeld.delete(p);
    if (!s || !this.player.playing || !t.arm) return;
    let c = t.clips.find((k) => k.notes && s.t >= k.t && s.t < k.t + k.dur);
    if (!c) {
      const bar = q * this.doc.beats,
        a = Math.floor(s.t / bar) * bar;
      c = this.newClip({ name: t.name, t: a, dur: bar * 4, notes: [] });
      t.clips.push(c);
    }
    const st = this.snapOn ? this.grid : 0,
      b = (s.t - c.t) / q;
    c.notes!.push({ t: st ? Math.round(b / st) * st : b, d: Math.max(0.1, (now - s.t) / q), p, v: s.v });
    this.push('Play notes');
    this.draw();
    this.notes.draw();
  }

  // ---------- Timeline ----------
  private sec(x: number) {
    return Math.max(0, this.ox + x / this.px);
  }
  private X(t: number) {
    return (t - this.ox) * this.px;
  }
  private trackAt(y: number) {
    return this.doc.tracks[Math.floor((y - RULER + this.oy) / this.th)] ?? null;
  }
  private snap(t: number, skip?: Set<string>) {
    if (!this.snapOn) return Math.max(0, t);
    const g = (60 / this.doc.bpm) * this.grid,
      r = 8 / this.px;
    let best = Math.round(t / g) * g,
      d = Math.abs(best - t) / 1.2;
    const c = [0, this.player.playing ? -1 : this.player.time, ...this.doc.markers.map((m) => m.t)];
    for (const k of this.doc.tracks) for (const x of k.clips) if (!skip?.has(x.id)) c.push(x.t, x.t + x.dur);
    for (const v of c)
      if (v >= 0 && Math.abs(v - t) < Math.min(d, r)) {
        d = Math.abs(v - t);
        best = v;
      }
    return Math.max(0, best);
  }
  fit() {
    const l = docLength(this.doc);
    if (!l || !this.lane.clientWidth) return;
    this.px = clamp((this.lane.clientWidth - 40) / l, 0.02, 400);
    this.ox = 0;
    this.draw();
  }
  private zoom(k: number, x = this.lane.clientWidth / 2) {
    const t = this.sec(x);
    this.px = clamp(this.px * k, 0.02, 6000);
    this.ox = Math.max(0, t - x / this.px);
    this.draw();
  }
  draw = frame(() => {
    if (this.view !== 'studio') return;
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
    const d = this.doc,
      q = 60 / d.bpm;
    this.heads.style.transform = `translateY(${-this.oy}px)`;
    d.tracks.forEach((t, i) => {
      const y = RULER + i * this.th - this.oy;
      x.fillStyle = t.id === this.track ? '#15181a' : '#101213';
      x.fillRect(0, y, w, this.th - 1);
    });
    const steps = [q * this.grid, q, q * d.beats, q * d.beats * 4, q * d.beats * 16, q * d.beats * 64, q * d.beats * 256];
    const st = steps.find((s) => s * this.px > 9) ?? steps[6],
      maj = steps.find((s) => s * this.px > 70 && s >= q * d.beats - 1e-9) ?? steps[6];
    for (let n = Math.floor(this.ox / st); this.X(n * st) < w; n++) {
      const bar = Math.abs((n * st) / maj - Math.round((n * st) / maj)) < 1e-4;
      x.fillStyle = bar ? '#2f3538' : '#1a1d1f';
      x.fillRect(Math.round(this.X(n * st)), RULER, 1, H);
    }
    d.tracks.forEach((t, i) => {
      const y = RULER + i * this.th - this.oy;
      if (y > H || y + this.th < RULER) return;
      const on = audible(d, t);
      for (const c of t.clips) this.drawClip(x, t, c, y, w, on);
      if (this.ctx.pro && t.auto.length) {
        x.strokeStyle = '#fff';
        x.fillStyle = '#fff';
        x.lineWidth = 1.2;
        x.beginPath();
        const Y = (v: number) => y + 18 + ((6 - v) / 46) * (this.th - 24);
        x.moveTo(0, Y(autoAt(t.auto, this.ox)));
        t.auto.forEach(([a, v]) => x.lineTo(this.X(a), Y(v)));
        x.lineTo(w, Y(autoAt(t.auto, this.ox + w / this.px)));
        x.stroke();
        t.auto.forEach(([a, v]) => x.fillRect(this.X(a) - 3, Y(v) - 3, 6, 6));
      }
    });
    if (this.rec.active) {
      const i = d.tracks.findIndex((t) => t.id === this.recTrack),
        y = RULER + (i < 0 ? d.tracks.length : i) * this.th - this.oy,
        W = this.rec.seconds * this.px;
      x.fillStyle = '#4a1f1b';
      x.fillRect(this.X(this.recAt), y + 2, W, this.th - 5);
      x.fillStyle = '#ff8d80';
      drawPeaks(x, { rate: 200, data: Int8Array.from(this.rec.peaks) }, 0, this.rec.seconds, this.X(this.recAt), y + 4, Math.max(1, W), this.th - 9);
    }
    x.fillStyle = '#131516';
    x.fillRect(0, 0, w, RULER);
    if (d.loop) {
      x.fillStyle = d.loopOn ? 'rgba(217,164,65,.38)' : 'rgba(140,148,153,.2)';
      x.fillRect(this.X(d.loop[0]), 0, (d.loop[1] - d.loop[0]) * this.px, 7);
      if (d.loopOn) {
        x.fillStyle = 'rgba(217,164,65,.55)';
        x.fillRect(this.X(d.loop[0]), 0, 1, H);
        x.fillRect(this.X(d.loop[1]), 0, 1, H);
      }
    }
    x.font = '11px "B612 Mono", monospace';
    for (let n = Math.floor(this.ox / maj); this.X(n * maj) < w; n++) {
      const X = Math.round(this.X(n * maj));
      x.fillStyle = '#4a5256';
      x.fillRect(X, 14, 1, 12);
      x.fillStyle = '#8c9499';
      x.fillText(this.ctx.pro ? String(Math.round((n * maj) / (q * d.beats)) + 1) : time(n * maj), X + 4, 17);
    }
    for (const m of d.markers) {
      x.fillStyle = '#d9a441';
      x.fillRect(this.X(m.t), 8, 1.5, H);
      x.font = '12px \"Segoe UI\", Selawik, sans-serif';
      x.fillText(m.name, this.X(m.t) + 5, 17);
    }
    x.fillStyle = '#000';
    x.fillRect(0, RULER - 1, w, 1);
    const pt = this.X(this.player.time);
    x.fillStyle = '#fff';
    x.fillRect(Math.round(pt), 0, 1, H);
    x.beginPath();
    x.moveTo(pt - 5, 0);
    x.lineTo(pt + 6, 0);
    x.lineTo(pt + 6, 7);
    x.lineTo(pt + 0.5, 13);
    x.lineTo(pt - 5, 7);
    x.fill();
    if (this.box) {
      x.strokeStyle = '#fff';
      x.strokeRect(...this.box);
    }
  });
  private box: [number, number, number, number] | null = null;
  private drawClip(x: CanvasRenderingContext2D, t: Track, c: Clip, y: number, w: number, on: boolean) {
    const X = this.X(c.t),
      W = Math.max(2, c.dur * this.px),
      hh = this.th - 5;
    if (X > w || X + W < 0) return;
    const s = this.sel.has(c.id);
    y += 2;
    x.save();
    x.beginPath();
    x.rect(X, y, W, hh);
    x.clip();
    x.globalAlpha = on && !c.mute ? 1 : 0.4;
    x.fillStyle = '#23282a';
    x.fillRect(X, y, W, hh);
    x.fillStyle = t.color;
    x.globalAlpha *= 0.2;
    x.fillRect(X, y, W, hh);
    x.globalAlpha /= 0.2;
    const top = y + 16,
      bh = hh - 18,
      from = Math.max(0, -X),
      to = Math.min(W, w - X);
    if (c.notes) {
      const q = 60 / this.doc.bpm,
        ps = c.notes.map((n) => n.p),
        lo = Math.min(...ps, 60) - 1,
        hi = Math.max(...ps, 64) + 1;
      x.fillStyle = t.color;
      for (const n of c.notes)
        x.fillRect(
          X + (n.t * q - c.off) * this.px,
          top + ((hi - n.p) / (hi - lo)) * (bh - 4),
          Math.max(2, n.d * q * this.px - 1),
          Math.max(2, Math.min(5, bh / (hi - lo))),
        );
    } else if (c.ref) {
      const src = this.srcs.get(c.ref.id + (c.stream ?? 0));
      x.fillStyle = t.color;
      if (src?.peaks) drawPeaks(x, src.peaks, c.off, c.off + c.dur * c.rate, X, top, W, bh, db(c.gain), from, to);
      else if (!this.bad.has(c.ref.id + (c.stream ?? 0))) {
        if (!src)
          void this.source(c).then(
            () => this.draw(),
            () => {},
          );
        x.fillRect(X, top + bh / 2, W, 1);
      } else {
        x.fillStyle = '#ff8d80';
        x.font = '12px \"Segoe UI\", Selawik, sans-serif';
        x.fillText('File is missing', X + 8, top + bh / 2);
      }
    }
    x.fillStyle = 'rgba(0,0,0,.5)';
    if (c.fadeIn) {
      x.beginPath();
      x.moveTo(X, y + 15);
      x.lineTo(X + c.fadeIn * this.px, y + 15);
      x.lineTo(X, y + hh);
      x.fill();
    }
    if (c.fadeOut) {
      x.beginPath();
      x.moveTo(X + W, y + 15);
      x.lineTo(X + W - c.fadeOut * this.px, y + 15);
      x.lineTo(X + W, y + hh);
      x.fill();
    }
    x.fillStyle = s ? '#cfd5d8' : t.color;
    x.fillRect(X, y, W, 15);
    x.fillStyle = '#0d0f10';
    x.font = '600 12px \"Segoe UI\", Selawik, sans-serif';
    x.fillText(c.name + (c.rate !== 1 ? `  ${Math.round(c.rate * 100)}%` : ''), Math.max(X, 0) + 6, y + 8);
    if (s) {
      x.strokeStyle = '#fff';
      x.lineWidth = 2;
      x.strokeRect(X + 1, y + 1, W - 2, hh - 2);
      if (W > 40) {
        x.fillStyle = '#fff';
        x.fillRect(X + c.fadeIn * this.px - 3 + 3, y + 15, 6, 6);
        x.fillRect(X + W - c.fadeOut * this.px - 6, y + 15, 6, 6);
      }
    }
    x.restore();
  }
  private hit(X: number, Y: number): Hit | null {
    const t = this.trackAt(Y);
    if (!t || Y < RULER) return null;
    const y = RULER + this.doc.tracks.indexOf(t) * this.th - this.oy + 2;
    for (const c of [...t.clips].reverse()) {
      const a = this.X(c.t),
        b = a + Math.max(2, c.dur * this.px);
      if (X < a - 3 || X > b + 3) continue;
      if (this.sel.has(c.id) && b - a > 40 && Y - y > 13 && Y - y < 25) {
        if (Math.abs(X - (a + c.fadeIn * this.px + 3)) < 7) return { c, t, part: 'fi' };
        if (Math.abs(X - (b - c.fadeOut * this.px - 3)) < 7) return { c, t, part: 'fo' };
      }
      const e = Math.min(7, (b - a) / 4);
      return { c, t, part: X < a + e ? 'l' : X > b - e ? 'r' : 'body' };
    }
    return null;
  }
  private events() {
    const cv = this.cv,
      at = (e: PointerEvent | WheelEvent | MouseEvent) => {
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
          this.oy = this.limY(p - (y - Y));
          this.draw();
        };
        return;
      }
      if (Y < RULER) {
        const s = this.sec(X);
        if (Y < 9 || e.shiftKey) {
          mv = (x) => {
            const a = this.snap(Math.min(s, this.sec(x))),
              b = this.snap(Math.max(s, this.sec(x)));
            if (b - a > 0.02) {
              this.doc.loop = [a, b];
              this.doc.loopOn = true;
              this.draw();
            }
          };
          up = () => this.commit('Loop');
          return;
        }
        const go = (x: number) => {
          this.player.seek(this.snapOn && this.ctx.pro ? this.snap(this.sec(x)) : this.sec(x));
          this.draw();
        };
        go(X);
        mv = go;
        return;
      }
      const t = this.trackAt(Y);
      if (t && t.id !== this.track) {
        this.track = t.id;
        this.drawHeads();
        this.drawBottom();
      }
      if (t && this.ctx.pro && (e.altKey || t.auto.length)) {
        const y0 = RULER + this.doc.tracks.indexOf(t) * this.th - this.oy,
          val = (y: number) => clamp(6 - ((y - y0 - 18) / (this.th - 24)) * 46, -40, 6),
          i = t.auto.findIndex(([a, v]) => Math.abs(this.X(a) - X) < 7 && Math.abs(y0 + 18 + ((6 - v) / 46) * (this.th - 24) - Y) < 8);
        if (i >= 0 || e.altKey) {
          let p: [number, number];
          if (i >= 0) {
            p = t.auto[i];
            if (e.altKey) {
              t.auto.splice(i, 1);
              this.commit('Remove volume point');
              return;
            }
          } else {
            p = [this.sec(X), val(Y)];
            t.auto.push(p);
            t.auto.sort((a, b) => a[0] - b[0]);
          }
          mv = (x, y) => {
            p[0] = this.sec(x);
            p[1] = val(y);
            t.auto.sort((a, b) => a[0] - b[0]);
            this.draw();
          };
          up = () => this.commit('Volume line');
          this.draw();
          return;
        }
      }
      const g = this.hit(X, Y);
      if (!g) {
        if (!e.shiftKey) this.sel.clear();
        const had = new Set(this.sel);
        mv = (x, y) => {
          this.box = [Math.min(X, x), Math.min(Y, y), Math.abs(x - X), Math.abs(y - Y)];
          const [a, b, w, hh] = this.box;
          this.sel = new Set(had);
          this.doc.tracks.forEach((q, i) => {
            const ty = RULER + i * this.th - this.oy;
            if (ty < b + hh && ty + this.th > b)
              q.clips.forEach((c) => {
                if (this.X(c.t) < a + w && this.X(c.t + c.dur) > a) this.sel.add(c.id);
              });
          });
          this.draw();
        };
        up = () => {
          const m = !!this.box;
          this.box = null;
          if (!m) this.player.seek(this.sec(X));
          this.drawBottom();
          this.draw();
        };
        this.draw();
        return;
      }
      const { c, part } = g;
      if (e.shiftKey) this.sel.has(c.id) ? this.sel.delete(c.id) : this.sel.add(c.id);
      else if (!this.sel.has(c.id)) this.sel = new Set([c.id]);
      if (c.notes && this.tab === 'track' && !this.ctx.pro) this.tab = 'notes';
      this.tabs.sync();
      this.drawBottom();
      this.draw();
      let moved = false;
      const t0 = this.sec(X),
        o = this.picked().map(({ c, t }) => ({ c, ti: this.doc.tracks.indexOf(t), t: c.t, off: c.off, dur: c.dur })),
        me = { t: c.t, off: c.off, dur: c.dur },
        ti = this.doc.tracks.indexOf(g.t),
        srcLen = c.ref ? (this.srcs.get(c.ref.id + (c.stream ?? 0))?.duration ?? Infinity) : Infinity;
      let copied = false;
      mv = (x, y, m) => {
        if (!moved && Math.abs(x - X) + Math.abs(y - Y) < 4) return;
        moved = true;
        const dt = this.sec(x) - t0;
        if (part === 'fi') {
          c.fadeIn = clamp((x - this.X(c.t)) / this.px, 0, c.dur - c.fadeOut);
          this.draw();
          return;
        }
        if (part === 'fo') {
          c.fadeOut = clamp((this.X(c.t + c.dur) - x) / this.px, 0, c.dur - c.fadeIn);
          this.draw();
          return;
        }
        if (part === 'l') {
          let n = this.snap(me.t + dt, this.sel);
          const min = c.notes ? me.t - me.off : me.t - me.off / c.rate;
          n = clamp(n, Math.max(0, min), me.t + me.dur - 0.02);
          c.t = n;
          c.off = me.off + (n - me.t) * c.rate;
          c.dur = me.dur - (n - me.t);
          c.fadeIn = Math.min(c.fadeIn, c.dur);
          this.draw();
          return;
        }
        if (part === 'r') {
          const n = this.snap(me.t + me.dur + dt, this.sel);
          c.dur = clamp(n - c.t, 0.02, c.notes ? 1e5 : (srcLen - c.off) / c.rate);
          c.fadeOut = Math.min(c.fadeOut, c.dur);
          this.draw();
          return;
        }
        if (m.altKey && !copied) {
          copied = true;
          const ids = new Set<string>();
          o.forEach((q) => {
            const n = { ...structuredClone(q.c), id: uid('k'), t: q.t };
            this.doc.tracks[q.ti].clips.push(n);
            ids.add(n.id);
            q.c = n;
          });
          this.sel = ids;
        }
        const min = Math.min(...o.map((q) => q.t));
        let nt = me.t + dt;
        const a = this.snap(nt, this.sel),
          b = this.snap(nt + me.dur, this.sel) - me.dur;
        nt = Math.abs(a - nt) <= Math.abs(b - nt) ? a : b;
        const ds = Math.max(nt - me.t, -min),
          nti = clamp(Math.floor((y - RULER + this.oy) / this.th), 0, this.doc.tracks.length - 1),
          di = nti - ti;
        o.forEach((q) => {
          q.c.t = q.t + ds;
          const to = this.doc.tracks[clamp(q.ti + di, 0, this.doc.tracks.length - 1)],
            fr = this.trackOf(q.c.id)!;
          if (to !== fr && to.kind === fr.kind) {
            fr.clips = fr.clips.filter((z) => z !== q.c);
            to.clips.push(q.c);
          }
        });
        this.draw();
      };
      up = () => {
        if (moved) this.commit(part === 'body' ? (copied ? 'Copy clip' : 'Move clip') : part === 'fi' || part === 'fo' ? 'Fade' : 'Trim');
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
        Y < RULER ? 'pointer' : !g ? 'default' : g.part === 'body' ? 'grab' : g.part === 'fi' || g.part === 'fo' ? 'ew-resize' : 'col-resize';
    };
    cv.onpointerup = cv.onpointercancel = () => {
      up?.();
      mv = up = null;
    };
    cv.ondblclick = (e) => {
      const [X, Y] = at(e),
        g = this.hit(X, Y);
      if (g?.c.notes) {
        this.tab = 'notes';
        this.tabs.sync();
        this.drawBottom();
        return;
      }
      const t = this.trackAt(Y);
      if (!g && t?.kind === 'notes' && Y > RULER) {
        const bar = (60 / this.doc.bpm) * this.doc.beats,
          a = Math.floor(this.sec(X) / bar) * bar,
          c = this.newClip({ name: t.name, t: a, dur: bar * 2, notes: [] });
        t.clips.push(c);
        this.sel = new Set([c.id]);
        this.tab = 'notes';
        this.tabs.sync();
        this.commit('Add clip');
      }
    };
    cv.oncontextmenu = (e) => {
      e.preventDefault();
      const [X, Y] = at(e),
        g = this.hit(X, Y);
      if (g && !this.sel.has(g.c.id)) {
        this.sel = new Set([g.c.id]);
        this.track = g.t.id;
        this.draw();
        this.drawHeads();
        this.drawBottom();
      }
      menu(
        { x: e.clientX, y: e.clientY },
        g
          ? this.clipMenu()
          : [
              { label: 'Paste', disabled: !this.clipb.length, key: `${modKey}+V`, run: () => this.paste() },
              { label: 'Add a marker here', run: () => this.marker(this.sec(X)) },
              ...this.doc.markers
                .filter((m) => Math.abs(this.X(m.t) - X) < 12)
                .map((m) => ({
                  label: `Delete marker ${m.name}`,
                  run: () =>
                    this.change('Delete marker', () => {
                      this.doc.markers = this.doc.markers.filter((q) => q !== m);
                    }),
                })),
              { label: 'Fit the whole song', key: `${modKey}+0`, run: () => this.fit() },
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
          this.th = clamp(this.th - Math.sign(e.deltaY) * 8, 46, 240);
          this.studio.style.setProperty('--th', this.th + 'px');
          this.draw();
        } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          this.follow = false;
          this.ox = Math.max(0, this.ox + (e.deltaX || e.deltaY) / this.px);
          this.draw();
        } else {
          this.oy = this.limY(this.oy + e.deltaY);
          this.draw();
        }
      },
      { passive: false },
    );
    this.heads.parentElement!.addEventListener(
      'wheel',
      (e) => {
        this.oy = this.limY(this.oy + e.deltaY);
        this.draw();
      },
      { passive: true },
    );
    this.studio.style.setProperty('--th', this.th + 'px');
  }
  private limY(v: number) {
    return clamp(v, 0, Math.max(0, this.doc.tracks.length * this.th + RULER - this.lane.clientHeight + 40));
  }
  private marker(t: number) {
    void prompt('Name the marker', `Part ${this.doc.markers.length + 1}`, 'Add').then(
      (n) =>
        n &&
        this.change('Add marker', () => {
          this.doc.markers.push({ t, name: n });
          this.doc.markers.sort((a, b) => a.t - b.t);
        }),
    );
  }

  // ---------- Editing ----------
  split() {
    const at = this.player.time,
      l = this.sel.size ? this.picked() : this.doc.tracks.flatMap((t) => t.clips.map((c) => ({ c, t }))),
      hit = l.filter(({ c }) => at > c.t + 0.01 && at < c.t + c.dur - 0.01);
    if (!hit.length) {
      toast('Move the playhead over a clip to split it.');
      return;
    }
    this.change('Split', () =>
      hit.forEach(({ c, t }) => {
        const d = at - c.t,
          n: Clip = { ...structuredClone(c), id: uid('k'), t: at, dur: c.dur - d, off: c.off + d * c.rate, fadeIn: 0 };
        c.dur = d;
        c.fadeOut = 0;
        t.clips.push(n);
        this.sel = new Set([n.id]);
      }),
    );
  }
  del(ripple = false) {
    const p = this.picked();
    if (!p.length) return;
    this.change('Delete', () =>
      p.forEach(({ c, t }) => {
        t.clips = t.clips.filter((x) => x !== c);
        if (ripple)
          t.clips.forEach((x) => {
            if (x.t >= c.t) x.t = Math.max(0, x.t - c.dur);
          });
      }),
    );
  }
  private copy() {
    const p = this.picked();
    if (!p.length) return;
    const m = Math.min(...p.map((x) => x.c.t));
    this.clipb = p.map(({ c, t }) => ({ c: structuredClone(c), dt: c.t - m, ti: this.doc.tracks.indexOf(t) }));
    toast(`Copied ${p.length === 1 ? p[0].c.name : p.length + ' clips'}.`);
  }
  private paste() {
    if (!this.clipb.length) return;
    this.change('Paste', () => {
      this.sel.clear();
      for (const { c, dt, ti } of this.clipb) {
        const t = this.doc.tracks[ti] ?? this.doc.tracks.find((x) => (x.kind === 'notes') === !!c.notes);
        if (!t) continue;
        const n = { ...structuredClone(c), id: uid('k'), t: this.player.time + dt };
        t.clips.push(n);
        this.sel.add(n.id);
      }
    });
  }
  private dup() {
    const p = this.picked();
    if (!p.length) return;
    this.change('Duplicate', () => {
      const a = Math.min(...p.map((x) => x.c.t)),
        b = Math.max(...p.map((x) => x.c.t + x.c.dur));
      this.sel.clear();
      p.forEach(({ c, t }) => {
        const n = { ...structuredClone(c), id: uid('k'), t: c.t + b - a };
        t.clips.push(n);
        this.sel.add(n.id);
      });
    });
  }
  private clipMenu(): (MenuItem | false)[] {
    const c = this.one()!,
      au = !!c.ref;
    return [
      { label: 'Split here', icon: 'scissors', key: 'S', run: () => this.split() },
      { label: 'Duplicate', icon: 'copy', key: `${modKey}+D`, run: () => this.dup() },
      { label: 'Copy', key: `${modKey}+C`, run: () => this.copy() },
      { label: 'Rename', run: () => void prompt('Rename clip', c.name).then((n) => n && this.change('Rename', () => (c.name = n))) },
      { label: c.mute ? 'Turn on' : 'Turn off', key: '0', run: () => this.change('Turn off', () => (c.mute = !c.mute)) },
      au && { sep: true, label: '' },
      ...(au && desktop ? this.fixes() : []),
      au && { label: 'Send to another app', icon: 'share-2', run: () => sendMenu(this.cv, [c.ref!], 'sound') },
      { sep: true, label: '' },
      { label: 'Delete', icon: 'trash-2', key: 'Delete', run: () => this.del() },
      { label: 'Delete and close the gap', key: 'Shift+Delete', run: () => this.del(true) },
    ];
  }
  /** Repairs and changes that make a new file. The original is kept. */
  private fixes(): MenuItem[] {
    const F = (label: string, note: string, af: string | (() => Promise<string | null>), k = (d: number) => d): MenuItem => ({
      label,
      run: () => void this.process(note, af, k),
    });
    const semi = async () => {
      const v = await prompt('Change the pitch by how many half steps? Use a minus sign to go lower.', '3', 'Change');
      const n = Number(v);
      return v === null || !Number.isFinite(n) || !n ? null : `rubberband=pitch=${Math.pow(2, clamp(n, -36, 36) / 12).toFixed(6)}:pitchq=quality`;
    };
    let r = 1;
    return [
      {
        label: 'Clean up',
        icon: 'sparkles',
        sub: [
          F('Remove background noise', 'cleaned', 'afftdn=nr=14:nf=-34:tn=1'),
          F('Remove a lot of noise', 'cleaned', 'afftdn=nr=30:nf=-28:tn=1'),
          F('Remove hum', 'no hum', 'bandreject=f=50:w=3,bandreject=f=60:w=3,bandreject=f=100:w=3,bandreject=f=120:w=3,bandreject=f=180:w=3'),
          F('Soften harsh S sounds', 'soft s', 'deesser=i=0.5'),
          F('Remove clicks', 'no clicks', 'adeclick'),
          F('Repair clipping', 'repaired', 'adeclip'),
          F(
            'Cut out silences',
            'tight',
            'silenceremove=start_periods=1:start_threshold=-46dB:stop_periods=-1:stop_duration=0.45:stop_threshold=-46dB',
          ),
        ],
      },
      {
        label: 'Change',
        icon: 'wand-sparkles',
        sub: [
          F('Even out the loudness', 'even', 'loudnorm=I=-16:TP=-1.5:LRA=8'),
          F('Change the pitch', 'pitch', semi),
          F(
            'Change the speed, keep the pitch',
            'speed',
            async () => {
              const v = await prompt('Play at what speed, in percent?', '90', 'Change');
              r = clamp(Number(v) / 100, 0.1, 8);
              return v && Number.isFinite(r) ? `rubberband=tempo=${r}:pitchq=quality` : null;
            },
            (d) => d / r,
          ),
          F('Play backwards', 'backwards', 'areverse'),
          F('Turn stereo into mono', 'mono', 'pan=mono|c0=0.5*c0+0.5*c1'),
          F('Remove the singer', 'no vocals', 'pan=stereo|c0=c0-0.9*c1|c1=c1-0.9*c0'),
        ],
      },
    ];
  }
  private async process(note: string, af: string | (() => Promise<string | null>), k: (d: number) => number) {
    const c = this.one();
    if (!c?.ref?.path) {
      toast('This works on sound files saved on this computer.');
      return;
    }
    const f = typeof af === 'string' ? af : await af();
    if (!f) return;
    const len = c.dur * c.rate,
      p = progress(`${c.name}: ${note}`);
    try {
      const out = await keepPath('music', `${c.name} (${note}).wav`);
      await ffmpeg(
        [
          '-ss',
          String(c.off),
          '-t',
          String(len),
          '-i',
          'in:' + c.ref.path,
          '-map',
          `0:a:${c.stream ?? 0}`,
          '-af',
          f,
          '-ar',
          '48000',
          '-c:a',
          'pcm_f32le',
          '-rf64',
          'auto',
          'out:' + out,
        ],
        (s) => p.set(s / Math.max(0.1, k(len))),
        p.signal,
      );
      const r = await refFromPath(out),
        s = await loadSource(r, 0, () => this.draw());
      this.srcs.set(r.id + 0, s);
      this.change(note, () => {
        const q = this.clipById(c.id);
        if (q)
          Object.assign(q, {
            ref: r,
            stream: 0,
            off: 0,
            dur: s.duration / q.rate,
            name: r.name.replace(/\.wav$/, ''),
            fadeIn: Math.min(q.fadeIn, s.duration / 2),
            fadeOut: Math.min(q.fadeOut, s.duration / 2),
          });
      });
    } catch (e) {
      fail('Could not change the sound.')(e);
    } finally {
      p.done();
    }
  }
  private addMenu(at: HTMLElement) {
    const add = (i: string, n: string) => {
      this.change('Add track', () => {
        const t = this.addTrack('notes', n, i),
          bar = (60 / this.doc.bpm) * this.doc.beats,
          c = this.newClip({ name: n, t: 0, dur: bar * 2, notes: [] });
        t.clips.push(c);
        this.sel = new Set([c.id]);
      });
      this.tab = 'notes';
      this.tabs.sync();
      this.drawBottom();
    };
    menu(at, [
      { label: 'Sound or video file', icon: 'folder-open', run: () => void this.pick() },
      {
        label: 'Empty track for recording',
        icon: 'mic',
        run: () =>
          this.change('Add track', () => {
            this.doc.tracks.forEach((t) => (t.arm = false));
            this.addTrack('audio', 'Recording').arm = true;
          }),
      },
      { sep: true, label: '' },
      { label: 'Drums', icon: 'drum', sub: INSTS.filter((i) => i.kind === 'drums').map((i) => ({ label: i.name, run: () => add(i.id, i.name) })) },
      {
        label: 'Instrument',
        icon: 'piano',
        sub: INSTS.filter((i) => i.kind === 'keys').map((i) => ({ label: i.name, run: () => add(i.id, i.name) })),
      },
    ]);
  }
  private toolsMenu(at: HTMLElement) {
    menu(at, [
      {
        label: 'New song',
        icon: 'plus',
        run: () =>
          void (async () => {
            if (
              docLength(this.doc) &&
              !(await ask('Start a new song?', 'The current song stays in your saved project, if you saved one.', 'Start new'))
            )
              return;
            this.setDoc(blank());
            this.setView('make');
          })(),
      },
      { label: 'Take the sound out of a video', icon: 'film', disabled: !desktop, run: () => void this.extract() },
      { label: 'Split at the playhead', icon: 'scissors', key: 'S', run: () => this.split() },
      { label: 'Add a marker', icon: 'flag', key: 'M', run: () => this.marker(this.player.time) },
      { sep: true, label: '' },
      {
        label: 'Snap to the grid',
        checked: this.snapOn,
        key: 'G',
        run: () => {
          this.snapOn = !this.snapOn;
        },
      },
      {
        label: 'Grid',
        sub: (
          [
            ['Bar', this.doc.beats],
            ['1 beat', 1],
            ['1/2 beat', 0.5],
            ['1/4 beat', 0.25],
            ['1/8 beat', 0.125],
            ['Triplet', 1 / 3],
          ] as [string, number][]
        ).map(([l, v]) => ({
          label: l,
          checked: this.grid === v,
          run: () => {
            this.grid = v;
            this.draw();
          },
        })),
      },
      {
        label: 'Song key',
        sub: NAMES.map((n, i) => ({ label: n, checked: this.doc.key === i, run: () => this.change('Key', () => (this.doc.key = i)) })),
      },
      {
        label: 'Scale',
        sub: Object.entries(SCALES).map(([k, v]) => ({
          label: v.name,
          checked: this.doc.scale === k,
          run: () => this.change('Scale', () => (this.doc.scale = k)),
        })),
      },
      {
        label: 'Beats in a bar',
        sub: [2, 3, 4, 5, 6, 7].map((n) => ({
          label: String(n),
          checked: this.doc.beats === n,
          run: () => this.change('Beats', () => (this.doc.beats = n)),
        })),
      },
      { sep: true, label: '' },
      { label: 'Microphone and recording', icon: 'mic', run: () => void this.micDialog() },
    ]);
  }
  private async micDialog() {
    try {
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
    } catch {
      /* listed without names */
    }
    const l = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    const T = (label: string, k: string) =>
      toggle(
        label,
        () => load('sound.' + k, false),
        (v) => store('sound.' + k, v),
      );
    dialog(
      'Microphone and recording',
      [
        h(
          'div',
          { class: 'form' },
          h(
            'div',
            { class: 'field' },
            h('span', null, 'Record from'),
            select(
              'Microphone',
              [
                { id: '', label: 'System default' },
                ...l.filter((d) => d.deviceId !== 'default').map((d, i) => ({ id: d.deviceId, label: d.label || `Input ${i + 1}` })),
              ],
              this.input,
              (v) => {
                this.input = v;
                store('sound.input', v);
              },
            ),
          ),
          T('Hear yourself while recording (use headphones)', 'monitor'),
          T('Voice call clean-up: remove echo and noise while recording', 'clean'),
          T('Count in one bar when the metronome is on', 'count'),
          slider('Move recordings earlier', {
            min: -200,
            max: 400,
            value: this.latency,
            unit: ' ms',
            onInput: (v) => {
              this.latency = v;
              store('sound.latency', v);
            },
          }),
          h('p', { class: 'dim' }, 'Recordings are 32-bit float at 48 kHz, saved in the ProPixel folder inside Music.'),
        ),
      ],
      { actions: (c) => [btn('Done', c, { kind: 'solid' })] },
    );
  }
  async extract(refs?: FileRef[]) {
    const r = refs ?? (await pickFiles({ filters: [FILTERS.video, FILTERS.all] }));
    if (!r.length) return;
    const run = (how: AudioPreset | null) =>
      void (async () => {
        for (const v of r) {
          const p = progress(`Taking the sound out of ${v.name}`);
          try {
            const i = await mediaInfo(v);
            if (!i.hasAudio) throw new Error(`${v.name} has no sound in it.`);
            const cd = i.audio[0].codec,
              e =
                how?.ext ??
                (
                  {
                    aac: 'm4a',
                    alac: 'm4a',
                    mp3: 'mp3',
                    opus: 'opus',
                    vorbis: 'ogg',
                    flac: 'flac',
                    ac3: 'ac3',
                    eac3: 'eac3',
                    dts: 'dts',
                    truehd: 'thd',
                  } as Record<string, string>
                )[cd] ??
                (cd.startsWith('pcm') ? 'wav' : 'mka'),
              out = await pickSavePath(v.name.replace(/\.[^.]+$/, '') + '.' + e);
            if (!out) continue;
            await ffmpeg(
              ['-i', 'in:' + v.path, '-map', '0:a:0', '-vn', ...(how ? how.args : ['-c:a', 'copy']), 'out:' + out],
              (s) => p.set(s / (i.duration || 1)),
              p.signal,
            );
            const f = await refFromPath(out);
            shelf.add([f], true);
            toast(`Saved ${f.name}. It is also on the Shelf.`, { kind: 'ok', action: { label: 'Open here', run: () => this.open([f]) } });
          } catch (e) {
            fail(`Could not take the sound out of ${v.name}.`)(e);
          } finally {
            p.done();
          }
        }
      })();
    dialog('Take the sound out of a video', [
      h('p', { class: 'dim' }, 'Works with videos of any size.'),
      h(
        'div',
        { class: 'preset-list' },
        [
          { p: null, n: 'Exact copy', t: 'The same sound that is in the video. Nothing is lost, and it takes seconds.' },
          ...AUDIO_PRESETS.filter((q) => ['mp3', 'wav24', 'flac'].includes(q.id)).map((q) => ({ p: q, n: q.name, t: q.note })),
        ].map((q) =>
          h(
            'button',
            {
              type: 'button',
              class: 'preset',
              onclick: (e: MouseEvent) => {
                (e.currentTarget as HTMLElement).closest('dialog')!.close();
                run(q.p);
              },
            },
            h('b', null, q.n),
            h('span', { class: 'dim' }, q.t),
          ),
        ),
      ),
    ]);
  }

  // ---------- Panels ----------
  private vol(t: Track | null, label = 'Volume') {
    const v = () => (t ? t.vol : this.doc.vol);
    return slider(label, {
      min: -60,
      max: 12,
      step: 0.5,
      value: v(),
      unit: ' dB',
      onInput: (n) => {
        if (t) t.vol = n;
        else this.doc.vol = n;
        this.player.sync();
      },
      onCommit: () => {
        this.push('Volume');
        this.keep();
      },
    });
  }
  drawHeads() {
    fill(
      this.heads,
      this.doc.tracks.map((t, i) => {
        const flip = (k: 'mute' | 'solo' | 'arm', l: string, s: string) => {
          const b = h(
            'button',
            {
              type: 'button',
              class: 'msb ' + k,
              'data-tip': l,
              'aria-label': l,
              'aria-pressed': String(t[k]),
              onclick: (e: MouseEvent) => {
                e.stopPropagation();
                this.change(l, () => {
                  t[k] = !t[k];
                  if (k === 'arm' && t.arm) this.doc.tracks.forEach((x) => x !== t && (x.arm = false));
                });
              },
            },
            s,
          );
          return b;
        };
        const v = h('input', {
          type: 'range',
          min: -60,
          max: 12,
          step: 0.5,
          value: String(t.vol),
          'aria-label': `${t.name} volume`,
          'data-tip': 'Volume',
          oninput: (e: Event) => {
            t.vol = +(e.target as HTMLInputElement).value;
            this.player.sync();
          },
          onchange: () => {
            this.push('Volume');
            this.drawBottom();
          },
        });
        return h(
          'div',
          {
            class: 'sn-head' + (t.id === this.track ? ' on' : ''),
            style: { '--c': t.color },
            onclick: () => {
              if (this.track !== t.id) {
                this.track = t.id;
                this.drawHeads();
                this.drawBottom();
                this.draw();
              }
            },
            oncontextmenu: (e: MouseEvent) => {
              e.preventDefault();
              menu({ x: e.clientX, y: e.clientY }, [
                { label: 'Rename', run: () => void prompt('Rename track', t.name).then((n) => n && this.change('Rename', () => (t.name = n))) },
                {
                  label: 'Colour',
                  sub: COLORS.map((c, q) => ({
                    label: `Colour ${q + 1}`,
                    checked: t.color === c,
                    run: () => this.change('Colour', () => (t.color = c)),
                  })),
                },
                {
                  label: 'Duplicate track',
                  run: () =>
                    this.change('Duplicate track', () => {
                      const n = structuredClone(t);
                      n.id = uid('t');
                      n.name += ' copy';
                      n.clips.forEach((c) => (c.id = uid('k')));
                      this.doc.tracks.splice(i + 1, 0, n);
                    }),
                },
                {
                  label: 'Move up',
                  disabled: !i,
                  run: () =>
                    this.change('Move track', () => {
                      this.doc.tracks.splice(i - 1, 0, this.doc.tracks.splice(i, 1)[0]);
                    }),
                },
                {
                  label: 'Move down',
                  disabled: i === this.doc.tracks.length - 1,
                  run: () =>
                    this.change('Move track', () => {
                      this.doc.tracks.splice(i + 1, 0, this.doc.tracks.splice(i, 1)[0]);
                    }),
                },
                { label: 'Clear the volume line', disabled: !t.auto.length, run: () => this.change('Clear volume line', () => (t.auto = [])) },
                { sep: true, label: '' },
                {
                  label: 'Delete track',
                  icon: 'trash-2',
                  run: () =>
                    this.change('Delete track', () => {
                      this.doc.tracks = this.doc.tracks.filter((x) => x !== t);
                    }),
                },
              ]);
            },
          },
          h(
            'div',
            { class: 'row' },
            h(
              'b',
              {
                class: 'clip-t grow',
                ondblclick: () => void prompt('Rename track', t.name).then((n) => n && this.change('Rename', () => (t.name = n))),
              },
              t.name,
            ),
            flip('mute', 'Mute', 'M'),
            flip('solo', 'Solo', 'S'),
            flip('arm', t.kind === 'audio' ? 'Record onto this track' : 'Write played notes onto this track', '●'),
          ),
          v,
          h('i', { class: 'lvl', 'data-t': t.id }),
        );
      }),
    );
  }
  drawBottom() {
    if (this.view !== 'studio') return;
    const t = this.cur(),
      pro = this.ctx.pro;
    this.botBody.className = 'sn-bot-b ' + this.tab;
    if (this.tab === 'notes') {
      const c = this.one();
      if (!c?.notes) {
        fill(
          this.botBody,
          h(
            'p',
            { class: 'dim pad' },
            t?.kind === 'notes'
              ? 'Select a clip to edit its notes, or double-click an empty part of the track to add one.'
              : 'Notes work on instrument and drum tracks. Add one with Add track.',
          ),
        );
        return;
      }
      if (this.notes.el.parentElement !== this.botBody) fill(this.botBody, this.notes.el);
      this.notes.focus();
      return;
    }
    if (this.tab === 'mix') {
      const mk = (t: Track | null) => {
        const l = h('span', { class: 'num' }, (t ? t.vol : this.doc.vol).toFixed(1));
        const s = h(
          'div',
          {
            class: 'strip-m' + (t && t.id === this.track ? ' on' : '') + (t ? '' : ' master'),
            style: { '--c': t?.color ?? '#cfd5d8' },
            onclick: (e: MouseEvent) => {
              if (t && this.track !== t.id && !(e.target as Element).closest('input,button')) {
                this.track = t.id;
                this.drawHeads();
                this.drawBottom();
              }
            },
          },
          h('b', { class: 'clip-t' }, t?.name ?? 'Whole song'),
          t &&
            slider('Balance', {
              min: -100,
              max: 100,
              value: t.pan,
              onInput: (v) => {
                t.pan = v;
                this.player.sync();
              },
              onCommit: () => this.push('Pan'),
            }),
          h(
            'div',
            { class: 'fader' },
            h('input', {
              type: 'range',
              class: 'vfade',
              min: -60,
              max: 12,
              step: 0.5,
              value: String(t ? t.vol : this.doc.vol),
              'aria-label': 'Volume',
              oninput: (e: Event) => {
                const v = +(e.target as HTMLInputElement).value;
                if (t) t.vol = v;
                else this.doc.vol = v;
                this.player.sync();
                l.textContent = v.toFixed(1);
              },
              onchange: () => this.push('Volume'),
            }),
            h('div', { class: 'vm' }, h('i', { 'data-t': t?.id ?? 'master' })),
          ),
          l,
          h(
            'button',
            {
              type: 'button',
              class: 'look',
              onclick: () => {
                if (t) this.track = t.id;
                this.masterFx = !t;
                this.tab = 'track';
                this.tabs.sync();
                this.drawHeads();
                this.drawBottom();
              },
            },
            `Effects ${(t?.fx ?? this.doc.fx).length || ''}`,
          ),
        );
        return s;
      };
      fill(this.botBody, this.doc.tracks.map(mk), mk(null));
      return;
    }
    if (this.tab === 'space') {
      this.drawSpace(t);
      return;
    }
    const m = this.masterFx || !t,
      fx = m ? this.doc.fx : t!.fx,
      live = () => this.player.sync(),
      c = this.one(),
      ct = c && this.trackOf(c.id) === t ? c : null;
    const col = (...k: any[]) => h('div', { class: 'col' }, ...k);
    fill(
      this.botBody,
      col(
        section(
          m ? 'Whole song' : t!.name,
          [
            this.vol(m ? null : t),
            !m &&
              slider('Balance', {
                min: -100,
                max: 100,
                value: t!.pan,
                onInput: (v) => {
                  t!.pan = v;
                  live();
                },
                onCommit: () => this.push('Pan'),
              }),
            !m &&
              t!.kind === 'notes' &&
              h(
                'div',
                { class: 'field' },
                h('span', { class: 'dim' }, 'Instrument'),
                select(
                  'Instrument',
                  INSTS.filter((i) => i.kind === instOf(t!.inst).kind).map((i) => ({ id: i.id, label: i.name })),
                  t!.inst,
                  (v) => this.change('Instrument', () => (t!.inst = v)),
                ),
              ),
            t &&
              h(
                'button',
                {
                  type: 'button',
                  class: 'look',
                  onclick: () => {
                    this.masterFx = !this.masterFx;
                    this.drawBottom();
                  },
                },
                m ? `Back to ${t.name}` : 'Effects for the whole song',
              ),
          ],
          { id: 'sn-t' },
        ),
      ),
      !m &&
        ct &&
        col(
          section(
            ct.name,
            [
              slider('Clip volume', {
                min: -40,
                max: 24,
                step: 0.5,
                value: ct.gain,
                unit: ' dB',
                onInput: (v) => {
                  ct.gain = v;
                  this.draw();
                },
                onCommit: () => this.commit('Clip volume'),
              }),
              slider('Fade in', {
                min: 0,
                max: Math.max(0.1, Math.min(20, ct.dur)),
                step: 0.05,
                value: ct.fadeIn,
                unit: ' s',
                onInput: (v) => {
                  ct.fadeIn = Math.min(v, ct.dur - ct.fadeOut);
                  this.draw();
                },
                onCommit: () => this.commit('Fade'),
              }),
              slider('Fade out', {
                min: 0,
                max: Math.max(0.1, Math.min(20, ct.dur)),
                step: 0.05,
                value: ct.fadeOut,
                unit: ' s',
                onInput: (v) => {
                  ct.fadeOut = Math.min(v, ct.dur - ct.fadeIn);
                  this.draw();
                },
                onCommit: () => this.commit('Fade'),
              }),
              ct.ref &&
                slider('Speed and pitch', {
                  min: 25,
                  max: 400,
                  value: Math.round(ct.rate * 100),
                  def: 100,
                  unit: '%',
                  onInput: (v) => {
                    const s = ct.dur * ct.rate;
                    ct.rate = v / 100;
                    ct.dur = s / ct.rate;
                    this.draw();
                  },
                  onCommit: () => this.commit('Speed'),
                }),
              ct.ref &&
                desktop &&
                h(
                  'div',
                  { class: 'row wrap' },
                  this.fixes().map((g) => btn(g.label, (e) => menu(e.currentTarget as HTMLElement, g.sub!), { icon: g.icon, cls: 'small' })),
                ),
            ],
            { id: 'sn-c' },
          ),
        ),
      col(
        section(
          'Sound',
          [
            h(
              'div',
              { class: 'looks' },
              SOUND_LOOKS.map((l) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'look',
                    onclick: () =>
                      this.change(l.name, () => {
                        if (m) this.doc.fx = [...l.fx(), newFx('limit')];
                        else t!.fx = l.fx();
                      }),
                  },
                  l.name,
                ),
              ),
            ),
          ],
          { id: 'sn-l' },
        ),
      ),
      fx.map((f, i) => {
        const d = fxDef(f.id),
          ps = pro
            ? d.params
            : d.params.filter((p) =>
                [
                  'mix',
                  'low',
                  'lm',
                  'high',
                  'th',
                  'gain',
                  'size',
                  'time',
                  'fb',
                  'amt',
                  'bits',
                  'rate',
                  'depth',
                  'freq',
                  'w',
                  'push',
                  'ceil',
                ].includes(p.id),
              );
        return h(
          'div',
          { class: 'col fxc' + (f.on ? '' : ' off') },
          section(
            d.name,
            ps.map((p) =>
              slider(p.name, {
                min: p.min,
                max: p.max,
                step: p.step,
                def: p.def,
                value: f.p[p.id] ?? p.def,
                unit: p.unit,
                onInput: (v) => {
                  f.p[p.id] = v;
                  live();
                },
                onCommit: () => {
                  this.push(d.name);
                  this.keep();
                },
              }),
            ),
            {
              id: 'fx-' + f.id,
              actions: [
                i > 0 &&
                  btn('Move earlier', () => this.change('Move effect', () => fx.splice(i - 1, 0, fx.splice(i, 1)[0])), {
                    icon: 'arrow-left',
                    iconOnly: true,
                  }),
                btn(f.on ? 'Turn off' : 'Turn on', () => this.change('Effect on or off', () => (f.on = !f.on)), { icon: 'power', iconOnly: true }),
                btn('Remove', () => this.change('Remove effect', () => fx.splice(i, 1)), { icon: 'x', iconOnly: true }),
              ],
            },
          ),
        );
      }),
      h(
        'div',
        { class: 'col addfx' },
        btn(
          'Add effect',
          (e) =>
            menu(
              e.currentTarget as HTMLElement,
              FXS.map((f) => ({ label: f.name, run: () => this.change(`Add ${f.name}`, () => fx.push(newFx(f.id))) })),
            ),
          { icon: 'plus' },
        ),
      ),
    );
  }
  private masterFx = false;
  /** Places each track around the listener. */
  private drawSpace(t: Track | null) {
    const s = 230,
      cv = h('canvas', { class: 'space', width: s * 2, height: s * 2 }),
      pt = (p: { x: number; y: number }) => [s + p.x * s * 0.86, s - p.y * s * 0.86];
    const ls = this.doc.tracks.filter((q) => q.pos);
    const paint = () => {
      const x = cv.getContext('2d')!;
      x.clearRect(0, 0, s * 2, s * 2);
      x.strokeStyle = '#2f3538';
      for (const r of [0.33, 0.66, 1]) {
        x.beginPath();
        x.arc(s, s, s * 0.86 * r, 0, 7);
        x.stroke();
      }
      x.beginPath();
      x.moveTo(s, 8);
      x.lineTo(s, s * 2 - 8);
      x.moveTo(8, s);
      x.lineTo(s * 2 - 8, s);
      x.stroke();
      x.fillStyle = '#8c9499';
      x.font = '20px \"Segoe UI\", Selawik, sans-serif';
      x.textAlign = 'center';
      x.fillText('Front', s, 22);
      x.fillText('Back', s, s * 2 - 8);
      x.beginPath();
      x.arc(s, s, 16, 0, 7);
      x.fill();
      x.beginPath();
      x.moveTo(s - 8, s - 14);
      x.lineTo(s, s - 27);
      x.lineTo(s + 8, s - 14);
      x.fill();
      for (const q of this.doc.tracks)
        if (q.pos) {
          const [a, b] = pt(q.pos),
            r = 13 + q.pos.z * 6;
          x.fillStyle = q.color;
          x.beginPath();
          x.arc(a, b, r, 0, 7);
          x.fill();
          if (q.id === t?.id) {
            x.strokeStyle = '#fff';
            x.lineWidth = 3;
            x.stroke();
            x.lineWidth = 1;
          }
          x.fillStyle = '#d9dde0';
          x.fillText(q.name.slice(0, 16), a, b + r + 20);
        }
    };
    cv.style.touchAction = 'none';
    cv.onpointerdown = (e) => {
      cv.setPointerCapture(e.pointerId);
      const at = (m: PointerEvent) => {
        const r = cv.getBoundingClientRect();
        return { x: (((m.clientX - r.left) / r.width) * 2 - 1) / 0.86, y: -(((m.clientY - r.top) / r.height) * 2 - 1) / 0.86 };
      };
      const p = at(e);
      const g = ls.map((q) => ({ q, d: Math.hypot(q.pos!.x - p.x, q.pos!.y - p.y) })).sort((a, b) => a.d - b.d)[0];
      const q = g && g.d < 0.16 ? g.q : t;
      if (!q) return;
      if (q !== t) {
        this.track = q.id;
        this.drawHeads();
      }
      q.pos ??= { x: 0, y: 1, z: 0, lfe: 0 };
      const mv = (m: PointerEvent) => {
        const v = at(m),
          n = Math.max(1, Math.hypot(v.x, v.y));
        q.pos!.x = v.x / n;
        q.pos!.y = v.y / n;
        this.player.sync();
        paint();
      };
      mv(e);
      cv.onpointermove = mv;
      cv.onpointerup = () => {
        cv.onpointermove = null;
        this.commit('Place in space');
      };
    };
    paint();
    const g = t?.pos ? speakerGains('7.1.4', t.pos.x, t.pos.y, t.pos.z) : null;
    fill(
      this.botBody,
      cv,
      h(
        'div',
        { class: 'col wide' },
        section(
          'Listen through',
          [
            segmented(
              [
                { id: 'stereo', label: 'Speakers' },
                { id: 'binaural', label: 'Headphones, 3D' },
              ],
              () => (this.player.mode === 'binaural' ? 'binaural' : 'stereo') as string,
              (v) => this.player.setMode(v as OutMode),
            ),
            h(
              'p',
              { class: 'dim' },
              'Drag a sound around the listener. With headphones you hear it come from there. Export as 5.1, 7.1 or 7.1.4 to keep the positions for speakers.',
            ),
            h(
              'p',
              { class: 'dim' },
              '7.1.4 is the speaker layout that Dolby Atmos rooms use. These files are plain multichannel sound, not certified Dolby Atmos masters.',
            ),
          ],
          { id: 'sp-a' },
        ),
      ),
      t &&
        h(
          'div',
          { class: 'col' },
          section(
            t.name,
            [
              toggle(
                'Place in space',
                () => !!t.pos,
                (v) => this.change('Place in space', () => (t.pos = v ? { x: 0, y: 1, z: 0, lfe: 0 } : null)),
              ),
              t.pos &&
                slider('Height', {
                  min: 0,
                  max: 100,
                  value: Math.round(t.pos.z * 100),
                  onInput: (v) => {
                    t.pos!.z = v / 100;
                    this.player.sync();
                    paint();
                  },
                  onCommit: () => this.commit('Height'),
                }),
              t.pos &&
                slider('Subwoofer', {
                  min: 0,
                  max: 100,
                  value: t.pos.lfe,
                  onInput: (v) => {
                    t.pos!.lfe = v;
                  },
                  onCommit: () => this.commit('Subwoofer'),
                }),
            ],
            { id: 'sp-b' },
          ),
        ),
      g &&
        this.ctx.pro &&
        h(
          'div',
          { class: 'col' },
          section(
            'Speakers',
            [
              h(
                'div',
                { class: 'spk' },
                LAYOUTS['7.1.4'].names.map((n, i) =>
                  h('div', null, h('i', { style: { height: (i === 3 ? t!.pos!.lfe : g[i] * 100) + '%' } }), h('span', null, n)),
                ),
              ),
            ],
            { id: 'sp-c' },
          ),
        ),
    );
  }
  private tick() {
    const p = this.player,
      t = p.time;
    if (this.view === 'make') this.make.tick(t, p.playing);
    this.pos.textContent = time(t) + '.' + String(Math.floor((t % 1) * 1000)).padStart(3, '0');
    const b = t / (60 / this.doc.bpm);
    this.barPos.textContent = `${Math.floor(b / this.doc.beats) + 1}.${(Math.floor(b) % this.doc.beats) + 1}`;
    const lv = this.rec.stream ? this.rec.level : p.level(),
      x = this.meterC.getContext('2d')!;
    const W = 180,
      v = clamp((toDb(lv) + 60) / 60, 0, 1);
    this.pk = Math.max(v, this.pk - 0.008);
    x.fillStyle = '#000';
    x.fillRect(0, 0, W, 22);
    for (let i = 0; i < 36; i++) {
      const f = i / 36;
      x.fillStyle = f < v || Math.abs(f - this.pk) < 0.015 ? (this.rec.active || f > 0.95 ? '#e5483b' : f > 0.8 ? '#d9a441' : '#aeb6ba') : '#1c2022';
      x.fillRect(i * 5, 3, 4, 16);
    }
    if (p.playing) {
      p.loud.tick();
      const l = p.loud;
      this.lufs.textContent = l.integrated > -69 ? `${l.integrated.toFixed(1)} LUFS   ${l.peak.toFixed(1)} dB` : '';
      this.studio.querySelectorAll<HTMLElement>('[data-t]').forEach((e) => {
        const n = e.dataset.t === 'master' ? null : p.nodes.get(e.dataset.t!);
        const z = clamp((toDb(n ? n.level() : lv) + 60) / 66, 0, 1);
        e.style.setProperty('--l', String(z));
      });
      if (this.view === 'studio') {
        const X = this.X(t),
          w = this.lane.clientWidth;
        if (this.follow && w && (X > w * 0.92 || X < 0)) this.ox = Math.max(0, t - (w * 0.1) / this.px);
        if (X >= 0 && X < w) this.follow = true;
        this.draw();
        if (this.tab === 'notes') this.notes.draw();
      }
    }
    if (this.rec.active && this.view === 'studio') this.draw();
  }
  private pk = 0;

  // ---------- Export ----------
  exportDialog() {
    const end = docLength(this.doc);
    if (!end) {
      toast('There is nothing to export yet.');
      return;
    }
    const loopy = this.view === 'make' && !!this.doc.loop && this.doc.loopOn;
    let id = load('sound.fmt', desktop ? 'mp3' : 'wav32'),
      mode: OutMode = 'stereo',
      target = 'none',
      range = 'all',
      stems = false;
    const list = h('div', { class: 'preset-list two' }),
      note = h('p', { class: 'dim' });
    const surround = () => chansOf(mode) > 2;
    const allow = (p: AudioPreset) =>
      surround()
        ? p.id.startsWith('wav') || (p.id === 'flac' && mode !== '7.1.4') || (p.group === 'Surround' && mode === '5.1')
        : p.group !== 'Surround';
    void codecList().then(({ encoders }) => {
      const has = new Set(encoders.map((e) => e.id));
      const draw = () => {
        const ps = desktop
          ? AUDIO_PRESETS.filter((p) => has.has(p.needs) && allow(p) && (this.ctx.pro || !['wav32', 'alac'].includes(p.id)))
          : AUDIO_PRESETS.filter((p) => p.id === 'wav32');
        if (!ps.some((p) => p.id === id)) id = ps[0].id;
        fill(
          list,
          ps.map((p) =>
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
              h('b', null, p.name),
              h('span', { class: 'dim' }, p.note),
            ),
          ),
        );
        note.textContent =
          mode === '7.1.4'
            ? 'A 12-channel WAV, ready to bring into a Dolby Atmos mastering tool. It is not an Atmos master by itself.'
            : mode === 'binaural'
              ? 'Sounds placed in Space come from around you on headphones.'
              : '';
      };
      draw();
      (redraw as any).f = draw;
    });
    const redraw = () => (redraw as any).f?.();
    const F = (l: string, c: Node) => h('div', { class: 'field' }, h('span', null, l), c);
    dialog(
      'Export sound',
      [
        h(
          'div',
          { class: 'form' },
          list,
          F(
            'Speakers',
            select(
              'Speakers',
              [
                { id: 'stereo', label: 'Stereo' },
                { id: 'binaural', label: 'Headphones, 3D' },
                ...(desktop
                  ? [
                      { id: '5.1', label: '5.1 surround' },
                      { id: '7.1', label: '7.1 surround' },
                      { id: '7.1.4', label: '7.1.4 with height' },
                    ]
                  : []),
              ],
              mode,
              (v) => {
                mode = v as OutMode;
                redraw();
              },
            ),
          ),
          F(
            'Loudness',
            select(
              'Loudness',
              [
                { id: 'none', label: 'Leave as mixed' },
                { id: '-14', label: 'Music streaming, -14 LUFS' },
                { id: '-16', label: 'Podcasts, -16 LUFS' },
                { id: '-23', label: 'Television, -23 LUFS' },
                { id: '-9', label: 'Loud, -9 LUFS' },
              ],
              target,
              (v) => (target = v),
            ),
          ),
          F(
            'Part',
            select(
              'Part',
              [{ id: 'all', label: 'Whole song' }, ...(this.doc.loop ? [{ id: 'loop', label: 'Loop only' }] : [])],
              (range = loopy ? 'loop' : 'all'),
              (v) => (range = v),
            ),
          ),
          this.ctx.pro &&
            desktop &&
            toggle(
              'Save each track as its own file too',
              () => stems,
              (v) => (stems = v),
            ),
          note,
        ),
      ],
      {
        actions: (c) => [
          btn('Cancel', c),
          btn(
            'Export',
            () => {
              c();
              store('sound.fmt', id);
              const [a, b] = range === 'loop' && this.doc.loop ? this.doc.loop : [0, end + (this.tail() ? 2.5 : 0)];
              void this.export(
                AUDIO_PRESETS.find((p) => p.id === id)!,
                mode,
                target === 'none' ? null : +target,
                a,
                b,
                stems,
              );
            },
            { kind: 'solid' },
          ),
        ],
      },
    );
  }
  private tail() {
    return (
      this.doc.fx.concat(...this.doc.tracks.map((t) => t.fx)).some((f) => f.on && (f.id === 'reverb' || f.id === 'delay')) ||
      this.doc.tracks.some((t) => t.kind === 'notes')
    );
  }
  async export(p: AudioPreset, mode: OutMode, lufs: number | null, a: number, b: number, stems = false, path?: string): Promise<FileRef | null> {
    const doc = structuredClone(this.doc),
      load = (c: Clip) => this.source(c),
      ch = chansOf(mode);
    if (!desktop) {
      const pg = progress('Exporting');
      try {
        const parts: Float32Array[] = [];
        await renderDoc(
          doc,
          a,
          b,
          mode,
          load,
          (f) => {
            parts.push(f);
          },
          { on: (v) => pg.set(v), signal: pg.signal },
        );
        const n = parts.reduce((x, y) => x + y.length, 0) / 2,
          L = new Float32Array(n),
          R = new Float32Array(n);
        let i = 0;
        for (const f of parts)
          for (let k = 0; k < f.length; k += 2, i++) {
            L[i] = f[k];
            R[i] = f[k + 1];
          }
        return await saveAs(doc.name + '.wav', wavBlob([L, R], 48000));
      } catch (e) {
        fail('Could not export.')(e);
        return null;
      } finally {
        pg.done();
      }
    }
    const out = path ?? (await pickSavePath(doc.name + '.' + p.ext));
    if (!out) return null;
    const pg = progress(`Exporting ${out.split(/[\\/]/).pop()}`),
      lay = mode in LAYOUTS ? LAYOUTS[mode as '5.1'].ff : 'stereo';
    const one = async (dest: string, only?: string) => {
      const m = new LoudMeter(48000, ch),
        tmp: string | null = lufs !== null ? await desktop!.call('temp', 'mix.wav') : null,
        inp = ['-f', 'f32le', '-ar', '48000', '-ch_layout', lay, '-i', 'pipe:0'],
        e = await Encoder.start([...inp, ...(tmp ? ['-c:a', 'pcm_f32le', '-rf64', 'auto', 'out:' + tmp] : [...p.args, 'out:' + dest])]);
      try {
        await renderDoc(
          doc,
          a,
          b,
          mode,
          load,
          async (f) => {
            m.add(f);
            await e.write(f.buffer);
          },
          { on: (v) => pg.set(v * (tmp ? 0.85 : 1)), signal: pg.signal, only },
        );
        await e.end();
      } catch (x) {
        void e.cancel();
        throw x;
      }
      if (tmp) {
        let g = m.lufs > -69 ? clamp(lufs! - m.lufs, -40, 40) : 0;
        const lim = () => `volume=${g.toFixed(2)}dB,alimiter=limit=0.87:level=0:attack=3:release=60`;
        // Limiting peaks takes some loudness away again, so measure the result and correct it.
        for (let i = 0; i < 3 && m.lufs > -69; i++) {
          const r = /Integrated loudness:\s+I:\s+(-?[\d.]+)/.exec(
            await ffmpeg(['-i', 'in:' + tmp, '-af', lim() + ',ebur128', '-f', 'null', '-'], undefined, pg.signal),
          );
          const e = r ? lufs! - +r[1] : 0;
          if (Math.abs(e) < 0.3) break;
          g = Math.min(g + e, lufs! - m.lufs + 9);
        }
        await ffmpeg(['-i', 'in:' + tmp, '-af', lim(), ...p.args, 'out:' + dest], undefined, pg.signal);
        await desktop!.call('discard', tmp);
      }
    };
    try {
      await one(out);
      if (stems) for (const t of doc.tracks) await one(out.replace(/(\.[^.]+)$/, ` - ${t.name.replace(/[<>:"/\\|?*]+/g, '_')}$1`), t.id);
      const f = await refFromPath(out);
      shelf.add([f], true);
      toast(`Saved ${f.name}. It is also on the Shelf.`, {
        kind: 'ok',
        action: { label: 'Show in folder', run: () => desktop!.call('reveal', out) },
      });
      return f;
    } catch (e) {
      fail('Could not export.')(e);
      return null;
    } finally {
      pg.done();
    }
  }

  // ---------- App ----------
  commands(): Command[] {
    return [
      { id: 'play', label: 'Play or pause', key: 'Space', run: () => this.toggle() },
      { id: 'rec', label: 'Record', key: 'R', run: () => void this.record() },
      { id: 'open', label: 'Open sound or video', key: `${modKey}+O`, run: () => void this.pick() },
      { id: 'save', label: 'Save the project', key: `${modKey}+S`, run: () => void this.save() },
      { id: 'export', label: 'Export', key: `${modKey}+E`, run: () => this.exportDialog() },
      { id: 'extract', label: 'Take the sound out of a video', run: () => void this.extract() },
      { id: 'split', label: 'Split at the playhead', key: 'S', run: () => this.split() },
      { id: 'loop', label: 'Loop', key: 'L', run: () => this.loopB.click() },
      { id: 'marker', label: 'Add a marker', key: 'M', run: () => this.marker(this.player.time) },
      { id: 'fit', label: 'Fit the whole song', key: `${modKey}+0`, run: () => this.fit() },
      { id: 'make', label: 'Go to Make', run: () => this.setView('make') },
      { id: 'studio', label: 'Go to Studio', run: () => this.setView('studio') },
      { id: 'mic', label: 'Microphone and recording', run: () => void this.micDialog() },
    ];
  }
  setPro(p: boolean) {
    this.ctx.pro = p;
    this.lufs.hidden = !p;
    [...this.tabs.children].forEach((b, i) => ((b as HTMLElement).hidden = !p && i === 3));
    if (!p && this.tab === 'space') this.tab = 'track';
    this.tabs.sync();
    this.drawBottom();
    this.make.draw();
    this.draw();
  }
  private static KEYS = 'awsedftgyhujkolp';
  key(e: KeyboardEvent): boolean {
    const m = e.ctrlKey || e.metaKey,
      k = e.key.toLowerCase();
    if (k === ' ') {
      this.toggle();
      return true;
    }
    if (this.tab === 'notes' && this.view === 'studio' && this.notes.key(e)) return true;
    const t = this.cur();
    if (!m && t?.arm && t.kind === 'notes') {
      const i = SoundApp.KEYS.indexOf(k);
      if (i >= 0) {
        if (!e.repeat) this.noteIn(instOf(t.inst).kind === 'drums' ? [36, 38, 39, 42, 46, 45, 50, 56, 70, 49][i % 10] : 60 + i, 0.8);
        return true;
      }
    }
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
          d: () => this.dup(),
          a: () => {
            this.sel = new Set(this.doc.tracks.flatMap((q) => q.clips.map((c) => c.id)));
            this.draw();
          },
          s: () => void this.save(),
          o: () => void this.pick(),
          e: () => this.exportDialog(),
          0: () => this.fit(),
        } as Record<string, () => void>
      )[k];
      if (f) {
        f();
        return true;
      }
      return false;
    }
    const f = (
      {
        s: () => this.split(),
        r: () => void this.record(),
        l: () => this.loopB.click(),
        m: () => this.marker(this.player.time),
        g: () => {
          this.snapOn = !this.snapOn;
          toast(this.snapOn ? 'Snapping on' : 'Snapping off');
        },
        t: () => this.tap(),
        delete: () => this.del(e.shiftKey),
        backspace: () => this.del(e.shiftKey),
        home: () => {
          this.player.seek(0);
          this.ox = 0;
          this.draw();
        },
        end: () => {
          this.player.seek(docLength(this.doc));
          this.draw();
        },
        '+': () => this.zoom(1.4),
        '=': () => this.zoom(1.4),
        '-': () => this.zoom(1 / 1.4),
        0: () => {
          const p = this.picked();
          if (p.length) this.change('Turn off', () => p.forEach(({ c }) => (c.mute = !c.mute)));
        },
        arrowleft: () => {
          this.player.seek(Math.max(0, this.player.time - (e.shiftKey ? 5 : 1)));
          this.draw();
        },
        arrowright: () => {
          this.player.seek(this.player.time + (e.shiftKey ? 5 : 1));
          this.draw();
        },
        escape: () => {
          this.sel.clear();
          this.draw();
          this.drawBottom();
        },
      } as Record<string, () => void>
    )[k];
    if (f) {
      f();
      return true;
    }
    return false;
  }
  keyup(e: KeyboardEvent) {
    const t = this.cur();
    if (t?.arm && t.kind === 'notes') {
      const i = SoundApp.KEYS.indexOf(e.key.toLowerCase());
      if (i >= 0) this.noteIn(instOf(t.inst).kind === 'drums' ? [36, 38, 39, 42, 46, 45, 50, 56, 70, 49][i % 10] : 60 + i, 0);
    }
  }
  resize() {
    this.draw();
    this.notes.draw();
  }
  busy() {
    return this.rec.active;
  }
  destroy() {
    cancelAnimationFrame(this.raf);
    this.off.forEach((f) => f());
    this.rec.close();
    this.make.destroy();
    this.notes.destroy();
    this.player.dispose();
  }
}
export type { Fx };
export default function mount(ctx: AppCtx): AppInstance {
  return new SoundApp(ctx);
}
