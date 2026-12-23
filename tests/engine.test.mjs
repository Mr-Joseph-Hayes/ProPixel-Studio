// Numeric checks on the image engine, run in Chrome.
import { chromium } from 'playwright';
import { build } from 'esbuild';
import path from 'node:path';
import { check, finish, ROOT } from './harness.mjs';
const js = (await build({ entryPoints: [path.join(ROOT, 'src/core/engine.ts')], bundle: true, format: 'iife', globalName: 'E', write: false }))
  .outputFiles[0].text;
const b = await chromium.launch({
  executablePath: process.env.PP_CHROMIUM || undefined,
  channel: process.env.PP_CHROMIUM ? undefined : 'chrome',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const p = await b.newPage();
await p.goto('about:blank');
await p.addScriptTag({ content: js });
const r = await p.evaluate(() => {
  const N = 64,
    cols = [
      [128, 128, 128],
      [255, 255, 255],
      [0, 0, 0],
      [200, 40, 40],
      [40, 170, 60],
      [50, 80, 200],
      [230, 200, 40],
      [220, 150, 110],
      [60, 60, 60],
      [230, 120, 30],
      [40, 180, 190],
      [130, 60, 190],
      [200, 50, 160],
      [20, 20, 20],
      [245, 245, 245],
      [90, 130, 70],
    ];
  const src = new ImageData(N * 4, N * 4);
  for (let y = 0; y < N * 4; y++)
    for (let x = 0; x < N * 4; x++) {
      const c = cols[((y / N) | 0) * 4 + ((x / N) | 0)],
        i = (y * N * 4 + x) * 4;
      src.data.set([...c, 255], i);
    }
  const e = new E.Engine(new OffscreenCanvas(8, 8));
  e.setSource(src, N * 4, N * 4);
  const at = (d, i) => {
    const c = e.exportCanvas({ ...E.defaults(), ...d });
    return [...c.getContext('2d').getImageData((i % 4) * N + N / 2, ((i / 4) | 0) * N + N / 2, 1, 1).data].slice(0, 3);
  };
  const out = { cols, id: cols.map((_, i) => at({}, i)) };
  const hsl = (k, v) => Array.from({ length: 8 }, (_, i) => (i === k ? v : [0, 0, 0]));
  out.bands = [3, 9, 6, 4, 10, 5, 11, 12].map((i, k) => at({ hsl: hsl(k, [0, -100, 0]) }, i));
  out.mono = at({ mono: true }, 3);
  out.ev = at({ exposure: 1 }, 0);
  out.evw = at({ exposure: 2 }, 1);
  out.warm = at({ temp: 60 }, 0);
  out.sh = at({ shadows: 80 }, 8);
  out.hi = at({ highlights: -80 }, 14);
  out.shOnHi = at({ shadows: 80 }, 14);
  const cast = new ImageData(32, 32);
  for (let i = 0; i < cast.data.length; i += 4) cast.data.set([170, 140, 100, 255], i);
  e.setSource(cast, 32, 32);
  const wb = E.solveWb(...e.sample(0.5, 0.5));
  out.wb = wb;
  const c = e.exportCanvas({ ...E.defaults(), ...wb });
  out.neutral = [...c.getContext('2d').getImageData(16, 16, 1, 1).data];
  const g = new ImageData(200, 100);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 200; x++) g.data.set([x < 100 ? 255 : 0, y < 50 ? 255 : 0, 0, 255], (y * 200 + x) * 4);
  e.setSource(g, 200, 100);
  const px = (d, fx, fy) => {
    const c = e.exportCanvas({ ...E.defaults(), ...d });
    return {
      w: c.width,
      h: c.height,
      c: [...c.getContext('2d').getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data]
        .map((v) => (v > 128 ? 1 : 0))
        .slice(0, 2)
        .join(''),
    };
  };
  out.r0 = px({}, 0.2, 0.2);
  out.r1 = px({ rot: 1 }, 0.8, 0.2);
  out.r1b = px({ rot: 1 }, 0.2, 0.2);
  out.r2 = px({ rot: 2 }, 0.8, 0.8);
  out.r3 = px({ rot: 3 }, 0.2, 0.8);
  out.fh = px({ flipH: true }, 0.8, 0.2);
  out.crop = px({ crop: { x: 0.5, y: 0, w: 0.5, h: 0.5 } }, 0.5, 0.5);
  const M = E.outputToUv(200, 100, { ...E.defaults(), rot: 1, angle: 7, keyV: 20 }),
    [u, v] = E.apply(M, 40, 90),
    [x, y] = E.apply(E.invert3(M), u, v);
  out.inv = Math.hypot(x - 40, y - 90);
  const big = new OffscreenCanvas(6000, 4500),
    bx = big.getContext('2d');
  bx.fillStyle = '#c04020';
  bx.fillRect(0, 0, 6000, 4500);
  bx.fillStyle = '#20c040';
  bx.fillRect(4000, 3000, 2000, 1500);
  e.setSource(big, 6000, 4500);
  const B = e.exportCanvas({ ...E.defaults(), fx: [E.newFx('bloom')] });
  out.big = [B.width, B.height, [...B.getContext('2d').getImageData(5000, 4000, 1, 1).data]];
  out.big2 = [...e.exportCanvas(E.defaults()).getContext('2d').getImageData(5000, 4000, 1, 1).data];
  e.setSource(src, N * 4, N * 4);
  out.fx = E.FX.map((f) => {
    try {
      e.exportCanvas({ ...E.defaults(), fx: [E.newFx(f.id)] }, 0, 1.3);
      return null;
    } catch (x) {
      return f.id + ': ' + x.message.slice(0, 300);
    }
  }).filter(Boolean);
  out.gl = e.gl.getError();
  const cube = 'LUT_3D_SIZE 2\n' + [0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${1 - r} ${1 - g} ${1 - b}`))).join('\n');
  E.registerLut('inv', E.parseCube(cube));
  out.lut = at({ lut: 'inv' }, 3);
  return out;
});
const near = (a, b, t = 3) => a.every((v, i) => Math.abs(v - b[i]) <= t);
r.cols.forEach((c, i) => check(`colour ${c} is unchanged at default settings`, near(r.id[i], c), String(r.id[i])));
const spread = (c) => Math.max(...c) - Math.min(...c);
['reds', 'oranges', 'yellows', 'greens', 'aquas', 'blues', 'purples', 'magentas'].forEach((n, k) =>
  check(`${n} slider removes ${n}`, spread(r.bands[k]) < 60, String(r.bands[k])),
);
check('black and white has no colour', spread(r.mono) <= 2, r.mono);
check('+1 stop brightens grey', r.ev[0] > 168 && r.ev[0] < 190, r.ev);
check(
  'over-exposed white stays white',
  r.evw.every((v) => v >= 252),
  r.evw,
);
check('warmer adds red, removes blue', r.warm[0] > 135 && r.warm[2] < 115, r.warm);
check('shadows lifts dark tones', r.sh[0] > 85, r.sh);
check('highlights lowers bright tones', r.hi[0] < 225, r.hi);
check('shadows leaves highlights alone', Math.abs(r.shOnHi[0] - 245) < 5, r.shOnHi);
check('neutral picker makes a cast grey', spread(r.neutral.slice(0, 3)) <= 4, JSON.stringify([r.neutral, r.wb]));
check(
  'rotation keeps corners right',
  r.r0.c === '11' && r.r1.c === '11' && r.r1.w === 100 && r.r2.c === '11' && r.r3.c === '11',
  JSON.stringify([r.r0, r.r1, r.r1b, r.r2, r.r3]),
);
check('flip works', r.fh.c === '11');
check('crop works', r.crop.c === '01' && r.crop.w === 100 && r.crop.h === 50, JSON.stringify(r.crop));
check('geometry can be inverted', r.inv < 0.01, r.inv);
check('27 megapixel export in tiles', r.big[0] === 6000 && near([32, 192, 64], r.big2, 3), JSON.stringify([r.big, r.big2]));
check(`every effect compiles`, r.fx.length === 0, r.fx.join('\n'));
check('no graphics errors', r.gl === 0, r.gl);
check('LUT is applied', near(r.lut, [55, 215, 215], 4), r.lut);
await b.close();
finish();
