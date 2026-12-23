import type { AppCtx, AppInstance, Command } from '../core/apps';
import { adjustPanel, histogramView } from '../core/adjust';
import { defaults, Develop, Engine, isNeutral, merge, outputSize, solveWb } from '../core/engine';
import { AUDIO_PRESETS, FILTERS, VIDEO_PRESETS } from '../core/formats';
import { devOf, libraryReady, setDev } from '../core/library';
import { Cue, Deck, parseSubs } from '../core/media';
import {
  codecList,
  desktop,
  ffmpeg,
  ffmpegBytes,
  FileRef,
  load,
  modKey,
  pickFiles,
  pickSavePath,
  refFromPath,
  saveAs,
  siblings,
  store,
  textOf,
  urlOf,
} from '../core/platform';
import { sendMenu, sendTo, shelf } from '../core/shelf';
import { startShow, showDefaults } from '../core/slideshow';
import { displays } from '../shell/layout';
import {
  btn,
  bytes,
  clamp,
  dialog,
  fail,
  fill,
  h,
  icon,
  menu,
  progress,
  resizer,
  section,
  segmented,
  select,
  slider,
  time,
  toast,
  toggle,
} from '../core/ui';

const EQ = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const EQ_SETS: Record<string, number[]> = {
  Flat: EQ.map(() => 0),
  'Clear speech': [-6, -5, -3, 0, 2, 4, 5, 4, 1, -1],
  'More bass': [7, 6, 4, 2, 0, 0, 0, 0, 1, 1],
  Cinema: [5, 4, 2, 0, -1, 0, 1, 2, 3, 3],
  'Small speakers': [-8, -4, 3, 4, 2, 0, 1, 2, 3, 2],
};
export default function mount(ctx: AppCtx): AppInstance {
  const deck = new Deck(),
    v = deck.v;
  let list: FileRef[] = [],
    i = -1,
    dev: Develop = defaults(),
    side: 'adjust' | 'sound' | 'list' | null = null,
    cues: Cue[] = [],
    subDelay = 0,
    subSize = load('vv.sub', 100),
    A = -1,
    B = -1,
    zoom = 1,
    px = 0,
    py = 0,
    rot = 0,
    engine: Engine | null = null,
    repeat = load<'off' | 'one' | 'all'>('vv.repeat', 'off'),
    seq = 0,
    picking = false,
    aspect = 0,
    boost = load('vv.vol', 100),
    muted = false,
    eq = load(
      'vv.eq',
      EQ.map(() => 0),
    ),
    night = load('vv.night', false),
    hist = histogramView(),
    split = false;
  v.className = 'vv-video';
  const screen = h('div', { class: 'vv-screen' }, h('div', { class: 'vv-move' }, v)),
    move = screen.firstElementChild as HTMLElement,
    gl = h('canvas', { class: 'vv-gl', hidden: true }),
    viz = h('canvas', { class: 'vv-viz', hidden: true }),
    subEl = h('div', { class: 'vv-sub' }),
    osd = h('div', { class: 'vv-osd num', hidden: true }),
    msg = h('div', { class: 'stage-note', hidden: true });
  move.append(gl);
  screen.append(viz, subEl, osd, msg);
  const empty = h(
    'div',
    { class: 'empty' },
    icon('monitor-play'),
    h('h2', null, 'Open a video or song'),
    h(
      'p',
      null,
      desktop
        ? 'Drop files here. MP4, MKV, MOV, ProRes, AVI, FLAC and many more play without extra codecs.'
        : 'Choose a video or song from this device.',
    ),
    h(
      'div',
      { class: 'row' },
      btn('Open files', () => pick(), { kind: 'solid' }),
    ),
  );
  // Timeline
  const track = h('div', { class: 'tl', role: 'slider', tabindex: '0', 'aria-label': 'Position' }),
    buf = h('i', { class: 'tl-buf' }),
    play = h('i', { class: 'tl-play' }),
    ab = h('i', { class: 'tl-ab', hidden: true }),
    head = h('i', { class: 'tl-head' }),
    marks = h('div', { class: 'tl-marks' }),
    pop = h('div', { class: 'tl-pop', hidden: true }, h('canvas', { width: 240, height: 135 }), h('span', { class: 'num' }));
  track.append(buf, ab, play, marks, head, pop);
  const cur = h('span', { class: 'num t' }, '0:00'),
    dur = h(
      'button',
      {
        type: 'button',
        class: 'num t plain',
        'data-tip': 'Total or time left',
        onclick: () => {
          store('vv.left', !load('vv.left', false));
          tick();
        },
      },
      '0:00',
    ),
    playB = btn('Play', () => deck.toggle(), { icon: 'play', iconOnly: true, cls: 'play', key: 'Space' });
  const vol = h('input', {
      type: 'range',
      min: '0',
      max: '300',
      step: '1',
      value: String(boost),
      'aria-label': 'Volume',
      class: 'vol',
      oninput: () => setVol(Number(vol.value)),
    }),
    volB = btn(
      'Mute',
      () => {
        muted = !muted;
        audio();
        drawVol();
      },
      { icon: 'volume-2', iconOnly: true, key: 'M' },
    ),
    speedB = h(
      'button',
      {
        type: 'button',
        class: 'btn num zoom',
        'data-tip': 'Speed',
        onclick: () =>
          menu(
            speedB,
            [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 8].map((s) => ({ label: s + '×', checked: deck.rate === s, run: () => speed(s) })),
          ),
      },
      '1×',
    );
  const subB = btn('Subtitles', () => subMenu(), { icon: 'captions', iconOnly: true, key: 'C' }),
    abB = btn('Loop part of the video', () => setAB(), { icon: 'repeat-2', iconOnly: true, key: 'L' });
  const pro = h(
    'div',
    { class: 'row vv-pro' },
    btn('Back one frame', () => frameStep(-1), { icon: 'step-back', iconOnly: true, key: ',' }),
    btn('Forward one frame', () => frameStep(1), { icon: 'step-forward', iconOnly: true, key: '.' }),
    abB,
  );
  const ctl = h(
    'div',
    { class: 'vv-ctl' },
    track,
    h(
      'div',
      { class: 'vv-row' },
      btn('Previous', () => step(-1), { icon: 'skip-back', iconOnly: true }),
      playB,
      btn('Next', () => step(1), { icon: 'skip-forward', iconOnly: true }),
      cur,
      h('span', { class: 'dim' }, '/'),
      dur,
      h('span', { class: 'grow' }),
      pro,
      speedB,
      subB,
      volB,
      vol,
      btn('Full screen', () => full(), { icon: 'maximize', iconOnly: true, key: 'F' }),
    ),
  );
  const panel = h('aside', { class: 'side', hidden: true }),
    wrap = h('div', { class: 'vv' }, h('div', { class: 'vv-col' }, screen, ctl), panel);
  ctx.root.append(wrap, empty);
  wrap.hidden = true;
  const adjB = btn('Adjust picture', () => open('adjust'), { icon: 'sliders-horizontal', iconOnly: true, key: 'E' }),
    sndB = btn('Sound', () => open('sound'), { icon: 'sliders-vertical', iconOnly: true }),
    listB = btn('Playlist', () => open('list'), { icon: 'list-video', iconOnly: true, key: 'P' });
  ctx.bar.append(
    h('span', { class: 'grow' }),
    btn('Save this frame', () => snap(), { icon: 'camera', iconOnly: true, key: 'S' }),
    btn('Convert or cut', () => convert(), { icon: 'file-output', iconOnly: true, key: `${modKey}+E` }),
    btn('Show on all monitors', () => wall(), { icon: 'monitor-up', iconOnly: true }),
    btn('Send to another app', (e) => list[i] && sendMenu(e.currentTarget as HTMLElement, [list[i]], 'video-viewer'), {
      icon: 'share-2',
      iconOnly: true,
    }),
    h('i', { class: 'sep' }),
    adjB,
    sndB,
    listB,
  );
  // Sound path: element, equaliser, night mode, volume up to 300%.
  let ac: AudioContext | null = null,
    gain: GainNode,
    comp: DynamicsCompressorNode,
    limit: DynamicsCompressorNode,
    an: AnalyserNode,
    bands: BiquadFilterNode[] = [];
  function audio() {
    if (!ac) {
      ac = new AudioContext();
      const s = ac.createMediaElementSource(v);
      gain = ac.createGain();
      comp = ac.createDynamicsCompressor();
      limit = ac.createDynamicsCompressor();
      limit.threshold.value = -1;
      limit.ratio.value = 20;
      limit.attack.value = 0.002;
      limit.knee.value = 0;
      an = ac.createAnalyser();
      an.fftSize = 4096;
      an.smoothingTimeConstant = 0.82;
      bands = EQ.map((f, k) => {
        const b = ac!.createBiquadFilter();
        b.type = k === 0 ? 'lowshelf' : k === EQ.length - 1 ? 'highshelf' : 'peaking';
        b.frequency.value = f;
        b.Q.value = 1.1;
        return b;
      });
      ([s, ...bands, comp, gain, limit, an, ac.destination] as AudioNode[]).reduce((a, b) => {
        a.connect(b);
        return b;
      });
    }
    if (ac.state === 'suspended') void ac.resume();
    const t = ac.currentTime;
    gain.gain.setTargetAtTime(muted ? 0 : (boost / 100) ** (boost > 100 ? 1 : 1.6) * (night ? 1.5 : 1), t, 0.015);
    bands.forEach((b, k) => b.gain.setTargetAtTime(eq[k], t, 0.02));
    comp.threshold.value = night ? -42 : 0;
    comp.ratio.value = night ? 7 : 1;
    comp.knee.value = night ? 20 : 0;
  }
  const drawVol = () => {
    volB.replaceChildren(icon(muted || !boost ? 'volume-x' : boost < 50 ? 'volume-1' : 'volume-2'));
    vol.value = String(boost);
    vol.style.setProperty('--v', boost / 3 + '%');
  };
  const setVol = (n: number) => {
    boost = clamp(Math.round(n), 0, 300);
    muted = false;
    store('vv.vol', boost);
    audio();
    drawVol();
    say(`Volume ${boost}%`);
  };
  drawVol();
  let osdT = 0;
  const say = (s: string) => {
    osd.textContent = s;
    osd.hidden = false;
    clearTimeout(osdT);
    osdT = window.setTimeout(() => (osd.hidden = true), 900);
  };
  const speed = (s: number) => {
    deck.setRate(clamp(s, 0.1, 16));
    speedB.textContent = deck.rate + '×';
    say(deck.rate + '×');
  };
  const fps = () => deck.info?.fps || 30;
  const frameStep = (d: number) => {
    deck.pause();
    deck.seek((Math.floor(deck.time * fps() + 0.5) + d) / fps() + 0.0005);
  };
  function setAB(a?: number, b?: number) {
    if (a !== undefined) {
      A = a;
      B = b ?? -1;
    } else if (A < 0) {
      A = deck.time;
      say('Loop start ' + time(A));
    } else if (B < 0) {
      if (deck.time > A + 0.05) {
        B = deck.time;
        say('Loop end ' + time(B));
      } else A = -1;
    } else {
      A = B = -1;
      say('Loop off');
    }
    abB.setAttribute('aria-pressed', String(A >= 0));
    ab.hidden = A < 0;
    if (A >= 0) {
      ab.style.left = (A / deck.duration) * 100 + '%';
      ab.style.width = B < 0 ? '2px' : ((B - A) / deck.duration) * 100 + '%';
    }
  }
  // Frame loop
  let raf = 0;
  const loop = () => {
    raf = requestAnimationFrame(loop);
    if (wrap.hidden || !ctx.root.offsetParent) return;
    if (B > 0 && deck.time >= B && !v.paused) deck.seek(A);
    tick();
    if (engine && !gl.hidden && !('requestVideoFrameCallback' in v)) draw();
    if (!viz.hidden) visual();
  };
  loop();
  function tick() {
    const d = deck.duration,
      t = Math.min(deck.time, d || 1e9),
      p = d ? (t / d) * 100 : 0;
    play.style.width = p + '%';
    head.style.left = p + '%';
    const s = ctx.pro ? time(t, fps()) : time(t);
    if (cur.textContent !== s) cur.textContent = s;
    const e = load('vv.left', false) ? '-' + time(d - t) : ctx.pro ? time(d, fps()) : time(d);
    if (dur.textContent !== e) dur.textContent = e;
    track.setAttribute('aria-valuenow', String(Math.round(p)));
    if (v.buffered.length && d) buf.style.width = clamp(((deck.offset + v.buffered.end(v.buffered.length - 1)) / d) * 100, 0, 100) + '%';
    const x = t - subDelay;
    const on = cues
      .filter((c) => x >= c.a && x < c.b)
      .map((c) => c.html)
      .join('<br>');
    if (subEl.dataset.h !== on) {
      subEl.dataset.h = on;
      subEl.innerHTML = on ? `<span>${on}</span>` : '';
    }
  }
  const onFrame = () => {
    if (engine && !gl.hidden) draw();
    if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(onFrame);
  };
  if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(onFrame);
  function draw() {
    if (!engine || v.readyState < 2 || !v.videoWidth) return;
    engine.setSource(v, v.videoWidth, v.videoHeight, { video: true });
    const o = outputSize(v.videoWidth, v.videoHeight, dev),
      r = move.getBoundingClientRect(),
      s = Math.min(1, Math.max((r.width * devicePixelRatio) / o.w, (r.height * devicePixelRatio) / o.h));
    engine.render(
      split ? { ...dev } : dev,
      { w: Math.max(2, Math.round(o.w * s)), h: Math.max(2, Math.round(o.h * s)), scale: s, x: 0, y: 0 },
      { time: deck.time },
    );
    if (side === 'adjust' && v.paused) hist.draw(engine, dev);
  }
  function look() {
    const need = !isNeutral(dev) || side === 'adjust';
    if (need && !engine) {
      try {
        engine = new Engine(gl);
      } catch (e) {
        fail('Picture adjustments are not available.')(e);
        return;
      }
    }
    gl.hidden = !need || !deck.info?.hasVideo;
    v.style.visibility = gl.hidden || split ? '' : 'hidden';
    gl.style.clipPath = split ? 'inset(0 0 0 50%)' : '';
    if (need) draw();
  }
  const place = () => {
    move.style.transform =
      `translate(${px}px,${py}px) scale(${zoom}) rotate(${rot}deg)` +
      (rot % 180 ? ` scale(${Math.min(screen.clientHeight / Math.max(1, screen.clientWidth), 1)})` : '');
    for (const e of [v, gl]) {
      e.style.objectFit = aspect ? 'fill' : 'contain';
      if (aspect) {
        const w = Math.min(screen.clientWidth, screen.clientHeight * aspect);
        Object.assign(e.style, {
          width: w + 'px',
          height: w / aspect + 'px',
          left: (screen.clientWidth - w) / 2 + 'px',
          top: (screen.clientHeight - w / aspect) / 2 + 'px',
        });
      } else Object.assign(e.style, { width: '100%', height: '100%', left: 0, top: 0 });
    }
  };
  function visual() {
    const w = (viz.width = viz.clientWidth * devicePixelRatio),
      H = (viz.height = viz.clientHeight * devicePixelRatio),
      x = viz.getContext('2d')!;
    if (!ac) return;
    const f = new Uint8Array(an.frequencyBinCount);
    an.getByteFrequencyData(f);
    const n = Math.min(120, Math.floor(w / (9 * devicePixelRatio))),
      bw = w / n,
      hz = ac.sampleRate / an.fftSize;
    x.fillStyle = '#cfd5d8';
    for (let k = 0; k < n; k++) {
      const a = (30 * (18000 / 30) ** (k / n)) / hz,
        b = Math.max(a + 1, (30 * (18000 / 30) ** ((k + 1) / n)) / hz);
      let m = 0;
      for (let q = Math.floor(a); q < b; q++) m = Math.max(m, f[q] ?? 0);
      const y = (m / 255) ** 1.6 * H * 0.62;
      x.globalAlpha = 0.25 + (m / 255) * 0.75;
      x.fillRect(k * bw + 1, H * 0.8 - y, bw - 2 * devicePixelRatio, Math.max(devicePixelRatio, y));
    }
  }

  async function go(k: number, playNow = true) {
    if (!list[k]) return;
    if (list[i]) remember();
    i = k;
    const r = list[i],
      me = ++seq;
    wrap.hidden = false;
    empty.hidden = true;
    msg.hidden = true;
    ctx.setTitle(r.name);
    setAB(-1);
    cues = [];
    subDelay = 0;
    zoom = 1;
    px = py = rot = 0;
    screen.classList.add('busy');
    try {
      audio();
      const at = load<Record<string, number>>('vv.pos', {})[r.id] ?? 0,
        info = await deck.load(r, at);
      if (me !== seq) return;
      await libraryReady;
      dev = merge(devOf(r));
      adj.sync();
      viz.hidden = info.hasVideo;
      place();
      look();
      fill(marks, info.chapters.length > 1 ? info.chapters.map((c) => h('i', { style: { left: (c.t / info.duration) * 100 + '%' } })) : []);
      if (at) say('Resumed at ' + time(at));
      if (playNow) await deck.play();
      if (desktop && r.path) void autoSubs(r, me);
      if (info.way !== 'native') {
        msg.textContent = 'Converting while it plays, because this format has no built-in decoder.';
        msg.hidden = false;
        setTimeout(() => (msg.hidden = true), 3500);
      }
      if (side === 'list') drawList();
    } catch (e) {
      if (me === seq) {
        msg.textContent = `${r.name}: ${(e as Error).message}`;
        msg.hidden = false;
      }
    } finally {
      if (me === seq) screen.classList.remove('busy');
    }
  }
  const remember = () => {
    const r = list[i];
    if (!r || !deck.duration) return;
    const p = load<Record<string, number>>('vv.pos', {});
    delete p[r.id];
    if (deck.duration > 120 && deck.time > 20 && deck.time < deck.duration * 0.96) p[r.id] = Math.floor(deck.time);
    const k = Object.keys(p);
    if (k.length > 200) delete p[k[0]];
    store('vv.pos', p);
  };
  const memo = setInterval(() => !v.paused && remember(), 5000);
  const step = (d: number) => {
    if (d < 0 && deck.time > 4) {
      deck.seek(0);
      return;
    }
    const n = list.length;
    if (n < 2) {
      deck.seek(0);
      return;
    }
    void go((i + d + n) % n);
  };
  v.addEventListener('ended', () => {
    if (repeat === 'one') {
      deck.seek(0);
      void deck.play();
    } else if (i < list.length - 1) void go(i + 1);
    else if (repeat === 'all') void go(0);
  });
  const st = () => {
    playB.replaceChildren(icon(v.paused ? 'play' : 'pause'));
    playB.setAttribute('aria-label', v.paused ? 'Play' : 'Pause');
    idle();
  };
  v.addEventListener('play', st);
  v.addEventListener('pause', st);
  v.addEventListener('waiting', () => screen.classList.add('busy'));
  for (const e of ['playing', 'seeked', 'canplay'])
    v.addEventListener(e, () => {
      screen.classList.remove('busy');
      if (v.paused) draw();
    });
  deck.onError = (m) => {
    msg.textContent = m;
    msg.hidden = false;
    screen.classList.remove('busy');
  };
  let idleT = 0;
  const idle = () => {
    wrap.classList.remove('idle');
    clearTimeout(idleT);
    idleT = window.setTimeout(() => {
      if (!v.paused && deck.info?.hasVideo && wrap.classList.contains('fs')) wrap.classList.add('idle');
    }, 2200);
  };
  wrap.addEventListener('pointermove', idle);
  const full = async (on?: boolean) => {
    if (desktop) {
      const r = await desktop.call('window', 'fullscreen', on);
      setFs(!!r);
    } else if (document.fullscreenElement) {
      await document.exitFullscreen();
      setFs(false);
    } else {
      await wrap.requestFullscreen?.();
      setFs(true);
    }
  };
  const setFs = (on: boolean) => {
    wrap.classList.toggle('fs', on);
    document.documentElement.classList.toggle('cinema', on);
    idle();
  };
  const offW = desktop?.on('window-state', (s) => {
    if (!s.fullscreen && wrap.classList.contains('fs')) setFs(false);
  });
  document.addEventListener('fullscreenchange', () => {
    if (!desktop && !document.fullscreenElement) setFs(false);
  });

  // Hover preview, drag to scrub
  const pv = document.createElement('video');
  pv.muted = true;
  pv.preload = 'auto';
  pv.crossOrigin = 'anonymous';
  let pvBusy = false,
    pvNext = -1;
  const pvDraw = async (t: number) => {
    if (deck.way !== 'native' || !deck.info?.hasVideo) return;
    const u = urlOf(deck.ref!);
    if (pv.dataset.u !== u) {
      pv.dataset.u = u;
      pv.src = u;
    }
    if (pvBusy) {
      pvNext = t;
      return;
    }
    pvBusy = true;
    pv.currentTime = t;
    await new Promise((r) => {
      pv.onseeked = r;
      setTimeout(r, 900);
    });
    const c = pop.querySelector('canvas')!;
    c.height = Math.round((c.width * (pv.videoHeight || 9)) / (pv.videoWidth || 16));
    c.getContext('2d')!.drawImage(pv, 0, 0, c.width, c.height);
    pvBusy = false;
    if (pvNext >= 0) {
      const n = pvNext;
      pvNext = -1;
      void pvDraw(n);
    }
  };
  const at = (e: PointerEvent) => {
    const r = track.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1) * deck.duration;
  };
  track.onpointermove = (e) => {
    const t = at(e),
      r = track.getBoundingClientRect();
    pop.hidden = false;
    pop.style.left = clamp(e.clientX - r.left, 124, r.width - 124) + 'px';
    const ch = deck.info?.chapters.filter((c) => c.t <= t).pop();
    pop.querySelector('span')!.textContent = time(t, ctx.pro ? fps() : undefined) + (ch && deck.info!.chapters.length > 1 ? '  ' + ch.title : '');
    pop.querySelector('canvas')!.hidden = deck.way !== 'native' || !deck.info?.hasVideo;
    void pvDraw(t);
    if (track.hasPointerCapture(e.pointerId)) deck.seek(t);
  };
  track.onpointerleave = () => (pop.hidden = true);
  track.onpointerdown = (e) => {
    track.setPointerCapture(e.pointerId);
    deck.seek(at(e));
  };
  // Pan, zoom, click to play
  let down: { x: number; y: number; px: number; py: number; m: boolean } | null = null,
    clickT = 0;
  screen.onpointerdown = (e) => {
    if (e.button) return;
    screen.setPointerCapture(e.pointerId);
    down = { x: e.clientX, y: e.clientY, px, py, m: false };
  };
  screen.onpointermove = (e) => {
    if (!down) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.m = true;
    if (zoom > 1 && down.m) {
      px = down.px + e.clientX - down.x;
      py = down.py + e.clientY - down.y;
      place();
    }
  };
  screen.onpointerup = (e) => {
    const d = down;
    down = null;
    if (!d || d.m) return;
    if (picking) {
      pickAt(e);
      return;
    }
    if (clickT) {
      clearTimeout(clickT);
      clickT = 0;
      void full();
    } else
      clickT = window.setTimeout(() => {
        clickT = 0;
        deck.toggle();
      }, 210);
  };
  screen.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (e.ctrlKey || (ctx.pro === false && e.shiftKey)) {
        const r = screen.getBoundingClientRect(),
          k = Math.exp(-e.deltaY * 0.002),
          z = clamp(zoom * k, 1, 12),
          cx = e.clientX - r.left - r.width / 2,
          cy = e.clientY - r.top - r.height / 2;
        px = z === 1 ? 0 : cx - ((cx - px) * z) / zoom;
        py = z === 1 ? 0 : cy - ((cy - py) * z) / zoom;
        zoom = z;
        place();
        say(Math.round(zoom * 100) + '%');
      } else setVol(boost - Math.sign(e.deltaY) * 5);
    },
    { passive: false },
  );
  const pickAt = (e: PointerEvent) => {
    picking = false;
    screen.classList.remove('picking');
    if (!engine) return;
    const r = (gl.hidden ? v : gl).getBoundingClientRect(),
      a = v.videoWidth / v.videoHeight,
      w = Math.min(r.width, r.height * a),
      H = w / a,
      u = (e.clientX - r.left - (r.width - w) / 2) / w,
      q = (e.clientY - r.top - (r.height - H) / 2) / H;
    if (u < 0 || q < 0 || u > 1 || q > 1) return;
    apply({ ...dev, ...solveWb(...engine.sample(u, q)) }, true);
  };

  const apply = (d: Develop, done: boolean) => {
    dev = d;
    look();
    if (done && list[i]) {
      setDev(list[i], isNeutral(d) ? null : d);
      adj.sync();
    }
  };
  const adj = adjustPanel({
    get: () => dev,
    set: apply,
    engine: () => {
      look();
      return engine!;
    },
    pickWb: () => {
      picking = true;
      screen.classList.add('picking');
      toast('Click something that should be white or grey.');
    },
    parts: ['looks', 'light', 'color', 'detail', 'curve', 'mix', 'grade', 'lut', 'effects'],
  });
  adj.setPro(ctx.pro);
  function open(s: 'adjust' | 'sound' | 'list') {
    side = side === s ? null : s;
    panel.hidden = !side;
    (
      [
        [adjB, 'adjust'],
        [sndB, 'sound'],
        [listB, 'list'],
      ] as const
    ).forEach(([b, k]) => b.setAttribute('aria-pressed', String(side === k)));
    if (side === 'adjust') {
      look();
      fill(
        panel,
        resizer(panel, 'right', 240, 460),
        h(
          'div',
          { class: 'side-in' },
          hist.el,
          h(
            'div',
            { class: 'row pad' },
            btn('Reset', () => apply(defaults(), true), { icon: 'rotate-ccw', cls: 'small' }),
            btn(
              'Before and after',
              () => {
                split = !split;
                look();
              },
              { icon: 'square-split-horizontal', cls: 'small' },
            ),
          ),
          adj.el,
        ),
      );
    } else look();
    if (side === 'sound') drawSound();
    if (side === 'list') drawList();
    requestAnimationFrame(place);
  }
  function drawSound() {
    const sl = EQ.map((f, k) =>
      h(
        'label',
        { class: 'eq-b' },
        h('input', {
          type: 'range',
          min: '-12',
          max: '12',
          step: '0.5',
          value: String(eq[k]),
          'aria-label': f + ' hertz',
          oninput: (e: Event) => {
            eq[k] = Number((e.target as HTMLInputElement).value);
            store('vv.eq', eq);
            audio();
          },
        }),
        h('span', { class: 'num' }, f >= 1000 ? f / 1000 + 'k' : f),
      ),
    );
    fill(
      panel,
      resizer(panel, 'right', 240, 460),
      h(
        'div',
        { class: 'side-in' },
        section('Sound', [
          slider('Volume', { min: 0, max: 300, def: 100, value: boost, unit: '%', onInput: setVol }),
          toggle(
            'Night mode, quieter peaks and louder speech',
            () => night,
            (x) => {
              night = x;
              store('vv.night', x);
              audio();
            },
          ),
        ]),
        section('Equaliser', [
          h(
            'div',
            { class: 'looks' },
            Object.entries(EQ_SETS).map(([n, g]) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'look',
                  onclick: () => {
                    eq = [...g];
                    store('vv.eq', eq);
                    audio();
                    drawSound();
                  },
                },
                n,
              ),
            ),
          ),
          h('div', { class: 'eq' }, sl),
        ]),
        (deck.info?.audio.length ?? 0) > 1
          ? section('Sound track', [
              h(
                'div',
                { class: 'list' },
                deck.info!.audio.map((t) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'pk-row',
                      'aria-current': deck.track === t.index ? 'true' : undefined,
                      onclick: () => {
                        deck.setTrack(t.index);
                        drawSound();
                      },
                    },
                    t.label,
                  ),
                ),
              ),
            ])
          : null,
        section(
          'Take the sound out',
          [
            btn('Open the sound in Sound Studio', () => list[i] && sendTo('sound', [list[i]]), { icon: 'audio-lines' }),
            desktop && btn('Save the sound as a file', () => extract(), { icon: 'download' }),
          ],
          { cls: 'stack' },
        ),
      ),
    );
  }
  function drawList() {
    const info = deck.info;
    fill(
      panel,
      resizer(panel, 'right', 240, 460),
      h(
        'div',
        { class: 'side-in' },
        h(
          'div',
          { class: 'row pad' },
          segmented(
            [
              { id: 'off', label: 'Play once' },
              { id: 'one', label: 'Repeat one' },
              { id: 'all', label: 'Repeat all' },
            ],
            () => repeat,
            (x) => {
              repeat = x;
              store('vv.repeat', x);
            },
          ),
        ),
        h(
          'div',
          { class: 'list pad' },
          list.map((r, k) =>
            h(
              'button',
              {
                type: 'button',
                class: 'pk-row',
                'aria-current': k === i ? 'true' : undefined,
                title: r.name,
                onclick: () => go(k),
                oncontextmenu: (e: MouseEvent) => {
                  e.preventDefault();
                  sendMenu({ x: e.clientX, y: e.clientY }, [r], 'video-viewer');
                },
              },
              icon(r.kind === 'audio' ? 'audio-lines' : 'film'),
              h('span', { class: 'clip-t' }, r.name),
            ),
          ),
        ),
        info &&
          section('This file', [
            h(
              'dl',
              { class: 'info' },
              (
                [
                  ['Picture', info.hasVideo ? `${info.width} × ${info.height}, ${Math.round(info.fps * 100) / 100} fps` : ''],
                  ['Video', info.vcodec.toUpperCase() + (info.hdr ? ', HDR' : '')],
                  ['Sound', info.audio[deck.track]?.label],
                  ['Data rate', info.bitrate ? (info.bitrate / 1e6).toFixed(1) + ' Mbit/s' : ''],
                  ['Size', bytes(list[i]?.size ?? 0)],
                  ['Playback', { native: 'Direct', remux: 'Direct picture, converted sound', convert: 'Converted while playing' }[deck.way]],
                ] as [string, string][]
              )
                .filter((x) => x[1])
                .map(([a, b]) => [h('dt', null, a), h('dd', null, b)]),
            ),
          ]),
        info && info.chapters.length > 1
          ? section('Chapters', [
              h(
                'div',
                { class: 'list' },
                info.chapters.map((c) =>
                  h(
                    'button',
                    { type: 'button', class: 'pk-row', onclick: () => deck.seek(c.t) },
                    h('span', { class: 'num dim' }, time(c.t)),
                    c.title,
                  ),
                ),
              ),
            ])
          : null,
      ),
    );
  }
  // Subtitles
  async function autoSubs(r: FileRef, me: number) {
    try {
      const base = r.name.replace(/\.[^.]+$/, '').toLowerCase();
      const dir = r.path!.replace(/[\\/][^\\/]*$/, '');
      const l: { path: string; name: string }[] = await desktop!.call('list-dir', dir);
      const s = l.find((x) => /\.(srt|vtt|ass|ssa)$/i.test(x.name) && x.name.toLowerCase().startsWith(base));
      if (s && me === seq) await addSub(await refFromPath(s.path));
    } catch {
      /* no subtitle beside the file */
    }
  }
  const addSub = async (r: FileRef) => {
    cues = parseSubs(await textOf(r), r.name);
    toast(cues.length ? `Subtitles: ${r.name}` : `${r.name} has no subtitles ProPixel can read.`, { kind: cues.length ? 'ok' : 'bad' });
    subEl.style.fontSize = subSize + '%';
  };
  const embedded = async (n: number) => {
    try {
      toast('Reading subtitles.');
      const b = await ffmpegBytes(['-i', 'in:' + list[i].path, '-map', `0:s:${n}`, '-f', 'srt']);
      cues = parseSubs(new TextDecoder().decode(b), 'x.srt');
      subEl.style.fontSize = subSize + '%';
    } catch (e) {
      fail('Could not read those subtitles.')(e);
    }
  };
  const subMenu = () =>
    menu(subB, [
      {
        label: 'Off',
        checked: !cues.length,
        run: () => {
          cues = [];
        },
      },
      ...(deck.info?.subs ?? []).map((s) => ({ label: s.label, disabled: !s.text, run: () => embedded(s.index) })),
      {
        label: 'Open a subtitle file',
        icon: 'folder-open',
        run: async () => {
          const [f] = await pickFiles({ multi: false, filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa'] }] });
          if (f) await addSub(f).catch(fail('Could not read the subtitles.'));
        },
      },
      { sep: true, label: '' },
      { label: 'Larger', icon: 'a-arrow-up', run: () => size(15) },
      { label: 'Smaller', icon: 'a-arrow-down', run: () => size(-15) },
      { label: 'Show 0.25 s later', key: 'K', run: () => delay(0.25) },
      { label: 'Show 0.25 s earlier', key: 'J', run: () => delay(-0.25) },
    ]);
  const size = (d: number) => {
    subSize = clamp(subSize + d, 40, 300);
    store('vv.sub', subSize);
    subEl.style.fontSize = subSize + '%';
  };
  const delay = (d: number) => {
    subDelay += d;
    say(`Subtitles ${subDelay > 0 ? '+' : ''}${subDelay.toFixed(2)} s`);
  };

  async function snap() {
    if (!deck.info?.hasVideo) return;
    try {
      const c = new OffscreenCanvas(v.videoWidth, v.videoHeight);
      if (!isNeutral(dev)) {
        look();
        engine!.setSource(v, v.videoWidth, v.videoHeight, { video: true });
        const o = engine!.exportCanvas(dev, 0, deck.time);
        c.width = o.width;
        c.height = o.height;
        c.getContext('2d')!.drawImage(o, 0, 0);
      } else c.getContext('2d')!.drawImage(v, 0, 0);
      const b = await c.convertToBlob({ type: 'image/png' });
      draw();
      const n = list[i].name.replace(/\.[^.]+$/, '') + ' ' + time(deck.time).replace(/:/g, '.') + '.png';
      const f = await saveAs(n, b);
      if (f) {
        shelf.add([f], true);
        toast(`Saved ${f.name}. It is also on the Shelf.`, { kind: 'ok' });
      }
    } catch (e) {
      fail('Could not save the frame.')(e);
    }
  }
  async function extract() {
    const r = list[i];
    dialog('Save the sound', [
      h(
        'div',
        { class: 'preset-list' },
        AUDIO_PRESETS.filter((p) => p.group !== 'Surround' || (deck.info?.audio[deck.track]?.channels ?? 2) >= 6).map((p) =>
          h(
            'button',
            {
              type: 'button',
              class: 'preset',
              onclick: (e: MouseEvent) => {
                (e.currentTarget as HTMLElement).closest('dialog')!.close();
                void run(p);
              },
            },
            h('b', null, p.name),
            h('span', null, p.note),
            h('span', { class: 'num dim' }, '.' + p.ext),
          ),
        ),
      ),
    ]);
    const run = async (p: (typeof AUDIO_PRESETS)[number]) => {
      const out = await pickSavePath(r.name.replace(/\.[^.]+$/, '') + '.' + p.ext);
      if (!out) return;
      const j = progress('Saving the sound');
      try {
        await ffmpeg(
          [
            ...(A >= 0 && B > 0 ? ['-ss', String(A), '-t', String(B - A)] : []),
            '-i',
            'in:' + r.path,
            '-vn',
            '-map',
            `0:a:${deck.track}`,
            ...p.args,
            'out:' + out,
          ],
          (s) => j.set(s / (B > 0 ? B - A : deck.duration)),
          j.signal,
        );
        const f = await refFromPath(out);
        shelf.add([f], true);
        toast(`Saved ${f.name}, ${bytes(f.size)}.`, { kind: 'ok', action: { label: 'Show in folder', run: () => desktop!.call('reveal', out) } });
      } catch (e) {
        fail('Could not save the sound.')(e);
      } finally {
        j.done();
      }
    };
  }
  async function convert() {
    const r = list[i];
    if (!r) return;
    if (!desktop) {
      toast('Converting video needs the desktop version of ProPixel.', { kind: 'bad' });
      return;
    }
    if (!deck.info?.hasVideo) {
      void extract();
      return;
    }
    const { encoders } = await codecList(),
      has = new Set(encoders.map((e) => e.id));
    const ps = VIDEO_PRESETS.filter((p) => has.has(p.needs) && !p.alpha && !(p.id === 'av1-aom' && has.has('libsvtav1')));
    let height = '0';
    const cut = A >= 0 && B > 0;
    const src = deck.info;
    const d = dialog(cut ? `Save ${time(A)} to ${time(B)}` : 'Convert this video', [
      h(
        'div',
        { class: 'form' },
        !cut && h('p', { class: 'dim' }, 'To save only a part, press L at the start and again at the end, then come back here.'),
        h(
          'div',
          { class: 'field' },
          h('span', null, 'Picture size'),
          select(
            'Picture size',
            [
              { id: '0', label: `Same as now, ${src.height}p` },
              ...[2160, 1440, 1080, 720, 480].filter((q) => q < src.height).map((q) => ({ id: String(q), label: q + 'p' })),
            ],
            height,
            (x) => (height = x),
          ),
        ),
        !isNeutral(dev) && h('p', { class: 'dim' }, 'Picture adjustments are for viewing here. To export a graded video, open it in Video Editor.'),
        h(
          'div',
          { class: 'preset-list' },
          cut &&
            src.vcodec &&
            h(
              'button',
              {
                type: 'button',
                class: 'preset',
                onclick: () => {
                  d.close();
                  void run('copy');
                },
              },
              h('b', null, 'Exact copy'),
              h('span', null, 'Instant and lossless. Starts at the nearest key frame.'),
              h('span', { class: 'num dim' }, 'mkv'),
            ),
          ps.map((p) =>
            h(
              'button',
              {
                type: 'button',
                class: 'preset',
                onclick: () => {
                  d.close();
                  void run(p);
                },
              },
              h('b', null, p.name),
              h('span', null, p.note),
              h('span', { class: 'num dim' }, '.' + p.ext),
            ),
          ),
        ),
      ),
    ]);
    const run = async (p: (typeof ps)[number] | 'copy') => {
      const e = p === 'copy' ? 'mkv' : p.ext,
        out = await pickSavePath(r.name.replace(/\.[^.]+$/, '') + (cut ? ' clip' : ' converted') + '.' + e);
      if (!out) return;
      const j = progress('Converting video'),
        total = cut ? B - A : deck.duration;
      const sc = height === '0' ? [] : ['-vf', `scale=-2:${height}:flags=lanczos`];
      const a = [
        ...(cut ? ['-ss', String(A), '-t', String(B - A)] : []),
        '-i',
        'in:' + r.path,
        ...(p === 'copy'
          ? ['-map', '0:v:0', '-map', '0:a?', '-c', 'copy']
          : p.id === 'gif'
            ? [...p.video, ...p.audio]
            : ['-map', '0:v:0', '-map', `0:a:${deck.track}?`, ...sc, ...p.video, ...p.audio]),
        'out:' + out,
      ];
      try {
        await ffmpeg(a, (s) => j.set(s / total), j.signal);
        const f = await refFromPath(out);
        shelf.add([f], true);
        toast(`Saved ${f.name}, ${bytes(f.size)}.`, { kind: 'ok', action: { label: 'Show in folder', run: () => desktop!.call('reveal', out) } });
      } catch (x) {
        fail('The conversion failed.')(x);
      } finally {
        j.done();
      }
    };
  }
  const wall = async () => {
    if (!list[i]) return;
    const ds = await displays();
    deck.pause();
    menu(ctx.bar, [
      {
        label: 'One picture across all monitors',
        icon: 'monitor-up',
        run: () =>
          void startShow(
            [list[i]],
            0,
            { ...showDefaults, mode: 'wall', fit: 'fill', motion: false, trans: 'cut', secs: 3600 * 9 },
            ds.map((d) => d.id),
            ctx.root,
          ),
      },
      {
        label: 'The same picture on every monitor',
        icon: 'copy',
        run: () =>
          void startShow(
            [list[i]],
            0,
            { ...showDefaults, mode: 'mirror', motion: false, trans: 'cut', secs: 3600 * 9 },
            ds.map((d) => d.id),
            ctx.root,
          ),
      },
    ]);
  };
  async function openRefs(refs: FileRef[]) {
    const m = refs.filter((r) => r.kind === 'video' || r.kind === 'audio');
    if (!m.length) {
      const s = refs.find((r) => /\.(srt|vtt|ass|ssa)$/i.test(r.name));
      if (s) void addSub(s);
      else toast('Video Viewer plays video and sound. Try Image Viewer for this file.', { kind: 'bad' });
      return;
    }
    if (list[i]) remember();
    list = m;
    i = -1;
    void go(0);
    if (m.length === 1) {
      const all = await siblings(m[0], [m[0].kind]);
      const k = all.findIndex((x) => x.id === m[0].id);
      if (k >= 0 && list[0]?.id === m[0].id) {
        list = all;
        i = k;
        if (side === 'list') drawList();
      }
    }
  }
  const pick = async () => {
    const r = await pickFiles({
      filters: [{ name: 'Video and sound', extensions: [...FILTERS.video.extensions, ...FILTERS.audio.extensions] }, FILTERS.all],
    });
    if (r.length) void openRefs(r);
  };
  const cmds: Command[] = [
    { id: 'pick', label: 'Open files', run: pick },
    { id: 'play', label: 'Play or pause', key: 'Space', run: () => deck.toggle() },
    { id: 'back', label: 'Back 5 seconds', key: '←', run: () => deck.seek(deck.time - 5) },
    { id: 'fwd', label: 'Forward 5 seconds', key: '→', run: () => deck.seek(deck.time + 5) },
    { id: 'fb', label: 'Back one frame', key: ',', run: () => frameStep(-1) },
    { id: 'ff', label: 'Forward one frame', key: '.', run: () => frameStep(1) },
    { id: 'ab', label: 'Loop part of the video', key: 'L', run: () => setAB() },
    { id: 'snap', label: 'Save this frame', key: 'S', run: snap },
    { id: 'conv', label: 'Convert or cut', key: `${modKey}+E`, run: convert },
    {
      id: 'rot',
      label: 'Rotate',
      key: 'R',
      run: () => {
        rot = (rot + 90) % 360;
        place();
      },
    },
    { id: 'pip', label: 'Picture in picture', run: () => void v.requestPictureInPicture().catch(fail('Picture in picture is not available.')) },
    { id: 'top', label: 'Keep window on top', run: () => void desktop?.call('window', 'top', true) },
    { id: 'full', label: 'Full screen', key: 'F', run: () => full() },
    { id: 'slow', label: 'Slower', key: '[', run: () => speed(+(deck.rate - (deck.rate > 1 ? 0.25 : 0.1)).toFixed(2)) },
    { id: 'fast', label: 'Faster', key: ']', run: () => speed(+(deck.rate + (deck.rate >= 1 ? 0.25 : 0.1)).toFixed(2)) },
    { id: 'adj', label: 'Adjust picture', key: 'E', run: () => open('adjust') },
    { id: 'eq', label: 'Equaliser', run: () => open('sound') },
    ...[
      ['0', 'Original shape'],
      [String(16 / 9), 'Stretch to 16:9'],
      [String(4 / 3), 'Stretch to 4:3'],
      [String(2.39), 'Stretch to 2.39:1'],
    ].map(([a, l]) => ({
      id: 'a' + a,
      label: l,
      run: () => {
        aspect = Number(a);
        place();
        draw();
      },
    })),
  ];
  const setPro = (p: boolean) => {
    adj.setPro(p);
    pro.hidden = !p;
  };
  setPro(ctx.pro);
  (ctx.root as any).deck = deck;
  return {
    open: (r) => void openRefs(r),
    commands: () => cmds,
    setPro,
    resize: () => {
      place();
      draw();
    },
    destroy: () => {
      remember();
      clearInterval(memo);
      cancelAnimationFrame(raf);
      deck.destroy();
      void ac?.close();
      engine?.dispose();
      offW?.();
      setFs(false);
    },
    key(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
        void convert();
        return true;
      }
      if (e.ctrlKey || e.metaKey || wrap.hidden) return false;
      const k = e.key;
      if (/^[0-9]$/.test(k)) {
        deck.seek((deck.duration * Number(k)) / 10);
        return true;
      }
      switch (k) {
        case ' ':
        case 'k':
          deck.toggle();
          return true;
        case 'ArrowLeft':
          deck.seek(deck.time - (e.shiftKey ? 30 : 5));
          say(time(deck.time));
          return true;
        case 'ArrowRight':
          deck.seek(deck.time + (e.shiftKey ? 30 : 5));
          say(time(deck.time));
          return true;
        case 'ArrowUp':
          setVol(boost + 5);
          return true;
        case 'ArrowDown':
          setVol(boost - 5);
          return true;
        case ',':
          frameStep(-1);
          return true;
        case '.':
          frameStep(1);
          return true;
        case '[':
          cmds.find((c) => c.id === 'slow')!.run();
          return true;
        case ']':
          cmds.find((c) => c.id === 'fast')!.run();
          return true;
        case 'Backspace':
          speed(1);
          return true;
        case 'm':
          muted = !muted;
          audio();
          drawVol();
          say(muted ? 'Muted' : 'Sound on');
          return true;
        case 'l':
          setAB();
          return true;
        case 's':
          void snap();
          return true;
        case 'f':
        case 'Enter':
          void full();
          return true;
        case 'Escape':
          if (picking) {
            picking = false;
            screen.classList.remove('picking');
          } else if (wrap.classList.contains('fs')) void full(false);
          return true;
        case 'e':
          open('adjust');
          return true;
        case 'p':
          open('list');
          return true;
        case 'c':
          subMenu();
          return true;
        case 'r':
          rot = (rot + 90) % 360;
          place();
          return true;
        case 'n':
        case 'PageDown':
          step(1);
          return true;
        case 'PageUp':
          step(-1);
          return true;
        case 'J':
        case 'j':
          delay(-0.25);
          return true;
        case 'K':
          delay(0.25);
          return true;
        case 'Home':
          deck.seek(0);
          return true;
      }
      return false;
    },
  };
}
