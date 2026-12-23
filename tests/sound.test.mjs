import { openApp, DESK, SAMPLES, shot, wait, check, finish } from './harness.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ffprobe from 'ffprobe-static';
const { app, page, errors } = await openApp('sound', [], { displays: DESK });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-'));
await app.evaluate((_e, d) => d, tmp);
await page.evaluate(() => {
  window.A = document.querySelector('.app-sound').inst;
});
const probe = (f) => JSON.parse(execFileSync(ffprobe.path, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]));
const kept = (n) => page.evaluate((n) => window.desktop.call('keep', 'music', n), n);
await page.getByText('Surprise me').first().click();
await wait(600);
await page.getByText('Surprise me').nth(1).click();
await wait(1800);
const st = await page.evaluate(() => ({ playing: A.player.playing, t: A.player.time, lv: 0, n: A.doc.tracks.map((t) => t.clips[0].notes.length) }));
for (let i = 0; i < 12; i++) {
  st.lv = Math.max(st.lv, await page.evaluate(() => A.player.level()));
  await wait(60);
}
check('tune and beat play', st.playing && st.t > 0.3 && st.lv > 0.01 && st.n.every((n) => n > 5), JSON.stringify(st));
await shot(page, 'sn1');
await page.getByText('Sound effects', { exact: true }).click();
await wait(200);
await page.getByText('Explosion').click();
await wait(700);
await shot(page, 'sn2');
await page.keyboard.press('Space');
await page.getByText('Record', { exact: true }).first().click();
await wait(200);
await page.locator('.recb').click();
await wait(2500);
await shot(page, 'sn3a');
await page.locator('.recb').click();
await wait(1500);
await shot(page, 'sn3');
const rec = await page.evaluate(() => {
  const c = A.clipById(A.lastRec?.clip);
  return c && { dur: c.dur, path: c.ref.path };
});
check('recording is saved to disk', rec?.dur > 1.5 && fs.existsSync(rec.path), JSON.stringify(rec));
if (rec) check('recording is 32-bit float', probe(rec.path).streams[0].codec_name === 'pcm_f32le');
await page.getByText('Robot').click();
await wait(600);
await page
  .evaluate(async (p) => {
    A.player.pause();
    A.setView('studio');
    A.doc.loopOn = false;
    await A.addFile(await propixel.refFromPath(p), 1);
  }, SAMPLES + '/clip_a.mp4')
  .catch((e) => check('sound from a video', false, String(e).slice(0, 200)));
await wait(700);
await page.evaluate(() => {
  const c = A.one();
  A.player.seek(3);
  A.split();
  A.setPro;
  void c;
});
check('split makes two clips', (await page.evaluate(() => A.doc.tracks.at(-1).clips.length)) === 2);
await page.keyboard.press('Control+z');
check('undo joins them again', (await page.evaluate(() => A.doc.tracks.at(-1).clips.length)) === 1);
await page.locator('.propick').getByText('Pro', { exact: true }).click();
await page.evaluate(() => {
  A.fit();
  void A.player.play(0);
});
await wait(1500);
await shot(page, 'sn4');
await page.getByText('Mixer', { exact: true }).click();
await wait(300);
await shot(page, 'sn5');
await page.getByText('Space', { exact: true }).click();
await page.evaluate(() => {
  const t = A.cur();
  A.change('x', () => (t.pos = { x: 0.8, y: -0.4, z: 0.3, lfe: 20 }));
});
await wait(300);
await shot(page, 'sn6');
await page.evaluate(() => A.player.pause());
const exp = async (id, mode, lufs, n) => {
  const f = await kept(n);
  await page.evaluate(
    async ([id, mode, lufs, f]) => {
      const { AUDIO_PRESETS } = A.presets;
      await A.export(
        AUDIO_PRESETS.find((p) => p.id === id),
        mode,
        lufs,
        0,
        5,
        false,
        f,
      );
    },
    [id, mode, lufs, f],
  );
  return f;
};
const a = await exp('mp3', 'stereo', -14, 'a.mp3');
const pa = probe(a);
check('MP3 export', pa.streams[0].codec_name === 'mp3' && Math.abs(pa.format.duration - 5) < 0.1, pa.format.duration);
const out = execFileSync((await import('ffmpeg-static')).default, ['-hide_banner', '-i', a, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
void out;
const b = await exp('wav24', '7.1.4', null, 'b.wav');
const pb = probe(b).streams[0];
check('7.1.4 WAV has 12 channels', pb.channels === 12, pb.channels + ' ' + pb.channel_layout);
const c = await exp('eac3', '5.1', null, 'c.eac3');
check('E-AC-3 5.1', probe(c).streams[0].channels === 6);
const { spawnSync } = await import('node:child_process');
const L = spawnSync((await import('ffmpeg-static')).default, [
  '-hide_banner',
  '-nostats',
  '-i',
  a,
  '-af',
  'ebur128',
  '-f',
  'null',
  '-',
]).stderr.toString();
const I = +/Integrated loudness:\s+I:\s+(-?[\d.]+)/.exec(L)?.[1];
check('loudness target is met', Math.abs(I + 14) < 1.2, I);
const pj = await page.evaluate(async () => {
  const c = A.doc.tracks.at(-1).clips[0];
  A.sel = new Set([c.id]);
  await A.process('backwards', 'areverse', (d) => d);
  return A.doc.tracks.at(-1).clips[0].name;
});
check('clip processing', /backwards/.test(pj), pj);
await app.close();
finish(errors);
