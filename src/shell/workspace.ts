import { loadPicture } from '../core/images';
import { APPS, AppCtx, AppId, AppInstance, appDef, Command, homeFor, PROJECT_APP } from '../core/apps';
import { btn, clamp, fail, fill, h, icon, menu, MenuItem, segmented, toast, typing, resizer } from '../core/ui';
import { logo } from '../core/icons';
import {
  bus,
  desktop,
  FileRef,
  isMac,
  isNative,
  isPhone,
  load,
  modKey,
  onSetting,
  pickFiles,
  refFromBlob,
  refFromPath,
  saveAs,
  store,
} from '../core/platform';
import { FILTERS, ext } from '../core/formats';
import { dropRefs, setOpener, shelf, shelfPanel } from '../core/shelf';
import { displays, fit, launch, Layout, saved, Screen, SPLITS, STARTERS, starter } from './layout';
import { toolGrid } from './launcher';
import { openSettings, shortcutsDialog } from './settings';

interface Cell {
  el: HTMLElement;
  head: HTMLElement;
  body: HTMLElement;
  bar: HTMLElement;
  app: AppId | null;
  live: Map<AppId, { inst: AppInstance; el: HTMLElement; bar: HTMLElement; ctx: AppCtx; title: string }>;
  pending: Map<AppId, [FileRef[], Record<string, unknown> | undefined][]>;
}

export async function workspace(host: HTMLElement, q: URLSearchParams) {
  Object.assign(window, { propixel: { refFromPath, refFromBlob, saveAs, loadPicture } }); // For automation and tests
  let layout: Layout | null = q.get('layout') ? JSON.parse(q.get('layout')!) : null;
  const displayId = Number(q.get('display') || 0);
  let screen: Screen = layout?.screens.find((s) => s.display === displayId) ?? {
    display: displayId,
    split: 'one',
    apps: [(q.get('apps') as AppId) ?? null],
  };
  let cells: Cell[] = [],
    active = 0,
    solo = -1;
  const multi = () => solo < 0 && screen.apps.length > 1;
  const grid = h('div', { class: 'cells' }),
    slot = h('div', { class: 'tb-slot' });
  let shelfUi: ReturnType<typeof shelfPanel> | null = null;
  const shelfBtn = btn('Shelf', () => toggleShelf(), {
    icon: 'layers-plus',
    iconOnly: true,
    title: 'Shelf: files shared between all apps',
    key: `${modKey}+B`,
  });
  const count = h('i', { class: 'badge num' });
  shelfBtn.append(count);
  const sync = () => {
    count.textContent = shelf.items.length ? String(shelf.items.length) : '';
  };
  shelf.onChange(sync);
  sync();
  const layoutBtn = h(
    'button',
    { type: 'button', class: 'btn tb-layout', onclick: () => layoutMenu() },
    icon('layout-dashboard'),
    h('span', null, 'Layout'),
    icon('chevron-down'),
  );
  const tb = h(
    'header',
    { class: 'titlebar' + (isMac && desktop ? ' mac' : '') + (desktop && !isMac ? ' win' : '') },
    h(
      'button',
      {
        type: 'button',
        class: 'tb-logo',
        'aria-label': 'ProPixel Studio menu',
        onclick: (e: MouseEvent) => mainMenu(e.currentTarget as HTMLElement),
      },
      logo(),
    ),
    slot,
    h(
      'div',
      { class: 'tb-right' },
      isPhone ? null : layoutBtn,
      shelfBtn,
      btn('Settings', () => openSettings(), { icon: 'settings-2', iconOnly: true }),
    ),
  );
  const body = h('div', { class: 'ws-body' }, grid);
  host.replaceChildren(h('div', { class: 'ws' + (isPhone ? ' phone' : '') }, tb, body));

  const apps = () => cells.map((c) => c.app).filter(Boolean) as AppId[];
  const announce = () => {
    desktop?.call('set-apps', apps());
    const c = cells[active];
    const t = c?.app ? c.live.get(c.app)?.title : '';
    document.title = [t, c?.app ? appDef(c.app).name : 'ProPixel Studio'].filter(Boolean).join(' - ');
  };
  const proOf = (a: AppId) => load('pro.' + a, false);

  async function show(c: Cell, a: AppId | null) {
    c.app = a;
    c.el.style.setProperty('--accent', a ? appDef(a).accent : '');
    c.live.forEach((l, id) => {
      l.el.hidden = l.bar.hidden = id !== a;
    });
    if (!a) {
      home(c);
      drawHead(c);
      announce();
      return;
    }
    c.body.querySelector('.home')?.remove();
    drawHead(c);
    if (!c.live.has(a)) {
      const el = h('div', { class: 'app app-' + a }),
        bar = h('div', { class: 'app-bar' });
      c.body.append(el);
      c.bar.append(bar);
      el.append(h('div', { class: 'loading' }, icon(appDef(a).icon)));
      try {
        const m = await appDef(a).mount();
        if (!el.isConnected) return;
        el.replaceChildren();
        const entry = { inst: null as unknown as AppInstance, el, bar, title: '', ctx: null as unknown as AppCtx };
        const ctx: AppCtx = {
          root: el,
          bar,
          id: a,
          pro: proOf(a),
          phone: isPhone,
          setTitle: (t) => {
            entry.title = t;
            drawTitle(c);
            announce();
          },
        };
        entry.ctx = ctx;
        entry.inst = m.default(ctx);
        Object.assign(el, { inst: entry.inst });
        c.live.set(a, entry);
        if (isPhone)
          bar.prepend(
            btn(
              'Panels',
              (e) => {
                const off = el.classList.toggle('nopanel');
                (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(!off));
                requestAnimationFrame(() => entry.inst.resize?.());
              },
              { icon: 'panel-bottom', iconOnly: true, title: 'Show or hide the panels' },
            ),
          );
        (c.pending.get(a) ?? []).forEach(([r, x]) => entry.inst.open?.(r, x));
        c.pending.delete(a);
      } catch (e) {
        console.error(e);
        el.replaceChildren(
          h(
            'div',
            { class: 'empty' },
            icon('triangle-alert'),
            h('p', null, `${appDef(a).name} could not start. ${(e as Error).message}`),
            btn('Try again', () => {
              el.remove();
              bar.remove();
              c.live.delete(a);
              void show(c, a);
            }),
          ),
        );
      }
    } else requestAnimationFrame(() => c.live.get(a)?.inst.resize?.());
    drawHead(c);
    announce();
  }
  function home(c: Cell) {
    c.body.querySelector('.home')?.remove();
    const w = h('div', { class: 'home tools' });
    c.body.append(w);
    w.append(
      toolGrid(
        (id) => void show(c, id),
        () => openSettings(),
      ),
    );
  }
  function drawTitle(c: Cell) {
    const t = c.head.querySelector('.cell-title');
    if (t) t.textContent = (c.app && c.live.get(c.app)?.title) || '';
  }
  function drawHead(c: Cell) {
    const a = c.app,
      d = a ? appDef(a) : null,
      info = c.head.querySelector('.cell-info')!;
    const at = info;
    fill(
      at,
      h(
        'button',
        {
          type: 'button',
          class: 'app-pick',
          'aria-label': 'Change app',
          onclick: (e: MouseEvent) =>
            menu(e.currentTarget as HTMLElement, [
              isPhone && { label: 'All apps', icon: 'layout-grid', run: () => show(c, null) },
              ...APPS.map((x) => ({ label: x.name, icon: x.icon, run: () => show(c, x.id) })),
            ]),
        },
        d ? icon(d.icon) : icon('plus'),
        h('b', null, d?.name ?? 'Choose an app'),
        icon('chevron-down'),
      ),
      h('span', { class: 'cell-title' }),
    );
    drawTitle(c);
    const x = c.head.querySelector('.cell-x')!;
    const e = a ? c.live.get(a) : null;
    fill(
      x,
      a &&
        h(
          'div',
          { class: 'propick' },
          segmented(
            [
              { id: 'simple', label: 'Simple' },
              { id: 'pro', label: 'Pro' },
            ],
            () => (proOf(a) ? 'pro' : 'simple'),
            (v) => {
              store('pro.' + a, v === 'pro');
              setPro(a, v === 'pro');
            },
          ),
        ),
      screen.apps.length > 1 &&
        !isPhone &&
        btn(solo >= 0 ? 'Show all apps' : 'Fill the window', () => setSolo(cells.indexOf(c)), {
          icon: solo >= 0 ? 'minimize-2' : 'maximize-2',
          iconOnly: true,
        }),
    );
    void e;
  }
  const setPro = (a: AppId, v: boolean) =>
    cells.forEach((c) => {
      const e = c.live.get(a);
      if (e) {
        e.ctx.pro = v;
        e.el.classList.toggle('pro', v);
        e.inst.setPro?.(v);
      }
    });
  onSetting('pro', () => {});
  bus.on('setting', (m) => {
    if (String(m.key).startsWith('pro.')) {
      setPro(m.key.slice(4), m.v);
      cells.forEach(drawHead);
    }
  });
  function setSolo(i: number) {
    solo = solo >= 0 ? -1 : i;
    active = i;
    place();
    cells.forEach(drawHead);
  }
  const sizes = () => {
    const base = SPLITS[screen.split].cells.map((c) => [...c] as number[]);
    return screen.sizes && screen.sizes.length === base.length * 4 ? base.map((_, i) => screen.sizes!.slice(i * 4, i * 4 + 4)) : base;
  };
  function place() {
    const cs = sizes();
    slot.replaceChildren();
    grid.querySelectorAll('.gutter').forEach((g) => g.remove());
    cells.forEach((c, i) => {
      const f = solo >= 0 ? (i === solo ? [0, 0, 1, 1] : null) : cs[i];
      c.el.hidden = !f;
      if (f) Object.assign(c.el.style, { left: f[0] * 100 + '%', top: f[1] * 100 + '%', width: f[2] * 100 + '%', height: f[3] * 100 + '%' });
      if (multi()) c.el.prepend(c.head);
    });
    const one = multi() ? null : cells[solo >= 0 ? solo : 0];
    if (one) slot.append(one.head);
    host.firstElementChild!.classList.toggle('multi', multi());
    mark();
    if (multi()) {
      // Dividers sit on every shared edge and move all the cells that touch it.
      const eps = 1e-3,
        edges = (ax: 0 | 1) => [...new Set(cs.map((c) => Math.round((c[ax] + c[ax + 2]) * 1e4) / 1e4))].filter((v) => v < 1 - eps);
      for (const ax of [0, 1] as const)
        for (const v of edges(ax)) {
          const touch = cs.filter((c) => Math.abs(c[ax] + c[ax + 2] - v) < eps || Math.abs(c[ax] - v) < eps),
            o = ax ? 0 : 1,
            a = Math.min(...touch.map((c) => c[o])),
            b = Math.max(...touch.map((c) => c[o] + c[o + 2]));
          const g = h('div', {
            class: 'gutter ' + (ax ? 'h' : 'v'),
            style: ax
              ? { top: v * 100 + '%', left: a * 100 + '%', width: (b - a) * 100 + '%' }
              : { left: v * 100 + '%', top: a * 100 + '%', height: (b - a) * 100 + '%' },
          });
          grid.append(g);
          g.onpointerdown = (e) => {
            g.setPointerCapture(e.pointerId);
            const r = grid.getBoundingClientRect();
            const before = cs.filter((c) => Math.abs(c[ax] + c[ax + 2] - v) < eps),
              after = cs.filter((c) => Math.abs(c[ax] - v) < eps);
            const lo = Math.max(...before.map((c) => c[ax])) + 0.15,
              hi = Math.min(...after.map((c) => c[ax] + c[ax + 2])) - 0.15;
            g.onpointermove = (m) => {
              const n = clamp(ax ? (m.clientY - r.top) / r.height : (m.clientX - r.left) / r.width, lo, hi);
              before.forEach((c) => (c[ax + 2] = n - c[ax]));
              after.forEach((c) => {
                const end = c[ax] + c[ax + 2];
                c[ax] = n;
                c[ax + 2] = end - n;
              });
              cells.forEach((q, i) =>
                Object.assign(q.el.style, {
                  left: cs[i][0] * 100 + '%',
                  top: cs[i][1] * 100 + '%',
                  width: cs[i][2] * 100 + '%',
                  height: cs[i][3] * 100 + '%',
                }),
              );
              g.style[ax ? 'top' : 'left'] = n * 100 + '%';
            };
            g.onpointerup = () => {
              screen.sizes = cs.flat();
              saveScreen();
              place();
            };
          };
          g.ondblclick = () => {
            screen.sizes = undefined;
            saveScreen();
            place();
          };
        }
    }
  }
  const saveScreen = () => {
    const l = load<Layout | null>('lastLayout', null);
    if (l) {
      const i = l.screens.findIndex((s) => s.display === screen.display);
      if (i >= 0) l.screens[i] = screen;
      store('lastLayout', l);
    }
  };
  const mark = () => cells.forEach((c, i) => c.el.classList.toggle('active', i === active && multi()));
  function build() {
    const old = cells;
    const n = SPLITS[screen.split].cells.length;
    cells = Array.from({ length: n }, (_, i) => {
      const reuse = old[i];
      if (reuse) return reuse;
      const c: Cell = {
        el: h('div', { class: 'cell' }),
        head: h('div', { class: 'cell-head' }, h('div', { class: 'cell-info' }), h('div', { class: 'cell-bar' }), h('div', { class: 'cell-x' })),
        body: h('div', { class: 'cell-body' }),
        bar: null as unknown as HTMLElement,
        app: null,
        live: new Map(),
        pending: new Map(),
      };
      c.bar = c.head.querySelector('.cell-bar') as HTMLElement;
      c.el.append(c.body);
      c.el.addEventListener(
        'pointerdown',
        () => {
          const k = cells.indexOf(c);
          if (active !== k) {
            active = k;
            mark();
            announce();
          }
        },
        true,
      );
      grid.append(c.el);
      return c;
    });
    old.slice(n).forEach((c) => {
      c.live.forEach((l) => l.inst.destroy());
      c.el.remove();
      c.head.remove();
    });
    active = Math.min(active, n - 1);
    place();
    cells.forEach((c, i) => void show(c, screen.apps[i] ?? null));
  }
  build();
  if (cells[0]) (cells[0].el.closest('.ws') as HTMLElement).dataset.ready = '1';

  function openIn(a: AppId, refs: FileRef[], extra?: Record<string, unknown>, remote = true) {
    const has = cells.findIndex((c) => c.app === a);
    if (has < 0 && remote && desktop && refs.every((r) => r.path)) {
      let answered = false;
      const id = Math.random().toString(36);
      const off = bus.on('have', (m) => {
        if (m.id === id && !answered) {
          answered = true;
          off();
          desktop!
            .call(
              'open-in-app',
              a,
              refs.map((r) => r.path),
              extra,
            )
            .catch(fail('Could not open the file.'));
        }
      });
      bus.send('who-has', { app: a, id });
      setTimeout(() => {
        if (!answered) {
          answered = true;
          off();
          openIn(a, refs, extra, false);
        }
      }, 120);
      return;
    }
    const i = has >= 0 ? has : active,
      c = cells[i];
    if (solo >= 0 && solo !== i) {
      solo = i;
      place();
    }
    active = i;
    mark();
    const go = () => {
      const e = c.live.get(a);
      if (e) e.inst.open?.(refs, extra);
      else {
        const p = c.pending.get(a) ?? [];
        p.push([refs, extra]);
        c.pending.set(a, p);
      }
    };
    if (c.app !== a) {
      go();
      if (c.live.has(a)) {
        void show(c, a);
      } else void show(c, a);
    } else go();
  }
  bus.on('who-has', (m) => {
    if (apps().includes(m.app)) bus.send('have', { id: m.id });
  });
  setOpener((a, r, x) => openIn(a, r, x));
  desktop?.on('open-in-app', async (d) => {
    try {
      openIn(d.app, await Promise.all((d.files as string[]).map(refFromPath)), d, false);
    } catch (e) {
      fail('Could not open the file.')(e);
    }
  });
  const openAny = (refs: FileRef[]) => {
    if (!refs.length) return;
    const c = cells[active],
      a = c?.app;
    const k = refs[0].kind;
    const target = k === 'project' ? PROJECT_APP[ext(refs[0].name)] : a && appDef(a).accepts.includes(k) ? a : homeFor(k);
    openIn(target, refs);
  };
  host.addEventListener('dragover', (e) => e.preventDefault());
  host.addEventListener('drop', async (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    const i = cells.findIndex((c) => c.el.contains(e.target as Node));
    if (i >= 0) active = i;
    openAny(await dropRefs(e));
  });

  function toggleShelf(on = !shelfUi) {
    if (shelfUi) {
      shelfUi.destroy();
      body.querySelector('.shelf-w')?.remove();
      shelfUi = null;
    }
    if (on) {
      shelfUi = shelfPanel(
        (r) => openAny([r]),
        () => toggleShelf(false),
      );
      const w = h('div', { class: 'shelf-w' }, resizer(shelfUi.el, 'right', 180, 460), shelfUi.el);
      body.append(w);
    }
    shelfBtn.setAttribute('aria-pressed', String(!!shelfUi));
  }
  const applyLayout = async (l: Layout) => {
    const ds = await displays();
    l = fit(l, ds);
    if (!desktop || (ds.length === 1 && l.screens.length === 1)) {
      layout = l;
      store('lastLayout', l);
      screen = l.screens[0];
      solo = -1;
      const want = screen.apps;
      build();
      void want;
      return;
    }
    await launch(l);
  };
  async function layoutMenu() {
    const ds = await displays(),
      me = ds.find((d) => d.id === screen.display) ?? ds[0];
    const { splitsFor } = await import('./layout');
    menu(layoutBtn, [
      { head: true, label: ds.length > 1 ? 'Split this monitor' : 'Split this window' },
      ...splitsFor(me).map((s): MenuItem => ({
        label: SPLITS[s].name,
        checked: screen.split === s,
        run: () => {
          const n = SPLITS[s].cells.length,
            keep = cells.map((c) => c.app),
            rest = APPS.map((a) => a.id).filter((a) => !keep.includes(a));
          screen = { ...screen, split: s, sizes: undefined, apps: Array.from({ length: n }, (_, i) => keep[i] ?? rest.shift() ?? null) };
          solo = -1;
          saveScreen();
          build();
        },
      })),
      { sep: true, label: '' },
      { head: true, label: 'Switch to' },
      ...saved().map((l) => ({ label: l.name, icon: 'layout-dashboard', run: () => applyLayout(l) })),
      ...STARTERS.map((s) => ({ label: s.name, icon: s.icon, run: () => applyLayout(starter(s.id, ds)) })),
      { sep: true, label: '' },
      {
        label: 'Arrange apps and monitors',
        icon: 'monitor-cog',
        run: () => (desktop ? desktop.call('boot', 'arrange') : (location.search = '?role=boot&view=arrange')),
      },
    ]);
  }
  function mainMenu(at: HTMLElement) {
    const c = cells[active],
      a = c?.app,
      cmds = a ? (c.live.get(a)?.inst.commands?.() ?? []) : [];
    menu(at, [
      { label: 'Open files', icon: 'folder-open', key: `${modKey}+O`, run: open },
      { label: 'Find a command', icon: 'search', key: `${modKey}+K`, run: palette },
      { sep: true, label: '' },
      ...(a ? cmds.slice(0, 12).map((x): MenuItem => ({ label: x.label, key: x.key, run: x.run, checked: x.checked?.() })) : []),
      cmds.length ? { sep: true, label: '' } : null,
      isPhone ? null : { label: 'All tools', icon: 'layout-grid', run: () => (desktop ? desktop.call('boot') : (location.search = '')) },
      isPhone
        ? null
        : {
            label: 'Arrange apps and monitors',
            icon: 'monitor-cog',
            run: () => (desktop ? desktop.call('boot', 'arrange') : (location.search = '?role=boot&view=arrange')),
          },
      { label: 'Keyboard shortcuts', icon: 'keyboard', key: '?', run: () => shortcutsDialog(cmds, a ? appDef(a).name : '') },
      { label: 'Settings', icon: 'settings-2', key: `${modKey}+,`, run: () => openSettings() },
    ]);
  }
  const open = async () => {
    const c = cells[active];
    const f =
      c?.app === 'video-viewer'
        ? [{ name: 'Video and sound', extensions: [...FILTERS.video.extensions, ...FILTERS.audio.extensions] }, FILTERS.all]
        : c?.app === 'sound'
          ? [{ name: 'Sound and video', extensions: [...FILTERS.audio.extensions, ...FILTERS.video.extensions, 'ppsound'] }, FILTERS.all]
          : c?.app === 'film'
            ? [{ name: 'Media', extensions: [...FILTERS.media.extensions, 'ppfilm'] }, FILTERS.all]
            : [{ name: 'Pictures', extensions: [...FILTERS.pictures.extensions, 'ppphoto', 'ppart'] }, FILTERS.media, FILTERS.all];
    openAny(await pickFiles({ filters: f }));
  };
  function palette() {
    const c = cells[active],
      a = c?.app;
    const all: Command[] = [
      ...(a ? (c.live.get(a)?.inst.commands?.() ?? []) : []),
      ...APPS.map((x) => ({ id: 'go-' + x.id, label: `Open ${x.name}`, run: () => openIn(x.id, []) })),
      { id: 'open', label: 'Open files', run: open },
      { id: 'settings', label: 'Settings', run: () => openSettings() },
    ];
    const inp = h('input', { class: 'text', placeholder: 'Type what you want to do', 'aria-label': 'Find a command' }),
      list = h('div', { class: 'pal-list', role: 'listbox' });
    let hits = all,
      i = 0;
    const d = h('dialog', { class: 'dlg palette' }, inp, list) as HTMLDialogElement;
    const draw = () => {
      fill(
        list,
        hits.slice(0, 40).map((x, k) =>
          h(
            'button',
            {
              type: 'button',
              role: 'option',
              'aria-selected': String(k === i),
              onclick: () => {
                d.close();
                x.run();
              },
            },
            h('span', null, x.label),
            x.key && h('kbd', null, x.key),
          ),
        ),
        !hits.length && h('p', { class: 'dim pad' }, 'No command matches that.'),
      );
      list.children[i]?.scrollIntoView({ block: 'nearest' });
    };
    inp.oninput = () => {
      const w = inp.value.toLowerCase().split(/\s+/);
      hits = all.filter((x) => w.every((q) => x.label.toLowerCase().includes(q)));
      i = 0;
      draw();
    };
    d.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        i = clamp(i + (e.key === 'ArrowDown' ? 1 : -1), 0, Math.min(39, hits.length - 1));
        draw();
      }
      if (e.key === 'Enter' && hits[i]) {
        e.preventDefault();
        d.close();
        hits[i].run();
      }
    };
    d.onclose = () => d.remove();
    d.onclick = (e) => {
      if (e.target === d) d.close();
    };
    document.body.append(d);
    draw();
    d.showModal();
    inp.focus();
  }
  addEventListener('keydown', (e) => {
    const m = e.ctrlKey || e.metaKey;
    if (m && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      palette();
      return;
    }
    if (m && e.key === ',') {
      e.preventDefault();
      openSettings();
      return;
    }
    if (typing(e) && !(m && 'so'.includes(e.key.toLowerCase()))) return;
    if (document.querySelector('dialog[open]')) return;
    if (m && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      void open();
      return;
    }
    if (m && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleShelf();
      return;
    }
    if (e.key === 'F11') {
      e.preventDefault();
      void desktop?.call('window', 'fullscreen');
      return;
    }
    const c = cells[active],
      a = c?.app,
      inst = a ? c.live.get(a)?.inst : null;
    if (inst?.key?.(e)) {
      e.preventDefault();
      return;
    }
    if (e.key === '?') shortcutsDialog(inst?.commands?.() ?? [], a ? appDef(a).name : '');
  });
  addEventListener('keyup', (e) => {
    const c = cells[active],
      a = c?.app;
    if (a) c.live.get(a)?.inst.keyup?.(e);
  });
  addEventListener('resize', () => cells.forEach((c) => c.app && c.live.get(c.app)?.inst.resize?.()));
  if (isNative) {
    const { onBack, onOpened } = await import('../core/phone');
    void onOpened((r) => openAny([r]));
    onBack(() => {
      const top = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].pop();
      if (top) {
        top.close();
        return true;
      }
      const m = document.querySelector('.menu');
      if (m) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        m.remove();
        return true;
      }
      const c = cells[active];
      if (!c?.app) return false;
      void show(c, null);
      return true;
    });
  }
  await desktop?.call('hello', apps());
  (window as any).__pp = {
    openIn,
    cells: () => cells,
    setLayout: applyLayout,
    get screen() {
      return screen;
    },
  };
  void toast;
}
