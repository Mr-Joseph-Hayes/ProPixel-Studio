import { _electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
export const ROOT = path.resolve(import.meta.dirname, '..');
export const SAMPLES = process.env.PP_SAMPLES || path.join(ROOT, 'tests/samples');
export const SHOTS = process.env.PP_SHOTS || path.join(os.tmpdir(), 'shots');
// Test machines have no graphics card. Each system has its own stand-in.
const GPU = {
  linux: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  win32: ['--use-angle=d3d11-warp', '--ignore-gpu-blocklist'],
  darwin: ['--ignore-gpu-blocklist'],
}[process.platform];
/** A desk with three monitors: a main monitor, one on the left, and a portrait one on the right. */
const D = (id, x, y, width, height) => ({
  id,
  label: '',
  bounds: { x, y, width, height },
  workArea: { x, y, width, height: height - 40 },
  scaleFactor: 1,
  displayFrequency: 60,
});
export const DESK = [D(1, 1920, 714, 1920, 1080), D(2, 0, 714, 1920, 1080), D(3, 3840, 0, 1080, 1920)];
export async function launch(files = [], o = {}) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const data = o.data ?? fs.mkdtempSync(path.join(os.tmpdir(), 'pp-'));
  const env = {
    ...process.env,
    PROPIXEL_DATA_DIR: data,
    PROPIXEL_MULTI: '1',
    ...(o.displays ? { PROPIXEL_TEST_DISPLAYS: JSON.stringify(o.displays) } : {}),
  };
  const app = await _electron.launch({
    executablePath: (o.exe ??= process.env.PP_EXE) ?? path.join(ROOT, 'node_modules/electron/dist/electron'),
    args: [...(o.exe ? [] : [ROOT]), '--no-sandbox', ...GPU, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...files],
    env,
  });
  const errors = [];
  const hook = (p) => {
    p.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 700)));
    p.on('console', (m) => {
      if (['error', 'warning'].includes(m.type()) && !/Autofill|GPU stall|GL Driver|swiftshader|willReadFrequently/i.test(m.text()))
        errors.push(m.text().slice(0, 600));
    });
  };
  app.on('window', hook);
  if (process.env.PP_LOG) app.process().stderr.on('data', (d) => process.stderr.write(d));
  const page = await app.firstWindow();
  page.setDefaultTimeout(6000);
  hook(page);
  await page.waitForLoadState('domcontentloaded');
  return { app, page, errors, data };
}
/** Starts the workspace with one app showing, and opens the files in it. */
export async function openApp(id, files = [], o = {}) {
  const r = await launch(files.length ? files : [path.join(SAMPLES, 'coffee.png')], o);
  await wait(900);
  await r.page.goto(`propixel://app/index.html?role=workspace&display=1&apps=${id}`);
  await r.page.waitForFunction((i) => document.querySelector('.app-' + i)?.inst, id, { timeout: 20000 });
  if (files.length)
    await r.page.evaluate(
      async ([i, f]) => {
        const refs = await Promise.all(f.map((p) => window.propixel.refFromPath(p)));
        document.querySelector('.app-' + i).inst.open(refs);
      },
      [id, files],
    );
  r.errors.length = 0;
  return r;
}
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function shot(p, n) {
  await p.screenshot({ path: path.join(SHOTS, n + '.png') });
}
let pass = 0;
const failed = [];
export function check(name, ok, extra = '') {
  if (ok) {
    pass++;
    console.log('  ok   ' + name);
  } else {
    failed.push(name);
    console.log('  FAIL ' + name + ' ' + extra);
  }
}
export function finish(errors = []) {
  if (errors.length) {
    console.log('Page errors:\n' + [...new Set(errors)].slice(0, 12).join('\n'));
  }
  console.log(`${pass} passed, ${failed.length} failed`);
  process.exit(failed.length || errors.length ? 1 : 0);
}
