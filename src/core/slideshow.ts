import { bus, desktop, FileRef, load, pickFiles, store, uid, urlOf } from './platform';
import { btn, dialog, h, segmented, select, slider, toast, toggle, fail } from './ui';
import { displays, Display } from '../shell/layout';
export interface ShowOpts {
  mode: 'each' | 'mirror' | 'wall';
  secs: number;
  trans: 'fade' | 'cut' | 'slide' | 'push' | 'zoom' | 'wipe';
  fit: 'fit' | 'fill';
  motion: boolean;
  shuffle: boolean;
  loop: boolean;
  caption: boolean;
  backdrop: 'black' | 'blur';
  bezel: number;
}
export const showDefaults: ShowOpts = {
  mode: 'each',
  secs: 5,
  trans: 'fade',
  fit: 'fit',
  motion: true,
  shuffle: false,
  loop: true,
  caption: false,
  backdrop: 'blur',
  bezel: 0,
};
export interface Frame {
  items: { id: string; name: string; path?: string; kind: string; size: number; mtime: number }[];
  i: number;
  o: ShowOpts;
  paused: boolean;
  dir: number;
  sid: string;
}

/** Runs the show: decides what is on screen and when. The output windows only draw. */
export class Show {
  sid = uid('s');
  i: number;
  paused = false;
  list: FileRef[];
  private t = 0;
  private off: (() => void)[] = [];
  private audio: HTMLAudioElement | null = null;
  private step: number;
  constructor(
    refs: FileRef[],
    start: number,
    public o: ShowOpts,
    public count: number,
    private onFrame: (f: Frame, refs: FileRef[]) => void,
    private onEnd: (i: number) => void,
    music?: FileRef[],
  ) {
    const first = refs[start];
    this.list = o.shuffle
      ? [...refs]
          .map((r) => [r === first ? -1 : Math.random(), r] as const)
          .sort((a, b) => a[0] - b[0])
          .map((x) => x[1])
      : refs;
    this.i = o.shuffle ? 0 : start;
    this.step = o.mode === 'each' ? count : 1;
    this.off.push(
      bus.on('show-cmd', (m) => {
        if (m.sid && m.sid !== this.sid) return;
        this.cmd(m.cmd);
      }),
      bus.on('show-hello', () => this.emit(0)),
    );
    if (music?.length) {
      let k = 0;
      this.audio = new Audio(urlOf(music[0]));
      this.audio.volume = 0.7;
      this.audio.onended = () => {
        k = (k + 1) % music.length;
        this.audio!.src = urlOf(music[k]);
        void this.audio!.play();
      };
      void this.audio.play().catch(() => {});
    }
    this.emit(1);
    this.arm();
  }
  private emit(dir: number) {
    this.onFrame(
      { items: this.list.map(({ file, ...r }) => (void file, r)), i: this.i, o: this.o, paused: this.paused, dir, sid: this.sid },
      this.list,
    );
  }
  private arm() {
    clearTimeout(this.t);
    if (!this.paused) this.t = window.setTimeout(() => this.go(1), this.o.secs * 1000);
  }
  go(d: number) {
    const n = this.list.length;
    let i = this.i + d * this.step;
    if (i >= n || i < 0) {
      if (!this.o.loop && i >= n) {
        this.end();
        return;
      }
      i = ((i % n) + n) % n;
    }
    this.i = i;
    this.emit(d);
    this.arm();
  }
  cmd(c: string) {
    if (c === 'next') this.go(1);
    else if (c === 'prev') this.go(-1);
    else if (c === 'pause') {
      this.paused = !this.paused;
      this.paused ? this.audio?.pause() : void this.audio?.play();
      this.emit(0);
      this.arm();
    } else if (c === 'end') this.end();
    else if (c === 'hold') {
      clearTimeout(this.t);
    } else if (c === 'faster' || c === 'slower') {
      this.o.secs = Math.max(1, Math.min(60, this.o.secs + (c === 'faster' ? -1 : 1)));
      this.emit(0);
      this.arm();
    }
  }
  end() {
    clearTimeout(this.t);
    this.off.forEach((f) => f());
    if (this.audio) {
      this.audio.pause();
      this.audio.src = '';
    }
    this.onEnd(this.list[this.i] ? this.i : 0);
  }
}

export async function slideshowDialog(refs: FileRef[], start: number, host: HTMLElement) {
  refs = refs.filter((r) => ['image', 'raw', 'video', 'vector'].includes(r.kind));
  if (!refs.length) {
    toast('Open some pictures first.', { kind: 'bad' });
    return;
  }
  const o: ShowOpts = { ...showDefaults, ...load<Partial<ShowOpts>>('show', {}) },
    ds = await displays();
  let music: FileRef[] = [];
  let on = new Set(
    load<number[]>(
      'show.displays',
      ds.map((d) => d.id),
    ).filter((id) => ds.some((d) => d.id === id)),
  );
  if (!on.size) on = new Set(ds.map((d) => d.id));
  const map = h('div', { class: 'show-map' }),
    field = (l: string, c: Node) => h('div', { class: 'field' }, h('span', null, l), c),
    mLabel = h('span', { class: 'dim' }, 'None');
  const draw = () => {
    const x0 = Math.min(...ds.map((d) => d.bounds.x)),
      y0 = Math.min(...ds.map((d) => d.bounds.y)),
      W = Math.max(...ds.map((d) => d.bounds.x + d.bounds.width)) - x0,
      H = Math.max(...ds.map((d) => d.bounds.y + d.bounds.height)) - y0,
      k = Math.min(560 / W, 170 / H);
    map.style.height = H * k + 'px';
    map.style.width = W * k + 'px';
    const act = ds.filter((d) => on.has(d.id));
    map.replaceChildren(
      ...ds.map((d: Display) =>
        h(
          'button',
          {
            type: 'button',
            class: 'mon mini' + (on.has(d.id) ? ' sel' : ' off'),
            'aria-pressed': String(on.has(d.id)),
            style: {
              left: (d.bounds.x - x0) * k + 'px',
              top: (d.bounds.y - y0) * k + 'px',
              width: d.bounds.width * k - 4 + 'px',
              height: d.bounds.height * k - 4 + 'px',
            },
            onclick: () => {
              if (on.has(d.id)) {
                if (on.size > 1) on.delete(d.id);
              } else on.add(d.id);
              draw();
            },
          },
          on.has(d.id) ? (o.mode === 'each' ? `Picture ${act.indexOf(d) + 1}` : o.mode === 'wall' ? 'Part of one' : 'Same picture') : 'Off',
        ),
      ),
    );
  };
  const fit = segmented(
    [
      { id: 'fit', label: 'Show all of it' },
      { id: 'fill', label: 'Fill the screen' },
    ],
    () => o.fit,
    (v) => (o.fit = v),
  );
  draw();
  dialog(
    'Slideshow',
    [
      ds.length > 1 &&
        h(
          'div',
          { class: 'show-top' },
          map,
          segmented(
            [
              { id: 'each', label: 'A different picture on each' },
              { id: 'wall', label: 'One picture across all' },
              { id: 'mirror', label: 'Same picture on all' },
            ],
            () => o.mode,
            (v) => {
              o.mode = v;
              if (v === 'wall' && o.fit === 'fit') (fit.querySelector('button:last-child') as HTMLButtonElement).click();
              draw();
            },
          ),
        ),
      h(
        'div',
        { class: 'form' },
        slider('Seconds per picture', { min: 1, max: 60, value: o.secs, def: 5, onInput: (v) => (o.secs = v) }),
        field(
          'Transition',
          select(
            'Transition',
            [
              ['fade', 'Fade'],
              ['cut', 'Cut'],
              ['slide', 'Slide'],
              ['push', 'Push'],
              ['zoom', 'Zoom'],
              ['wipe', 'Wipe'],
            ].map(([id, label]) => ({ id, label })),
            o.trans,
            (v) => (o.trans = v as ShowOpts['trans']),
          ),
        ),
        field('Picture', fit),
        field(
          'Around the picture',
          segmented(
            [
              { id: 'blur', label: 'Soft blur' },
              { id: 'black', label: 'Black' },
            ],
            () => o.backdrop,
            (v) => (o.backdrop = v),
          ),
        ),
        toggle(
          'Slow zoom and drift',
          () => o.motion,
          (v) => (o.motion = v),
        ),
        toggle(
          'Shuffle',
          () => o.shuffle,
          (v) => (o.shuffle = v),
        ),
        toggle(
          'Repeat',
          () => o.loop,
          (v) => (o.loop = v),
        ),
        toggle(
          'Show file names',
          () => o.caption,
          (v) => (o.caption = v),
        ),
        field(
          'Music',
          h(
            'div',
            { class: 'row' },
            mLabel,
            btn('Choose', async () => {
              music = await pickFiles({ filters: [{ name: 'Sound', extensions: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus'] }] });
              mLabel.textContent = music.length ? (music.length === 1 ? music[0].name : `${music.length} songs`) : 'None';
            }),
          ),
        ),
      ),
    ],
    {
      actions: (c) => [
        btn('Cancel', c),
        btn(
          'Start slideshow',
          () => {
            store('show', o);
            store('show.displays', [...on]);
            c();
            void startShow(refs, start, o, [...on], host, music).catch(fail('The slideshow could not start.'));
          },
          { kind: 'solid' },
        ),
      ],
    },
  );
}
export async function startShow(refs: FileRef[], start: number, o: ShowOpts, ids: number[], host: HTMLElement, music: FileRef[] = []) {
  const count = Math.max(1, ids.length);
  if (desktop) {
    const s = new Show(
      refs,
      start,
      { ...o },
      count,
      (f) => bus.send('show', f),
      () => {
        void desktop!.call('show-close');
      },
      music,
    );
    await desktop.call('show-open', ids);
    return s;
  }
  const { ShowStage } = await import('../shell/output');
  const box = h('div', { class: 'show-inline' });
  document.body.append(box);
  const st = new ShowStage(box, 0, 1, null, refs);
  void document.documentElement.requestFullscreen?.().catch(() => {});
  const s = new Show(
    refs,
    start,
    { ...o, mode: 'mirror' },
    1,
    (f) => st.show(f),
    () => {
      st.destroy();
      box.remove();
      if (document.fullscreenElement) void document.exitFullscreen();
    },
    music,
  );
  st.cmd = (c) => s.cmd(c);
  void host;
  return s;
}
