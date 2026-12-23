import {
  bufferWav,
  changeSfx,
  Clip,
  DRUMS,
  drawPeaks,
  instOf,
  INSTS,
  Note,
  peaksOf,
  renderSfx,
  SFX,
  Sfx,
  SFX_PARAMS,
  SOUND_LOOKS,
  Track,
} from '../core/audio';
import { shelf } from '../core/shelf';
import { desktop, FileRef, keepPath, refFromBlob, writePath } from '../core/platform';
import { btn, clamp, fail, fill, frame, h, icon, segmented, select, slider, SliderEl, time, toast } from '../core/ui';
import { NAMES, SCALES } from './sound-notes';
import type { SoundApp } from './sound';

const HUES = ['#d58a83', '#d9a878', '#d6c680', '#9dc78f', '#7dc0b2', '#83a9d6', '#a695d6', '#cc8fc0'];
/** The easy side of Sound Studio: a tune and a beat that always fit together, big effect buttons, and one record button. */
export class MakeView {
  el = h('div', { class: 'mk-w' });
  private tab: 'music' | 'fx' | 'rec' = 'music';
  private body = h('div', { class: 'mk-b' });
  private seg;
  private cells: { b: HTMLElement; step: number }[] = [];
  private lastStep = -1;
  private sfx: Sfx = SFX[0].make();
  private sfxName = 'Laser';
  private buf: AudioBuffer | null = null;
  private playing: AudioBufferSourceNode | null = null;
  private rec: { ref: FileRef; clip: Clip; track: Track } | null = null;
  private scope: HTMLCanvasElement | null = null;
  constructor(private app: SoundApp) {
    this.seg = segmented(
      [
        { id: 'music', label: 'Make music' },
        { id: 'fx', label: 'Sound effects' },
        { id: 'rec', label: 'Record' },
      ],
      () => this.tab,
      (v) => {
        this.tab = v as typeof this.tab;
        this.draw();
      },
      'big',
    );
    this.el.append(h('div', { class: 'mk-h' }, this.seg), this.body);
    this.draw();
  }
  show(t: 'music' | 'fx' | 'rec') {
    this.tab = t;
    this.seg.sync();
    this.draw();
  }
  destroy() {
    this.stopFx();
  }
  draw() {
    this.cells = [];
    this.scope = null;
    if (this.tab === 'music') this.music();
    else if (this.tab === 'fx') this.effects();
    else this.record();
  }

  // ---------- Tune and beat ----------
  private part(kind: 'keys' | 'drums'): { t: Track; c: Clip } | null {
    for (const t of this.app.doc.tracks)
      if (t.kind === 'notes' && instOf(t.inst).kind === kind) {
        const c = t.clips.find((k) => k.notes && k.t < 0.01);
        if (c) return { t, c };
      }
    return null;
  }
  private ensure(kind: 'keys' | 'drums') {
    const p = this.part(kind);
    if (p) return p;
    const a = this.app,
      t = a.addTrack('notes', kind === 'keys' ? 'Tune' : 'Beat', kind === 'keys' ? 'marimba' : 'kit', false);
    const c = a.newClip({ name: t.name, t: 0, dur: (60 / a.doc.bpm) * 8, notes: [] });
    t.clips.push(c);
    return { t, c };
  }
  private pitches() {
    const s = SCALES[this.app.doc.scale] ?? SCALES.happy,
      out: number[] = [];
    for (let o = 0; out.length < 8; o++) for (const n of s.n) if (out.length < 8) out.push(60 + this.app.doc.key + o * 12 + n);
    return out.reverse();
  }
  private music() {
    const a = this.app,
      N = 32,
      grid = (kind: 'keys' | 'drums', rows: { p: number; name: string; col: string }[]) => {
        const p = this.part(kind),
          g = h('div', { class: 'mk-grid', style: { '--n': N } });
        let paint: boolean | null = null;
        rows.forEach((r) => {
          g.append(
            h(
              'button',
              {
                type: 'button',
                class: 'mk-l',
                onclick: () => {
                  const q = this.ensure(kind);
                  void a.player.hit(q.t, r.p);
                },
              },
              r.name,
            ),
          );
          for (let s = 0; s < N; s++) {
            const has = () => {
              const q = this.part(kind);
              return q?.c.notes!.find((n) => n.p === r.p && Math.abs(n.t - s / 4) < 0.01);
            };
            const b = h('button', {
              type: 'button',
              class: 'mk-c' + (s % 16 === 0 ? ' bar' : s % 4 === 0 ? ' beat' : ''),
              style: { '--c': r.col },
              'aria-label': `${r.name}, step ${s + 1}`,
              'aria-pressed': String(!!(p && has())),
            });
            const put = (on: boolean) => {
              const q = this.ensure(kind),
                n = has();
              if (on === !!n) return;
              if (on) {
                q.c.notes!.push({ t: s / 4, d: 0.25, p: r.p, v: 0.85 });
                void a.player.hit(q.t, r.p);
              } else q.c.notes = q.c.notes!.filter((x) => x !== n);
              b.setAttribute('aria-pressed', String(on));
            };
            b.onpointerdown = (e) => {
              (e.target as Element).releasePointerCapture?.(e.pointerId);
              a.begin();
              paint = !has();
              put(paint);
              addEventListener(
                'pointerup',
                () => {
                  if (paint !== null) {
                    paint = null;
                    a.commit(kind === 'keys' ? 'Tune' : 'Beat');
                  }
                },
                { once: true },
              );
            };
            b.onpointerenter = () => {
              if (paint !== null) put(paint);
            };
            b.onkeydown = (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                a.begin();
                put(!has());
                a.commit('Note');
              }
            };
            this.cells.push({ b, step: s });
            g.append(b);
          }
        });
        return g;
      };
    const pick = (kind: 'keys' | 'drums') => {
      const p = this.part(kind);
      return select(
        kind === 'keys' ? 'Instrument' : 'Drum kit',
        INSTS.filter((i) => i.kind === kind).map((i) => ({ id: i.id, label: i.name })),
        p?.t.inst ?? (kind === 'keys' ? 'marimba' : 'kit'),
        (v) =>
          a.change('Instrument', () => {
            this.ensure(kind).t.inst = v;
          }),
      );
    };
    const clear = (kind: 'keys' | 'drums') =>
        btn(
          'Clear',
          () =>
            a.change('Clear', () => {
              const p = this.part(kind);
              if (p) p.c.notes = [];
            }),
          { cls: 'small' },
        ),
      dice = (kind: 'keys' | 'drums') =>
        btn(
          'Surprise me',
          () => {
            a.change('Surprise', () => {
              const p = this.ensure(kind);
              p.c.notes = kind === 'keys' ? this.tune() : this.beat();
            });
            if (!a.player.playing) a.toggle();
          },
          { icon: 'dices', cls: 'small' },
        );
    fill(
      this.body,
      h(
        'div',
        { class: 'mk-music' },
        h(
          'div',
          { class: 'mk-bar' },
          h('h2', null, 'Tune'),
          pick('keys'),
          select(
            'Mood',
            Object.entries(SCALES)
              .filter(([k]) => k !== 'all')
              .map(([k, v]) => ({ id: k, label: v.name })),
            a.doc.scale,
            (v) =>
              a.change('Mood', () => {
                const o = this.pitches(),
                  p = this.part('keys');
                a.doc.scale = v;
                const n = this.pitches();
                p?.c.notes!.forEach((x) => {
                  const i = o.indexOf(x.p);
                  if (i >= 0) x.p = n[i];
                });
              }),
          ),
          h('span', { class: 'grow' }),
          dice('keys'),
          clear('keys'),
        ),
        grid(
          'keys',
          this.pitches().map((p, i) => ({ p, name: NAMES[p % 12], col: HUES[7 - i] })),
        ),
        h('div', { class: 'mk-bar' }, h('h2', null, 'Beat'), pick('drums'), h('span', { class: 'grow' }), dice('drums'), clear('drums')),
        grid(
          'drums',
          DRUMS.slice(0, 6).map((d, i) => ({ p: d.p, name: d.name, col: ['#c9d0d4', '#b4bdc2', '#a0aab0', '#8f999f', '#9fb0b8', '#8d9da6'][i] })),
        ),
        h(
          'div',
          { class: 'mk-foot' },
          btn(
            'Make the song longer',
            () => {
              a.change('Repeat', () => {
                for (const k of ['keys', 'drums'] as const) {
                  const p = this.part(k);
                  if (!p || !p.c.notes!.length) continue;
                  const end = Math.max(...p.t.clips.map((c) => c.t + c.dur));
                  p.t.clips.push({ ...structuredClone(p.c), id: a.newId(), t: end });
                }
              });
              toast('Added two more bars. Open Studio to arrange them.', { action: { label: 'Open Studio', run: () => a.setView('studio') } });
            },
            { icon: 'copy-plus' },
          ),
          btn(
            'Add another instrument',
            () => {
              a.setView('studio');
              a.change('Add track', () => a.addTrack('notes', 'Piano', 'piano'));
            },
            { icon: 'plus' },
          ),
        ),
      ),
    );
  }
  private tune(): Note[] {
    const p = this.pitches(),
      out: Note[] = [];
    let i = 3 + Math.floor(Math.random() * 3);
    const rhythm = [
      [0, 2, 4, 6, 8, 11, 14],
      [0, 3, 6, 8, 10, 12],
      [0, 4, 6, 8, 12, 14],
      [0, 2, 3, 6, 8, 10, 11, 14],
    ][Math.floor(Math.random() * 4)];
    const motif = rhythm.map((s) => {
      i = clamp(i + [-2, -1, -1, 0, 1, 1, 2][Math.floor(Math.random() * 7)], 0, 7);
      return [s, i];
    });
    motif.forEach(([s, k]) => {
      out.push({ t: s / 4, d: 0.25, p: p[k], v: 0.85 });
      out.push({ t: (s + 16) / 4, d: 0.25, p: p[s > 9 ? 7 - Math.floor(k / 2) : k], v: 0.85 });
    });
    return out;
  }
  private beat(): Note[] {
    const out: Note[] = [],
      put = (p: number, l: number[]) => l.forEach((s) => out.push({ t: s / 4, d: 0.25, p, v: 0.85 }));
    const k = [
        [0, 6, 8, 14],
        [0, 4, 8, 12],
        [0, 3, 8, 10],
        [0, 7, 10],
      ][Math.floor(Math.random() * 4)],
      hh = Math.random() < 0.5 ? 2 : 1;
    for (const b of [0, 16]) {
      put(
        36,
        k.map((s) => s + b),
      );
      put(
        38,
        [4, 12].map((s) => s + b),
      );
      put(
        42,
        [...Array(16 / hh)].map((_, i) => i * hh + b).filter((s) => s % 16 !== 14),
      );
      put(46, [14 + b]);
    }
    put(39, [28, 30]);
    return out;
  }

  // ---------- Effects ----------
  private stopFx() {
    try {
      this.playing?.stop();
    } catch {
      /* already stopped */
    }
    this.playing = null;
  }
  private async playFx() {
    const a = this.app.player;
    await a.ctx.resume();
    const b = await renderSfx(this.sfx);
    this.buf = b;
    this.stopFx();
    const s = a.ctx.createBufferSource();
    s.buffer = b;
    s.connect(a.out);
    s.start();
    this.playing = s;
    this.drawScope();
  }
  private drawScope = frame(() => {
    const c = this.scope,
      b = this.buf;
    if (!c || !b) return;
    const k = devicePixelRatio || 1;
    c.width = c.clientWidth * k;
    c.height = c.clientHeight * k;
    const x = c.getContext('2d')!;
    x.fillStyle = '#cfd5d8';
    drawPeaks(x, peaksOf(b, 1200), 0, b.duration, 0, 0, c.width, c.height, 1.1);
  });
  private async fxRef(): Promise<FileRef> {
    const w = bufferWav(this.buf ?? (await renderSfx(this.sfx))),
      n = this.sfxName + '.wav';
    return desktop ? writePath(await keepPath('music', n), w) : refFromBlob(w, n);
  }
  private effects() {
    const sl: SliderEl[] = [],
      pro = this.app.ctx.pro,
      ps = SFX_PARAMS.filter((p) => pro || ['start', 'slide', 'len', 'noise', 'wobble', 'echo'].includes(p.id));
    const set = (s: Sfx, n?: string) => {
        this.sfx = s;
        if (n) this.sfxName = n;
        ps.forEach((p, i) => sl[i].set((s as any)[p.id]));
        title.textContent = this.sfxName;
        void this.playFx();
      },
      title = h('h2', null, this.sfxName);
    const cv = h('canvas', { class: 'mk-scope', draggable: true, 'data-tip': 'Click to play', onclick: () => void this.playFx() });
    this.scope = cv;
    fill(
      this.body,
      h(
        'div',
        { class: 'mk-fx' },
        h(
          'div',
          { class: 'pads' },
          SFX.map((f) => h('button', { type: 'button', class: 'padb', onclick: () => set(f.make(), f.name) }, icon(f.icon), h('b', null, f.name))),
        ),
        h(
          'div',
          { class: 'mk-side' },
          h(
            'div',
            { class: 'row' },
            title,
            h('span', { class: 'grow' }),
            btn('Play', () => void this.playFx(), { icon: 'play', iconOnly: true }),
          ),
          cv,
          btn('Change it a bit', () => set(changeSfx(this.sfx)), { icon: 'dices' }),
          h(
            'div',
            null,
            ps.map((p) => {
              const s = slider(p.name, {
                min: p.min,
                max: p.max,
                step: p.step,
                def: p.def,
                value: (this.sfx as any)[p.id],
                unit: p.unit,
                onInput: (v) => ((this.sfx as any)[p.id] = v),
                onCommit: () => void this.playFx(),
              });
              sl.push(s);
              return s;
            }),
          ),
          h(
            'div',
            { class: 'row wrap' },
            btn(
              'Add to my song',
              () =>
                void this.fxRef()
                  .then((r) => this.app.addFile(r, this.app.player.time, 'Sound effects'))
                  .then(() =>
                    toast(`${this.sfxName} is in your song.`, { kind: 'ok', action: { label: 'Show', run: () => this.app.setView('studio') } }),
                  )
                  .catch(fail('Could not add it.')),
              { kind: 'solid' },
            ),
            btn(
              'Put on Shelf',
              () =>
                void this.fxRef()
                  .then((r) => {
                    shelf.add([r]);
                  })
                  .catch(fail('Could not save it.')),
              { icon: 'layers-plus' },
            ),
          ),
        ),
      ),
    );
    void renderSfx(this.sfx).then((b) => {
      this.buf = b;
      this.drawScope();
    });
  }

  // ---------- Record ----------
  private record() {
    const a = this.app,
      cv = h('canvas', { class: 'mk-wave' }),
      t = h('span', { class: 'num mk-time' }, '0:00.0'),
      b = h('button', { type: 'button', class: 'recb', 'aria-label': 'Record', onclick: () => void a.record().then(() => this.draw()) }, h('i'));
    this.scope = cv;
    const loop = () => {
      if (!cv.isConnected) return;
      const r = a.rec,
        k = devicePixelRatio || 1;
      b.classList.toggle('on', r.active);
      if (r.active) {
        t.textContent = time(r.seconds) + '.' + Math.floor((r.seconds % 1) * 10);
        const W = (cv.width = cv.clientWidth * k),
          H = (cv.height = cv.clientHeight * k),
          x = cv.getContext('2d')!;
        x.fillStyle = '#e5483b';
        const n = Math.min(W / 3 / k, r.peaks.length / 8);
        for (let i = 0; i < n; i++) {
          let m = 0;
          const s = r.peaks.length - (Math.floor(i) + 1) * 8;
          for (let q = 0; q < 8; q++) m = Math.max(m, Math.abs(r.peaks[s + q] ?? 0));
          const hh = Math.max(2 * k, (m / 127) * H);
          x.fillRect(W - (i + 1) * 3 * k, (H - hh) / 2, 2 * k, hh);
        }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    const last = a.lastRec;
    const looks =
      last && !a.rec.active
        ? h(
            'div',
            { class: 'mk-looks' },
            h('h2', null, 'Change how it sounds'),
            ...['Basics', 'Voices', 'Places'].map((g) =>
              h(
                'div',
                { class: 'looks' },
                SOUND_LOOKS.filter((l) => l.group === g).map((l) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'look',
                      onclick: () => {
                        a.change(l.name, () => {
                          a.doc.tracks.find((x) => x.id === last.track)!.fx = l.fx();
                        });
                        a.playClip(last.clip);
                      },
                    },
                    l.name,
                  ),
                ),
              ),
            ),
            h(
              'div',
              { class: 'looks' },
              (
                [
                  ['Chipmunk', 1.5],
                  ['High', 1.2],
                  ['Normal', 1],
                  ['Deep', 0.84],
                  ['Giant', 0.66],
                ] as [string, number][]
              ).map(([n, r]) =>
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'look',
                    onclick: () => {
                      a.change(n, () => {
                        const c = a.clipById(last.clip);
                        if (c) {
                          const src = c.dur * c.rate;
                          c.rate = r;
                          c.dur = src / r;
                        }
                      });
                      a.playClip(last.clip);
                    },
                  },
                  n,
                ),
              ),
            ),
            h(
              'div',
              { class: 'row' },
              btn('Play it', () => a.playClip(last.clip), { icon: 'play' }),
              btn('Open in Studio', () => a.setView('studio'), { icon: 'audio-lines' }),
              btn('Save', () => a.exportDialog(), { icon: 'download' }),
            ),
          )
        : h(
            'p',
            { class: 'dim' },
            a.rec.active
              ? 'Press the button again to stop.'
              : 'Press the button and make a noise. Your voice, a drum on the table, rain at the window.',
          );
    fill(this.body, h('div', { class: 'mk-rec' }, cv, b, t, looks));
  }
  /** Called on every frame while playing. */
  tick(t: number, on: boolean) {
    if (this.tab !== 'music') return;
    const s = on ? Math.floor((t / (60 / this.app.doc.bpm)) * 4) % 32 : -1;
    if (s === this.lastStep) return;
    this.lastStep = s;
    for (const c of this.cells) c.b.classList.toggle('now', c.step === s);
  }
}
