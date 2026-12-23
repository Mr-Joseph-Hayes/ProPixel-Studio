import { openApp, DESK, SAMPLES, shot, wait, check, finish } from './harness.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import fs from 'node:fs';
const { app, page, errors } = await openApp('film', [], { displays: DESK });
await page.evaluate(() => {
  window.A = document.querySelector('.app-film').inst;
});
const S = (n) => SAMPLES + '/' + n,
  probe = (f) => JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]));
const step = async (name, f) => {
  try {
    await f();
  } catch (e) {
    check(name, false, String(e).slice(0, 400));
  }
};
/** Colour of the preview at a point given as parts of its size. */
const px = (x, y) =>
  page.evaluate(
    ([x, y]) => {
      const c = document.querySelector('.fm-screen');
      const k = document.createElement('canvas');
      k.width = c.width;
      k.height = c.height;
      const g = k.getContext('2d');
      g.drawImage(c, 0, 0);
      return [...g.getImageData(Math.floor(x * k.width), Math.floor(y * k.height), 1, 1).data];
    },
    [x, y],
  );
await step('green screen', async () => {
  await page.evaluate(
    async (l) => {
      const [bg, g] = await Promise.all(l.map((p) => propixel.refFromPath(p)));
      await A.addFiles([bg, g]);
      await A.append([bg]);
      A.doc.w = 1280;
      A.doc.h = 720;
      const t = A.addTrack('video');
      await A.append([g], 0, t);
    },
    [S('coffee.png'), S('green.mp4')],
  );
  await page.evaluate(() => A.seek(1));
  await wait(1200);
  const before = await px(0.1, 0.5);
  await page.locator('.propick').getByText('Pro', { exact: true }).click();
  await page.getByRole('button', { name: 'Green screen' }).click();
  await page.getByText('Remove a colour').click();
  await wait(1200);
  const after = await px(0.1, 0.5),
    mid = await px(0.5, 0.5);
  await shot(page, 'fk1');
  check(
    'green screen shows the picture behind and keeps the subject',
    before[1] > 120 && before[0] < 60 && !(after[1] > after[0] + 20) && mid[0] > 200 && mid[1] < 40,
    JSON.stringify([before, after, mid]),
  );
});
await step('white balance', async () => {
  const b = await px(0.12, 0.5);
  await page.evaluate(() => {
    const c = A.doc.tracks[0].clips[0];
    A.sel = new Set([c.id]);
    A.setPage('colour');
  });
  await page.getByLabel('Temperature').first().scrollIntoViewIfNeeded();
  const f = page.locator('.sl', { hasText: /^Temp/ }).first().locator('input');
  await f.fill('60');
  await f.press('Enter');
  await wait(900);
  const a = await px(0.12, 0.5);
  await shot(page, 'fk2');
  check('white balance changes the clip', Math.abs(a[2] - b[2]) + Math.abs(a[0] - b[0]) > 12, JSON.stringify([b, a]));
  await page.evaluate(() => A.setPage('edit'));
});
await step('subtitles', async () => {
  const n = await page.evaluate(async (p) => {
    await A.addFiles([await propixel.refFromPath(p)]);
    return A.doc.tracks
      .flatMap((t) => t.clips)
      .filter((c) => c.kind === 'title')
      .map((c) => [c.t, c.dur, c.title.text]);
  }, S('subs.srt'));
  check('subtitles become editable titles', JSON.stringify(n) === '[[1,1,"Hello there"],[2.5,1,"Second line"]]', JSON.stringify(n));
});
await step('sound', async () => {
  const n = await page.evaluate(async (p) => {
    const r = await propixel.refFromPath(p);
    await A.addFiles([r]);
    const t = A.doc.tracks.find((q) => q.kind === 'audio');
    await A.append([r], 0, t);
    return A.doc.tracks
      .flatMap((q) => q.clips)
      .filter((c) => c.name === 'clip_ac3')
      .map((c) => [c.media, c.hasAudio]);
  }, S('clip_ac3.mkv'));
  check('a Dolby Digital clip loads', n.length === 1 && n[0][1], JSON.stringify(n));
});
await step('speed', async () => {
  const r = await page.evaluate(() => {
    const c = A.doc.tracks.flatMap((t) => t.clips).find((q) => q.name === 'green');
    A.sel = new Set([c.id]);
    A.drawInsp();
    return c.dur;
  });
  await page.getByRole('button', { name: 'Speed', exact: true }).click();
  const f = page
    .locator('.sl', { hasText: /^Speed/ })
    .first()
    .locator('input');
  await f.fill('200');
  await f.press('Enter');
  await wait(300);
  const d = await page.evaluate(() => A.doc.tracks.flatMap((t) => t.clips).find((q) => q.name === 'green').dur);
  check('double speed halves the clip', Math.abs(d - r / 2) < 0.05, `${r} ${d}`);
});
const exp = async (id, n) => {
  const f = await page.evaluate((n) => window.desktop.call('keep', 'videos', n), n);
  await page.evaluate(([id, f]) => A.export(id, 0.25, 10, 0, 1.5, f), [id, f]);
  const p = probe(f);
  return { f, v: p.streams.find((s) => s.codec_type === 'video'), a: p.streams.find((s) => s.codec_type === 'audio'), d: +p.format.duration };
};
for (const [id, ext, codec] of [
  ['av1-aom', 'mp4', 'av1'],
  ['vp9', 'webm', 'vp9'],
  ['prores', 'mov', 'prores'],
  ['prores4', 'mov', 'prores'],
  ['dnxhr', 'mov', 'dnxhd'],
  ['cineform', 'mov', 'cfhd'],
  ['ffv1', 'mkv', 'ffv1'],
  ['gif', 'gif', 'gif'],
])
  await step('export ' + id, async () => {
    const r = await exp(id, `x-${id}.${ext}`);
    check(
      `export ${id}`,
      (!codec || r.v.codec_name === codec) && (id === 'gif' || (Math.abs(r.d - 1.5) < 0.15 && !!r.a)),
      `${r.v?.codec_name} ${r.v?.pix_fmt} ${r.d} ${r.a?.codec_name}`,
    );
  });
await step('graphics card frames', async () => {
  // A soft picture, sent through both converters, has to come back as it was.
  const d = await page.evaluate(async () => {
    const w = 640,
      h = 360,
      b = new Uint8Array(w * h * 1.5);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[y * w + x] = 90 + 50 * Math.sin(x / 23) * Math.cos(y / 17);
    for (let y = 0; y < h / 2; y++)
      for (let x = 0; x < w / 2; x++) {
        b[w * h + y * w + x * 2] = 128 + 18 * Math.sin(x / 19);
        b[w * h + y * w + x * 2 + 1] = 128 + 18 * Math.cos(y / 15);
      }
    const { out } = await A.roundTrip(b.slice().buffer, w, h);
    let most = 0,
      sum = 0;
    out.forEach((v, i) => {
      const e = Math.abs(v - b[i]);
      most = Math.max(most, e);
      sum += e;
    });
    return [most, sum / b.length];
  });
  check('frames keep their colours on the way to the encoder', d[0] < 7 && d[1] < 0.6, d.join()); // The largest difference is along the outer edge
  await page.evaluate(() => {
    A.fastFrames = true;
  });
  const r = await exp('share', 'x-fast.mp4');
  await page.evaluate(() => {
    A.fastFrames = false;
  });
  const slow = await exp('share', 'x-slow.mp4'),
    s = spawnSync(ffmpeg, ['-hide_banner', '-i', r.f, '-i', slow.f, '-lavfi', '[0:v][1:v]ssim', '-f', 'null', '-']).stderr.toString(),
    q = +(/All:([\d.]+)/.exec(s)?.[1] ?? 0);
  check('both ways of exporting look the same', q > 0.985 && r.v.nb_frames === slow.v.nb_frames, `${q} ${r.v.nb_frames} ${slow.v.nb_frames}`);
});
await app.close();
finish(errors);
