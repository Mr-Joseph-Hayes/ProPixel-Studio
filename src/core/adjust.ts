import { clone, curveLut, defaults, Develop, Engine, Fx, FX, fxDef, GEOMETRY, lutNames, newFx, parseCube, registerLut, Wheel } from './engine';
import { btn, clamp, fail, fill, frame, h, icon, menu, prompt, section, segmented, slider, SliderEl, toast, toggle } from './ui';
import { load, pickFiles, saveAs, store, textOf } from './platform';
import { kv } from './kv';

export interface AdjustHost {
  get(): Develop;
  /** `done` is false while a slider is still moving. */ set(d: Develop, done: boolean, what: string): void;
  engine: () => Engine;
  pickWb?: () => void;
  kelvin?: () => boolean;
  parts?: ('light' | 'color' | 'detail' | 'curve' | 'mix' | 'grade' | 'optics' | 'looks' | 'effects' | 'lut')[];
  histogram?: boolean;
}
const HUES = ['#d9453c', '#dc8638', '#d9c53a', '#4fae4d', '#3fb0b5', '#4a72d6', '#8b56cf', '#cc4aa6'],
  HNAME = ['Reds', 'Oranges', 'Yellows', 'Greens', 'Aquas', 'Blues', 'Purples', 'Magentas'];

export interface Look {
  id: string;
  name: string;
  group: string;
  dev: Partial<Develop>;
}
const fx = (id: string, amount: number, size?: number, x: Partial<Fx> = {}): Fx => ({
  ...newFx(id),
  amount,
  ...(size !== undefined ? { size } : {}),
  ...x,
});
const S = (a: number, b: number): [number, number][] => [
  [0, a],
  [0.25, 0.25 - b],
  [0.75, 0.75 + b],
  [1, 1 - a * 0.4],
];
export const LOOKS: Look[] = [
  { id: 'punch', name: 'Crisp', group: 'Natural', dev: { contrast: 18, clarity: 16, texture: 14, vibrance: 18, shadows: 10, highlights: -14 } },
  {
    id: 'soft',
    name: 'Soft light',
    group: 'Natural',
    dev: { contrast: -14, highlights: -28, shadows: 26, clarity: -14, vibrance: 6, temp: 5, fx: [fx('bloom', 18, 45)] },
  },
  {
    id: 'port',
    name: 'Portrait',
    group: 'Natural',
    dev: {
      exposure: 0.12,
      highlights: -18,
      shadows: 16,
      clarity: -6,
      temp: 5,
      hsl: [
        [4, -8, 4],
        [2, -6, 8],
        [0, -12, 4],
        [0, -18, 0],
        [0, 0, 0],
        [0, -10, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
    },
  },
  {
    id: 'land',
    name: 'Landscape',
    group: 'Natural',
    dev: {
      contrast: 12,
      dehaze: 16,
      clarity: 20,
      vibrance: 28,
      highlights: -30,
      shadows: 24,
      hsl: [
        [0, 4, 0],
        [0, 8, 0],
        [-8, 6, 0],
        [6, 8, -6],
        [0, 8, 0],
        [-4, 14, -10],
        [0, 0, 0],
        [0, 0, 0],
      ],
    },
  },
  {
    id: 'food',
    name: 'Food',
    group: 'Natural',
    dev: {
      exposure: 0.2,
      temp: 8,
      vibrance: 22,
      contrast: 10,
      texture: 10,
      hsl: [
        [0, 12, 0],
        [0, 12, 4],
        [0, 6, 4],
        [0, 8, 0],
        [0, 0, 0],
        [0, -14, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
    },
  },
  {
    id: 'gold',
    name: 'Golden hour',
    group: 'Film',
    dev: {
      temp: 24,
      tint: 4,
      highlights: -20,
      shadows: 14,
      vibrance: 14,
      gradeS: { h: 285, s: 14, l: 0 },
      gradeM: { h: 60, s: 8, l: 0 },
      gradeH: { h: 75, s: 26, l: 0 },
      vignette: -14,
    },
  },
  {
    id: 'kine',
    name: 'Cinema',
    group: 'Film',
    dev: {
      contrast: 14,
      saturation: -8,
      curve: S(0.03, 0.035),
      gradeS: { h: 215, s: 26, l: -4 },
      gradeM: { h: 200, s: 6, l: 0 },
      gradeH: { h: 65, s: 20, l: 0 },
      grain: 12,
      vignette: -12,
    },
  },
  {
    id: 'fade',
    name: 'Faded print',
    group: 'Film',
    dev: {
      curve: [
        [0, 0.09],
        [0.3, 0.31],
        [0.7, 0.72],
        [1, 0.94],
      ],
      saturation: -16,
      temp: 6,
      grain: 20,
      gradeS: { h: 170, s: 12, l: 4 },
    },
  },
  {
    id: 'chrome',
    name: 'Slide film',
    group: 'Film',
    dev: { contrast: 26, vibrance: 24, saturation: 6, curve: S(0, 0.045), blacks: -10, grain: 8, gradeS: { h: 250, s: 10, l: 0 } },
  },
  {
    id: 'neg',
    name: 'Colour negative',
    group: 'Film',
    dev: {
      contrast: -6,
      highlights: -20,
      shadows: 16,
      curveB: [
        [0, 0.05],
        [1, 0.95],
      ],
      curveR: [
        [0, 0.01],
        [0.5, 0.52],
        [1, 1],
      ],
      grain: 22,
      saturation: -6,
      fx: [fx('halation', 32, 35)],
    },
  },
  {
    id: 'night',
    name: 'Neon night',
    group: 'Film',
    dev: {
      contrast: 18,
      temp: -18,
      tint: 14,
      vibrance: 34,
      blacks: -12,
      gradeS: { h: 260, s: 30, l: 0 },
      gradeH: { h: 330, s: 18, l: 0 },
      fx: [fx('bloom', 38, 50)],
    },
  },
  { id: 'mono', name: 'Classic mono', group: 'Black and white', dev: { mono: true, contrast: 16, clarity: 12, grain: 14 } },
  { id: 'noir', name: 'Noir', group: 'Black and white', dev: { mono: true, contrast: 46, blacks: -24, clarity: 22, grain: 28, vignette: -34 } },
  {
    id: 'silver',
    name: 'Silver',
    group: 'Black and white',
    dev: { mono: true, highlights: -24, shadows: 28, clarity: 26, texture: 20, gradeS: { h: 250, s: 8, l: 0 }, gradeH: { h: 80, s: 6, l: 0 } },
  },
  {
    id: 'matte',
    name: 'Matte mono',
    group: 'Black and white',
    dev: {
      mono: true,
      contrast: -10,
      curve: [
        [0, 0.1],
        [0.5, 0.5],
        [1, 0.93],
      ],
      grain: 18,
    },
  },
];
let mine: Look[] = [];
const mineReady = kv
  .get<Look[]>('looks')
  .then((l) => {
    mine = l ?? [];
  })
  .catch(() => {});
const lutsReady = kv
  .all<{ size: number; data: Float32Array }>('lut:')
  .then((l) => l.forEach(([k, v]) => registerLut(k.slice(4), v)))
  .catch(() => {});
export const applyLook = (d: Develop, l: Partial<Develop>): Develop => {
  const n = defaults();
  for (const k of GEOMETRY) (n as any)[k] = d[k];
  return { ...n, masks: d.masks, ...clone(l) };
};
let clip: Partial<Develop> | null = null;
export const copyLook = (d: Develop) => {
  const c: any = clone(d);
  for (const k of GEOMETRY) delete c[k];
  delete c.masks;
  clip = c;
  localStorage.setItem('pp.clip', JSON.stringify(c));
};
export const pasteLook = (): Partial<Develop> | null => clip ?? load('clip', null);

/** The adjustment panel: the same controls for photos, video and the camera. */
export function adjustPanel(host: AdjustHost): { el: HTMLElement; sync(): void; setPro(p: boolean): void } {
  let pro = false;
  const el = h('div', { class: 'adjust' });
  const sl: [SliderEl, () => number][] = [];
  const syncs: (() => void)[] = [];
  const parts = new Set(host.parts ?? ['light', 'color', 'detail', 'curve', 'mix', 'grade', 'optics', 'looks', 'effects', 'lut']);
  const up = (f: (d: Develop) => void, done: boolean, what: string) => {
    const d = clone(host.get());
    f(d);
    host.set(d, done, what);
  };
  type NumKey = { [K in keyof Develop]: Develop[K] extends number ? K : never }[keyof Develop];
  const S1 = (label: string, k: NumKey, o: Partial<Parameters<typeof slider>[1]> = {}) => {
    const s = slider(label, {
      min: -100,
      max: 100,
      value: host.get()[k] as number,
      def: defaults()[k] as number,
      onInput: (v) => up((d) => ((d as any)[k] = v), false, label),
      onCommit: (v) => up((d) => ((d as any)[k] = v), true, label),
      ...o,
    });
    sl.push([s, () => host.get()[k] as number]);
    return s;
  };
  function build() {
    sl.length = 0;
    syncs.length = 0;
    const P = pro;
    const list: (Node | false)[] = [];
    if (parts.has('looks'))
      list.push(
        section('Looks', [looks()], {
          open: true,
          id: 'looks',
          actions: [
            btn(
              'Save as a look',
              async () => {
                const n = await prompt('Name this look', 'My look');
                if (!n) return;
                const d: any = clone(host.get());
                for (const k of [...GEOMETRY, 'masks']) delete d[k];
                mine.push({ id: 'u' + Date.now(), name: n, group: 'Yours', dev: d });
                await kv.set('looks', mine);
                build();
              },
              { icon: 'plus', iconOnly: true },
            ),
          ],
        }),
      );
    if (parts.has('light'))
      list.push(
        section(
          'Light',
          [
            S1('Exposure', 'exposure', { min: -5, max: 5, step: 0.05, fmt: (v) => (v > 0 ? '+' : '') + v.toFixed(2) }),
            S1('Contrast', 'contrast'),
            S1('Highlights', 'highlights'),
            S1('Shadows', 'shadows'),
            P && S1('Whites', 'whites'),
            P && S1('Blacks', 'blacks'),
          ],
          { actions: [btn('Auto', () => up((d) => Object.assign(d, host.engine().autoTone()), true, 'Auto light'), { cls: 'small' })] },
        ),
      );
    if (parts.has('color'))
      list.push(
        section(
          'White balance and colour',
          [
            S1('Temperature', 'temp', { track: 'linear-gradient(90deg,#3d6fd0,#8a8f94 50%,#d99a35)' }),
            S1('Tint', 'tint', { track: 'linear-gradient(90deg,#4aa35c,#8a8f94 50%,#c050a8)' }),
            S1('Vibrance', 'vibrance'),
            S1('Saturation', 'saturation', { track: 'linear-gradient(90deg,#777,#a77 60%,#d43c3c)' }),
            P &&
              toggleRow(
                'Black and white',
                () => host.get().mono,
                (v) => up((d) => (d.mono = v), true, 'Black and white'),
              ),
          ],
          {
            id: 'color',
            actions: [
              host.pickWb && btn('Pick a neutral spot', host.pickWb, { icon: 'pipette', iconOnly: true, key: 'W' }),
              btn('Auto', () => up((d) => Object.assign(d, host.engine().autoWb()), true, 'Auto white balance'), { cls: 'small' }),
            ],
          },
        ),
      );
    if (parts.has('detail'))
      list.push(
        section(
          'Presence and detail',
          [
            S1('Clarity', 'clarity'),
            P && S1('Texture', 'texture'),
            S1('Dehaze', 'dehaze'),
            S1('Sharpen', 'sharpen', { min: 0 }),
            P && S1('Sharpen radius', 'sharpRadius', { min: 0.5, max: 3, step: 0.1, def: 1 }),
            S1('Noise reduction', 'denoise', { min: 0 }),
            P && S1('Colour noise', 'denoiseColor', { min: 0 }),
          ],
          { open: P },
        ),
      );
    if (P && parts.has('curve')) list.push(section('Tone curve', [curves()], { open: true }));
    if (P && parts.has('mix')) list.push(section('Colour mixer', [mixer()], { open: false }));
    if (P && parts.has('grade')) list.push(section('Colour grading', [grading()], { open: false }));
    if (P && parts.has('lut')) list.push(section('LUT', [lut()], { open: false }));
    if (parts.has('effects'))
      list.push(
        section('Effects', [effects()], { open: true, id: 'fx' }),
        section(
          'Finish',
          [
            S1('Vignette', 'vignette'),
            P && S1('Vignette size', 'vigMid', { min: 0, def: 50 }),
            S1('Grain', 'grain', { min: 0 }),
            P && S1('Grain size', 'grainSize', { min: 0, def: 30 }),
          ],
          { open: false },
        ),
      );
    if (P && parts.has('optics'))
      list.push(
        section(
          'Lens and perspective',
          [S1('Distortion', 'distort'), S1('Colour fringing', 'fringe'), S1('Vertical', 'keyV'), S1('Horizontal', 'keyH')],
          { open: false },
        ),
      );
    fill(el, list);
  }
  const toggleRow = (l: string, g: () => boolean, s: (v: boolean) => void) => {
    const t = toggle(l, g, s);
    syncs.push(() => (t as any).sync());
    return t;
  };
  function looks() {
    const box = h('div', { class: 'looks' });
    const draw = () => {
      const g = new Map<string, Look[]>();
      for (const l of [...mine, ...LOOKS]) g.set(l.group, [...(g.get(l.group) ?? []), l]);
      fill(
        box,
        h('button', { type: 'button', class: 'look', onclick: () => host.set(applyLook(host.get(), {}), true, 'Original') }, 'Original'),
        [...g].map(([n, ls]) => [
          h('span', { class: 'look-g' }, n),
          ls.map((l) =>
            h(
              'button',
              {
                type: 'button',
                class: 'look',
                onclick: () => host.set(applyLook(host.get(), l.dev), true, l.name),
                oncontextmenu: (e: MouseEvent) => {
                  if (l.group !== 'Yours') return;
                  menu({ x: e.clientX, y: e.clientY }, [
                    {
                      label: 'Delete look',
                      icon: 'trash-2',
                      danger: true,
                      run: async () => {
                        mine = mine.filter((x) => x !== l);
                        await kv.set('looks', mine);
                        draw();
                      },
                    },
                  ]);
                },
              },
              l.name,
            ),
          ),
        ]),
      );
    };
    void mineReady.then(draw);
    draw();
    return box;
  }
  function curves() {
    let ch: 'curve' | 'curveR' | 'curveG' | 'curveB' = 'curve';
    const c = h('canvas', {
        class: 'curve',
        width: 512,
        height: 512,
        tabindex: '0',
        'aria-label': 'Tone curve. Click to add a point, double-click a point to remove it.',
      }),
      x = c.getContext('2d')!;
    let hist: ReturnType<Engine['histogram']> | null = null,
      grab = -1;
    const col = { curve: '#e3e7e9', curveR: '#e0584f', curveG: '#54b463', curveB: '#5b86e5' };
    const draw = () => {
      const n = 512;
      x.clearRect(0, 0, n, n);
      if (hist) {
        const a = ch === 'curveR' ? hist.r : ch === 'curveG' ? hist.g : ch === 'curveB' ? hist.b : hist.l,
          m = Math.max(1, ...[...a].slice(2, 253));
        x.fillStyle = 'rgba(255,255,255,.07)';
        x.beginPath();
        x.moveTo(0, n);
        a.forEach((v, i) => x.lineTo((i / 255) * n, n - Math.min(1, Math.sqrt(v / m)) * n * 0.9));
        x.lineTo(n, n);
        x.fill();
      }
      x.strokeStyle = 'rgba(255,255,255,.09)';
      x.lineWidth = 2;
      for (let i = 1; i < 4; i++) {
        x.beginPath();
        x.moveTo((i * n) / 4, 0);
        x.lineTo((i * n) / 4, n);
        x.moveTo(0, (i * n) / 4);
        x.lineTo(n, (i * n) / 4);
        x.stroke();
      }
      const p = host.get()[ch],
        l = curveLut(p);
      x.strokeStyle = col[ch];
      x.lineWidth = 4;
      x.beginPath();
      l.forEach((v, i) => x.lineTo((i / 255) * n, n - v * n));
      x.stroke();
      p.forEach((q, i) => {
        x.fillStyle = i === grab ? '#fff' : '#101214';
        x.strokeStyle = col[ch];
        x.beginPath();
        x.rect(q[0] * n - 9, n - q[1] * n - 9, 18, 18);
        x.fill();
        x.stroke();
      });
    };
    const at = (e: MouseEvent) => {
      const r = c.getBoundingClientRect();
      return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp(1 - (e.clientY - r.top) / r.height, 0, 1)] as [number, number];
    };
    c.onpointerdown = (e) => {
      c.setPointerCapture(e.pointerId);
      const [a, b] = at(e),
        p = clone(host.get()[ch]);
      grab = p.findIndex((q) => Math.hypot(q[0] - a, q[1] - b) < 0.06);
      if (grab < 0) {
        p.push([a, b]);
        p.sort((q, r) => q[0] - r[0]);
        grab = p.findIndex((q) => q[0] === a);
        up((d) => (d[ch] = p), false, 'Curve');
      }
      draw();
    };
    c.onpointermove = (e) => {
      if (grab < 0) return;
      const [a, b] = at(e),
        p = clone(host.get()[ch]);
      p[grab] = [clamp(a, grab ? p[grab - 1][0] + 0.01 : 0, grab < p.length - 1 ? p[grab + 1][0] - 0.01 : 1), b];
      up((d) => (d[ch] = p), false, 'Curve');
      draw();
    };
    c.onpointerup = () => {
      if (grab >= 0) {
        grab = -1;
        up(() => {}, true, 'Curve');
        draw();
      }
    };
    c.ondblclick = (e) => {
      const [a, b] = at(e),
        p = clone(host.get()[ch]),
        i = p.findIndex((q) => Math.hypot(q[0] - a, q[1] - b) < 0.06);
      if (i > 0 && i < p.length - 1) {
        p.splice(i, 1);
        up((d) => (d[ch] = p), true, 'Curve');
        draw();
      }
    };
    const upHist = () => {
      try {
        hist = host.engine().histogram(host.get());
      } catch {
        hist = null;
      }
      draw();
    };
    syncs.push(draw);
    setTimeout(upHist, 50);
    return h(
      'div',
      null,
      h(
        'div',
        { class: 'row' },
        segmented(
          [
            { id: 'curve', label: 'All' },
            { id: 'curveR', label: 'Red' },
            { id: 'curveG', label: 'Green' },
            { id: 'curveB', label: 'Blue' },
          ],
          () => ch,
          (v) => {
            ch = v as typeof ch;
            upHist();
          },
        ),
        btn(
          'Reset',
          () => {
            up(
              (d) =>
                (d[ch] = [
                  [0, 0],
                  [1, 1],
                ]),
              true,
              'Curve',
            );
            draw();
          },
          { icon: 'rotate-ccw', iconOnly: true },
        ),
      ),
      c,
    );
  }
  function mixer() {
    let i = 0;
    const box = h('div'),
      body = h('div');
    const chips = h('div', { class: 'chips' });
    const drawB = () => {
      [...chips.children].forEach((c, k) => c.setAttribute('aria-pressed', String(k === i)));
      const mk = (n: string, k: 0 | 1 | 2, track?: string) => {
        const s = slider(n, {
          min: -100,
          max: 100,
          value: host.get().hsl[i][k],
          track,
          onInput: (v) => up((d) => (d.hsl[i][k] = v), false, HNAME[i]),
          onCommit: (v) => up((d) => (d.hsl[i][k] = v), true, HNAME[i]),
        });
        return s;
      };
      fill(
        body,
        h('p', { class: 'dim' }, HNAME[i]),
        mk('Hue', 0, `linear-gradient(90deg,${HUES[(i + 7) % 8]},${HUES[i]},${HUES[(i + 1) % 8]})`),
        mk('Saturation', 1, `linear-gradient(90deg,#777,${HUES[i]})`),
        mk('Brightness', 2, `linear-gradient(90deg,#111,${HUES[i]},#eee)`),
      );
    };
    HUES.forEach((c, k) =>
      chips.append(
        h('button', {
          type: 'button',
          class: 'chip',
          style: { background: c },
          'aria-label': HNAME[k],
          'data-tip': HNAME[k],
          onclick: () => {
            i = k;
            drawB();
          },
        }),
      ),
    );
    drawB();
    syncs.push(drawB);
    box.append(chips, body);
    return box;
  }
  function grading() {
    const w = (n: string, k: 'gradeS' | 'gradeM' | 'gradeH') =>
      wheel(
        n,
        () => host.get()[k],
        (v, done) => up((d) => (d[k] = v), done, n),
        syncs,
      );
    return h('div', { class: 'wheels' }, w('Shadows', 'gradeS'), w('Midtones', 'gradeM'), w('Highlights', 'gradeH'));
  }
  function lut() {
    const box = h('div');
    const draw = () => {
      const names = lutNames(),
        cur = host.get().lut;
      fill(
        box,
        h(
          'div',
          { class: 'looks' },
          h(
            'button',
            {
              type: 'button',
              class: 'look',
              'aria-pressed': String(!cur),
              onclick: () => {
                up((d) => (d.lut = null), true, 'LUT');
                draw();
              },
            },
            'None',
          ),
          names.map((n) =>
            h(
              'button',
              {
                type: 'button',
                class: 'look',
                'aria-pressed': String(cur === n),
                onclick: () => {
                  up((d) => (d.lut = n), true, 'LUT');
                  draw();
                },
              },
              n,
            ),
          ),
        ),
        S1('LUT strength', 'lutAmount', { min: 0, def: 100 }),
        btn(
          'Add .cube files',
          async () => {
            for (const f of await pickFiles({ filters: [{ name: 'LUT', extensions: ['cube'] }] }))
              try {
                const n = f.name.replace(/\.cube$/i, ''),
                  l = parseCube(await textOf(f));
                registerLut(n, l);
                await kv.set('lut:' + n, l);
                up((d) => (d.lut = n), true, 'LUT');
              } catch (e) {
                fail(`Could not read ${f.name}.`)(e);
              }
            draw();
          },
          { icon: 'plus' },
        ),
      );
    };
    void lutsReady.then(draw);
    draw();
    return box;
  }
  function effects() {
    const box = h('div', { class: 'fx' });
    const draw = () =>
      fill(
        box,
        host.get().fx.map((f, i) => {
          const def = fxDef(f.id)!;
          const s = (label: string, k: 'amount' | 'size') =>
            slider(label, {
              min: 0,
              max: 100,
              value: f[k],
              def: def[k],
              onInput: (v) => up((d) => (d.fx[i][k] = v), false, def.name),
              onCommit: (v) => up((d) => (d.fx[i][k] = v), true, def.name),
            });
          return h(
            'div',
            { class: 'fx-i' + (f.on ? '' : ' off') },
            h(
              'div',
              { class: 'row' },
              btn(
                f.on ? 'Hide' : 'Show',
                () => {
                  up((d) => (d.fx[i].on = !d.fx[i].on), true, def.name);
                  draw();
                },
                { icon: f.on ? 'eye' : 'eye-off', iconOnly: true },
              ),
              h('b', null, def.name),
              h('span', { class: 'grow' }),
              i > 0 &&
                btn(
                  'Move up',
                  () => {
                    up(
                      (d) => {
                        [d.fx[i - 1], d.fx[i]] = [d.fx[i], d.fx[i - 1]];
                      },
                      true,
                      'Effect order',
                    );
                    draw();
                  },
                  { icon: 'arrow-up', iconOnly: true },
                ),
              btn(
                'Remove',
                () => {
                  up((d) => d.fx.splice(i, 1), true, 'Remove ' + def.name);
                  draw();
                },
                { icon: 'x', iconOnly: true },
              ),
            ),
            s('Amount', 'amount'),
            /\bS\b/.test(def.body) && s(def.sizeLabel ?? 'Size', 'size'),
            def.colors &&
              h(
                'div',
                { class: 'row' },
                [
                  ['color', 0],
                  ['color2', 1],
                ]
                  .filter(([, n]) => f.id !== 'key' || n === 0)
                  .map(([k]) =>
                    h('input', {
                      type: 'color',
                      value: (f as any)[k as string],
                      'aria-label': 'Colour',
                      oninput: (e: Event) => up((d) => ((d.fx[i] as any)[k as string] = (e.target as HTMLInputElement).value), true, def.name),
                    }),
                  ),
              ),
          );
        }),
        btn(
          'Add effect',
          (e) => {
            const g = new Map<string, typeof FX>();
            FX.forEach((f) => g.set(f.group, [...(g.get(f.group) ?? []), f]));
            menu(
              e.currentTarget as HTMLElement,
              [...g].map(([n, l]) => ({
                label: n,
                sub: l.map((f) => ({
                  label: f.name,
                  run: () => {
                    up((d) => d.fx.push(newFx(f.id)), true, f.name);
                    draw();
                  },
                })),
              })),
            );
          },
          { icon: 'plus' },
        ),
      );
    let key = '';
    syncs.push(() => {
      const k = JSON.stringify(host.get().fx.map((f) => [f.id, f.on]));
      if (k !== key) {
        key = k;
        draw();
      }
    });
    key = JSON.stringify(host.get().fx.map((f) => [f.id, f.on]));
    draw();
    return box;
  }
  build();
  return {
    el,
    sync: () => {
      sl.forEach(([s, g]) => {
        const v = g();
        if (s.value !== v) s.set(v);
      });
      syncs.forEach((f) => f());
    },
    setPro: (p) => {
      if (p !== pro) {
        pro = p;
        build();
      }
    },
  };
}
/** Colour wheel. Angle is the hue in the OKLab plane, distance is the strength. */
export function wheel(name: string, get: () => Wheel, set: (w: Wheel, done: boolean) => void, syncs?: (() => void)[]): HTMLElement {
  const dot = h('i'),
    disc = h('div', { class: 'wheel', tabindex: '0', role: 'slider', 'aria-label': name + ' colour', 'aria-valuetext': '' }, dot);
  const paint = () => {
    const w = get(),
      a = (w.h * Math.PI) / 180;
    dot.style.left = 50 + Math.cos(a) * w.s * 0.5 + '%';
    dot.style.top = 50 - Math.sin(a) * w.s * 0.5 + '%';
    lum.set(w.l);
    disc.setAttribute('aria-valuetext', `${Math.round(w.h)} degrees, strength ${Math.round(w.s)}`);
  };
  const lum = slider('Brightness', {
    min: -100,
    max: 100,
    value: get().l,
    onInput: (l) => set({ ...get(), l }, false),
    onCommit: (l) => set({ ...get(), l }, true),
  });
  const at = (e: PointerEvent, done: boolean) => {
    const r = disc.getBoundingClientRect(),
      x = (e.clientX - r.left) / r.width - 0.5,
      y = 0.5 - (e.clientY - r.top) / r.height;
    set({ ...get(), h: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, s: Math.min(100, Math.hypot(x, y) * 200) }, done);
    paint();
  };
  disc.onpointerdown = (e) => {
    disc.setPointerCapture(e.pointerId);
    at(e, false);
  };
  disc.onpointermove = (e) => {
    if (disc.hasPointerCapture(e.pointerId)) at(e, false);
  };
  disc.onpointerup = (e) => at(e, true);
  disc.ondblclick = () => {
    set({ h: 0, s: 0, l: 0 }, true);
    paint();
  };
  disc.onkeydown = (e) => {
    const w = get(),
      k = e.key;
    if (!k.startsWith('Arrow')) return;
    e.preventDefault();
    e.stopPropagation();
    set(
      {
        ...w,
        h: (w.h + (k === 'ArrowLeft' ? 5 : k === 'ArrowRight' ? -5 : 0) + 360) % 360,
        s: clamp(w.s + (k === 'ArrowUp' ? 5 : k === 'ArrowDown' ? -5 : 0), 0, 100),
      },
      true,
    );
    paint();
  };
  paint();
  syncs?.push(paint);
  return h('div', { class: 'wheel-w' }, h('span', null, name), disc, lum);
}
export function histogramView(): { el: HTMLElement; draw(e: Engine, d: Develop): void } {
  const c = h('canvas', { width: 512, height: 180, 'aria-label': 'Histogram' }),
    x = c.getContext('2d')!,
    lo = h('i', { class: 'clip lo', 'data-tip': 'Shadows losing detail' }),
    hi = h('i', { class: 'clip hi', 'data-tip': 'Highlights losing detail' });
  let last = { e: null as Engine | null, d: null as Develop | null };
  const paint = frame(() => {
    if (!last.e || last.e.lost) return;
    const q = last.e.histogram(last.d!);
    const m = Math.max(1, ...[q.r, q.g, q.b].flatMap((a) => [...a].slice(3, 252)));
    x.clearRect(0, 0, 512, 180);
    x.globalCompositeOperation = 'lighter';
    for (const [a, col] of [
      [q.r, 'rgba(190,62,54,.85)'],
      [q.g, 'rgba(58,150,76,.85)'],
      [q.b, 'rgba(66,104,205,.85)'],
    ] as const) {
      x.fillStyle = col;
      x.beginPath();
      x.moveTo(0, 180);
      a.forEach((v, i) => x.lineTo((i / 255) * 512, 180 - Math.min(1, Math.sqrt(v / m)) * 172));
      x.lineTo(512, 180);
      x.fill();
    }
    x.globalCompositeOperation = 'source-over';
    lo.classList.toggle('on', q.clipLow > 0.002);
    hi.classList.toggle('on', q.clipHigh > 0.002);
  });
  return {
    el: h('div', { class: 'histo' }, c, lo, hi),
    draw: (e, d) => {
      last = { e, d };
      paint();
    },
  };
}
export { icon, saveAs, store, toast };
