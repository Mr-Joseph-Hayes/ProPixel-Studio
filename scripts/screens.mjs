// Takes the pictures for the GitHub page. Usage: node scripts/screens.mjs <folder with Launch, Portrait, Coffee and Astronaut files> [names]
import path from 'node:path';
import { DESK, launch, openApp, wait } from '../tests/harness.mjs';
const [media, ...only] = process.argv.slice(2),
  S = (n) => path.join(media, n),
  out = (n) => path.resolve(import.meta.dirname, '../docs/screens', n + '.jpg');
const take = (p, n) => p.screenshot({ path: out(n), type: 'jpeg', quality: 88 }),
  quiet = (p) => p.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const cmd = (p, id, c) =>
  p.evaluate(
    ([id, c]) => {
      window.A = document.querySelector('.app-' + id).inst;
      return c
        ? A.commands()
            .find((x) => x.id === c)
            .run()
        : null;
    },
    [id, c],
  );
const shots = {
  async launcher() {
    const { app, page } = await launch([], { displays: DESK });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await wait(1500);
    await take(page, 'launcher');
    await page.keyboard.press('a');
    await page.getByText('Arrange monitors').click();
    await wait(900);
    await take(page, 'arrange');
    await app.close();
  },
  async photo() {
    const { app, page } = await openApp('photo', ['Launch.jpg', 'Portrait.png', 'Coffee.png', 'Astronaut.png'].map(S), { displays: DESK });
    await wait(2500);
    await page.locator('.propick').getByText('Pro', { exact: true }).click();
    await page.getByText('Cinema', { exact: true }).click();
    await wait(1500);
    await take(page, 'image-editor');
    await app.close();
  },
  async viewer() {
    const { app, page } = await openApp('image-viewer', ['Portrait.png', 'Launch.jpg', 'Coffee.png', 'Astronaut.png'].map(S), { displays: DESK });
    await wait(2000);
    await take(page, 'image-viewer');
    await app.close();
  },
  async film() {
    const { app, page } = await openApp('film', ['Launch.mp4', 'Portrait.mp4', 'Coffee.mp4'].map(S), { displays: DESK });
    await cmd(page, 'film');
    await page.evaluate(async (l) => {
      const r = await Promise.all(l.map((p) => propixel.refFromPath(p)));
      if (!A.doc.tracks.some((t) => t.clips.length)) await A.append(r);
      A.seek(0.6);
    }, ['Launch.mp4', 'Portrait.mp4', 'Coffee.mp4'].map(S));
    await wait(1200);
    await cmd(page, 'film', 'title');
    await wait(400);
    await page.evaluate(() => {
      const c = A.doc.tracks.flatMap((t) => t.clips).find((c) => c.kind === 'title');
      A.change('text', () => {
        c.title.text = 'First light';
      });
      A.fit?.();
      A.seek(2.4);
    });
    await wait(1800);
    await quiet(page);
    await take(page, 'video-editor');
    await page.locator('.propick').getByText('Pro', { exact: true }).click();
    await page.evaluate(() => {
      A.sel = new Set([A.doc.tracks.find((t) => t.kind === 'video' && t.clips[0]?.kind === 'media').clips[0].id]);
    });
    await cmd(page, 'film', 'col');
    await wait(1800);
    await quiet(page);
    await take(page, 'colour');
    await app.close();
  },
  async sound() {
    const { app, page } = await openApp('sound', [], { displays: DESK });
    await wait(500);
    await page.getByText('Surprise me').first().click();
    await wait(500);
    await page.getByText('Surprise me').nth(1).click();
    await wait(1500);
    await take(page, 'sound-make');
    await cmd(page, 'sound');
    await page.locator('.propick').getByText('Pro', { exact: true }).click();
    await page.evaluate(() => {
      A.setView('studio');
      A.fit();
    });
    await page.getByText('Mixer', { exact: true }).click();
    await page.evaluate(() => void A.player.play(0));
    await wait(1200);
    await quiet(page);
    await take(page, 'sound-studio');
    await app.close();
  },
  async art() {
    const { app, page } = await openApp('illustrator', [S('Launch.jpg')], { displays: DESK });
    await cmd(page, 'illustrator');
    await wait(1200);
    await page.getByText('Trace into shapes').first().click();
    await wait(300);
    const f = page.locator('dialog[open] .sl', { hasText: 'Colours' }).locator('.sl-num');
    await f.fill('16');
    await f.press('Enter');
    await page.locator('dialog[open] .btn.solid').click();
    await wait(9000);
    await quiet(page);
    await take(page, 'illustrator');
    await app.close();
  },
};
await Promise.all(
  Object.entries(shots)
    .filter(([n]) => !only.length || only.includes(n))
    .map(([n, f]) => f().catch((e) => console.log(n, String(e).slice(0, 400)))),
);
process.exit();
