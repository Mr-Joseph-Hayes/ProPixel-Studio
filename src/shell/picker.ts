import { APPS, AppId, appDef } from '../core/apps';
import { btn, clamp, fill, h, icon, menu, prompt, toast } from '../core/ui';
import { art, wordmark } from '../core/icons';
import { desktop, onSetting } from '../core/platform';
import {
  Display,
  displays,
  fit,
  lastLayout,
  Layout,
  launch,
  portrait,
  saved,
  saveLayouts,
  Screen,
  SPLITS,
  splitsFor,
  STARTERS,
  starter,
} from './layout';
import { licensedMarks } from './marks';

/** The screen that opens ProPixel: a to-scale map of the real monitors, with an app in every zone. */
export async function picker(host: HTMLElement, o: { onDone?: () => void; onBack?: () => void; embedded?: boolean } = {}) {
  let ds = await displays();
  let cur: Layout = fit(lastLayout() ?? starter('photo', ds), ds);
  let sel = ds.find((d) => cur.screens.some((s) => s.display === d.id && d.primary))?.id ?? cur.screens[0].display;
  let armed: AppId | null = null;
  let dragApp: AppId | null = null;
  let from: { s: Screen; i: number } | null = null;
  const map = h('div', { class: 'pk-map' }),
    tray = h('div', { class: 'pk-tray', role: 'list' }),
    splits = h('div', { class: 'pk-splits' }),
    side = h('nav', { class: 'pk-side', 'aria-label': 'Layouts' }),
    hint = h('p', { class: 'pk-hint' });
  const start = btn(
    'Start',
    async () => {
      if (!(await launch(cur))) toast('Put at least one app on a monitor first.', { kind: 'bad' });
      else o.onDone?.();
    },
    { kind: 'solid', cls: 'big' },
  );
  const el = h(
    'div',
    { class: 'picker' + (o.embedded ? ' embedded' : '') },
    h('header', { class: 'pk-head' }, h('img', { class: 'pk-logo', src: wordmark(), alt: 'ProPixel Studio' }), licensedMarks()),
    side,
    h(
      'main',
      { class: 'pk-main' },
      h('div', { class: 'pk-title' }, h('h1', null, ds.length > 1 ? 'Choose an app for each monitor' : 'Choose your apps'), hint),
      map,
      splits,
      tray,
    ),
    h(
      'footer',
      { class: 'pk-foot' },
      o.onBack && btn('All tools', o.onBack, { icon: 'arrow-left' }),
      btn(
        'Save layout',
        async () => {
          const n = await prompt('Name this layout', cur.name);
          if (!n) return;
          const id = 'l' + Date.now().toString(36);
          cur = { ...cur, id, name: n };
          saveLayouts([...saved(), structuredClone(cur)]);
          drawSide();
          toast(`Saved ${n}.`, { kind: 'ok' });
        },
        { icon: 'save' },
      ),
      h('span', { class: 'grow' }),
      start,
    ),
  );
  const screenOf = (id: number) => cur.screens.find((s) => s.display === id);
  const setApp = (d: Display, i: number, a: AppId | null) => {
    let s = screenOf(d.id);
    if (!s) {
      s = { display: d.id, split: 'one', apps: [null] };
      cur.screens.push(s);
    }
    s.apps[i] = a;
    if (s.apps.every((x) => !x)) cur.screens = cur.screens.filter((x) => x !== s);
    sel = d.id;
    armed = null;
    draw();
  };
  const setSplit = (d: Display, sp: SplitId2) => {
    let s = screenOf(d.id);
    if (!s) {
      s = { display: d.id, split: sp, apps: [] };
      cur.screens.push(s);
    }
    const n = SPLITS[sp].cells.length,
      keep = s.apps.filter(Boolean);
    s.split = sp;
    s.apps = Array.from({ length: n }, (_, i) => keep[i] ?? null);
    const rest = APPS.map((a) => a.id).filter((a) => !cur.screens.some((q) => q.apps.includes(a)));
    s.apps = s.apps.map((a) => a ?? rest.shift() ?? null);
    draw();
  };
  type SplitId2 = keyof typeof SPLITS;
  const chooser = (at: HTMLElement, d: Display, i: number, has: AppId | null) =>
    menu(at, [
      ...APPS.map((a) => ({ label: a.name, icon: a.icon, run: () => setApp(d, i, a.id) })),
      ...(has
        ? [
            { sep: true, label: '' },
            { label: 'Leave empty', icon: 'x', run: () => setApp(d, i, null) },
          ]
        : []),
    ]);
  function drawMap() {
    const x0 = Math.min(...ds.map((d) => d.bounds.x)),
      y0 = Math.min(...ds.map((d) => d.bounds.y)),
      W = Math.max(...ds.map((d) => d.bounds.x + d.bounds.width)) - x0,
      H = Math.max(...ds.map((d) => d.bounds.y + d.bounds.height)) - y0;
    const bw = map.clientWidth || 800,
      bh = map.clientHeight || 360,
      k = Math.min((bw - 24) / W, (bh - 40) / H, ds.length === 1 ? 0.36 * Math.max(1, 1920 / W) : 1),
      ox = (bw - W * k) / 2,
      oy = (bh - H * k) / 2;
    fill(
      map,
      ds.map((d, n) => {
        const s = screenOf(d.id),
          sp = SPLITS[s?.split ?? 'one'];
        const m = h(
          'div',
          {
            class: `mon ${sel === d.id ? 'sel' : ''} ${s ? '' : 'off'}`,
            style: {
              left: ox + (d.bounds.x - x0) * k + 'px',
              top: oy + (d.bounds.y - y0) * k + 'px',
              width: d.bounds.width * k - 6 + 'px',
              height: d.bounds.height * k - 6 + 'px',
            },
            onpointerdown: () => {
              if (sel !== d.id) {
                sel = d.id;
                drawSplits();
                map.querySelectorAll('.mon').forEach((q) => q.classList.toggle('sel', q === m));
              }
            },
          },
          sp.cells.map((c, i) => {
            const a = s?.apps[i] ?? null;
            const z = h(
              'button',
              {
                type: 'button',
                class: 'zone' + (a ? ' has' : ''),
                draggable: !!a,
                'aria-label': `${a ? appDef(a).name : 'Empty'}, monitor ${n + 1}, zone ${i + 1}. Choose an app.`,
                style: { left: c[0] * 100 + '%', top: c[1] * 100 + '%', width: c[2] * 100 + '%', height: c[3] * 100 + '%' },
                onclick: () => (armed ? setApp(d, i, armed) : chooser(z, d, i, a)),
              },
              a ? [art(appDef(a).art, 'compact'), h('span', null, appDef(a).name)] : [icon('plus')],
            );
            z.ondragstart = (e) => {
              if (!a || !s) return;
              dragApp = a;
              from = { s, i };
              e.dataTransfer!.setData('text/plain', a);
              e.dataTransfer!.effectAllowed = 'move';
            };
            z.ondragover = (e) => {
              if (dragApp) {
                e.preventDefault();
                z.classList.add('over');
              }
            };
            z.ondragleave = () => z.classList.remove('over');
            z.ondrop = (e) => {
              e.preventDefault();
              if (!dragApp) return;
              const mv = dragApp;
              dragApp = null;
              if (from) {
                from.s.apps[from.i] = a;
                if (from.s.apps.every((x) => !x)) cur.screens = cur.screens.filter((x) => x !== from!.s);
                from = null;
              }
              setApp(d, i, mv);
            };
            return h('div', { class: 'zone-w', style: {} }, z).firstChild as HTMLElement;
          }),
        );
        m.append(
          h(
            'div',
            { class: 'mon-id num' },
            `${n + 1}`,
            h('span', null, `${d.bounds.width * 1} × ${d.bounds.height}${d.primary && ds.length > 1 ? ', main' : ''}`),
          ),
        );
        return m;
      }),
    );
  }
  function drawSplits() {
    const d = ds.find((x) => x.id === sel) ?? ds[0],
      s = screenOf(d.id);
    fill(
      splits,
      h('span', { class: 'dim' }, ds.length > 1 ? `Split monitor ${ds.indexOf(d) + 1}` : 'Split the screen'),
      splitsFor(d).map((id) =>
        h(
          'button',
          {
            type: 'button',
            class: 'split' + (portrait(d) ? ' tall' : ''),
            'data-tip': SPLITS[id].name,
            'aria-label': SPLITS[id].name,
            'aria-pressed': String(s?.split === id),
            onclick: () => setSplit(d, id),
          },
          SPLITS[id].cells.map((c) =>
            h('i', { style: { left: c[0] * 100 + '%', top: c[1] * 100 + '%', width: c[2] * 100 + '%', height: c[3] * 100 + '%' } }),
          ),
        ),
      ),
      s &&
        btn(
          ds.length > 1 ? 'Leave this monitor alone' : 'Clear',
          () => {
            cur.screens = cur.screens.filter((x) => x !== s);
            draw();
          },
          { cls: 'small' },
        ),
    );
  }
  function drawTray() {
    fill(
      tray,
      APPS.map((a) => {
        const n = cur.screens.reduce((q, s) => q + s.apps.filter((x) => x === a.id).length, 0);
        const b = h(
          'button',
          {
            type: 'button',
            role: 'listitem',
            class: 'app-tile' + (armed === a.id ? ' armed' : '') + (n ? ' used' : ''),
            draggable: true,
            onclick: () => {
              armed = armed === a.id ? null : a.id;
              draw();
            },
            ondragstart: (e: DragEvent) => {
              dragApp = a.id;
              from = null;
              e.dataTransfer!.setData('text/plain', a.id);
            },
            ondragend: () => {
              dragApp = null;
            },
          },
          art(a.art, 'compact'),
          h('b', null, a.name),
          h('span', null, a.blurb),
        );
        return b;
      }),
    );
  }
  function drawSide() {
    const mine = saved();
    fill(
      side,
      h('h2', null, 'Start with'),
      STARTERS.map((s) =>
        h(
          'button',
          {
            type: 'button',
            class: 'pk-row',
            'aria-current': cur.name === s.name && !mine.some((m) => m.id === cur.id) ? 'true' : undefined,
            title: s.note,
            onclick: () => {
              cur = starter(s.id, ds);
              sel = cur.screens[0].display;
              draw();
            },
          },
          icon(s.icon),
          s.name,
        ),
      ),
      mine.length ? h('h2', null, 'Your layouts') : null,
      mine.map((l) =>
        h(
          'div',
          { class: 'pk-row-w' },
          h(
            'button',
            {
              type: 'button',
              class: 'pk-row',
              'aria-current': cur.id === l.id ? 'true' : undefined,
              onclick: () => {
                cur = fit(structuredClone(l), ds);
                draw();
              },
              ondblclick: () => start.click(),
            },
            icon('layout-dashboard'),
            l.name,
          ),
          btn(
            'Layout options',
            (e) =>
              menu(e.currentTarget as HTMLElement, [
                {
                  label: 'Rename',
                  icon: 'pencil',
                  run: async () => {
                    const n = await prompt('Rename layout', l.name);
                    if (n) {
                      saveLayouts(saved().map((x) => (x.id === l.id ? { ...x, name: n } : x)));
                      drawSide();
                    }
                  },
                },
                {
                  label: 'Replace with the current one',
                  icon: 'save',
                  run: () => {
                    saveLayouts(saved().map((x) => (x.id === l.id ? { ...structuredClone(cur), id: l.id, name: l.name } : x)));
                    drawSide();
                  },
                },
                {
                  label: 'Delete',
                  icon: 'trash-2',
                  danger: true,
                  run: () => {
                    saveLayouts(saved().filter((x) => x.id !== l.id));
                    drawSide();
                  },
                },
              ]),
            { icon: 'ellipsis', iconOnly: true },
          ),
        ),
      ),
    );
  }
  function draw() {
    drawMap();
    drawSplits();
    drawTray();
    drawSide();
    hint.textContent = armed
      ? `Now pick a spot for ${appDef(armed).name}.`
      : ds.length > 1
        ? 'Drag an app onto a monitor, or click a zone. The map matches how your monitors are arranged.'
        : 'Drag an app onto the screen, or click a zone. You can change this at any time from the Layout menu.';
    start.disabled = !cur.screens.some((s) => s.apps.some(Boolean));
  }
  host.replaceChildren(el);
  draw();
  const ro = new ResizeObserver(() => drawMap());
  ro.observe(map);
  desktop?.on('displays-changed', async () => {
    ds = await displays();
    cur = fit(cur, ds);
    if (!ds.some((d) => d.id === sel)) sel = ds[0].id;
    draw();
  });
  onSetting('layouts', drawSide);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && armed) {
      armed = null;
      draw();
    }
    if (e.key === 'Enter' && e.target === document.body) start.click();
  });
  if (!o.embedded) start.focus({ preventScroll: true });
  void clamp;
  return el;
}
