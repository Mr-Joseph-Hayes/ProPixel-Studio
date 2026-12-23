import { APPS, AppId } from '../core/apps';
import { art, wordmark } from '../core/icons';
import { desktop, isPhone, onSetting } from '../core/platform';
import { btn, fail, fill, h, icon, menu, typing } from '../core/ui';
import { Display, displays, fit, lastLayout, Layout, launch, saved, SPLITS, starter, STARTERS } from './layout';
import { licensedMarks } from './marks';
import { picker } from './picker';
import { openSettings, prefs, put } from './settings';

/** The launcher grid from the design brief: logo, reflection line, then eight tools in reading order. Fills its parent. */
export function toolGrid(onTool: (id: AppId) => void, onSettings: () => void, foot?: Node): HTMLElement {
  const logo = h('img', { class: 'ln-logo', alt: 'ProPixel Studio', draggable: 'false' });
  const tools = [
    ...APPS.map((a) => ({ name: a.name, art: a.art, run: () => onTool(a.id) })),
    { name: 'Studio Settings', art: 'studio-settings', run: onSettings },
  ].map((t, i) =>
    h(
      'button',
      { type: 'button', class: 'tool', 'aria-keyshortcuts': String(i + 1), onclick: t.run },
      h('span', { class: 'tool-art' }, art(t.art)),
      h('span', { class: 'tool-label' }, t.name),
    ),
  );
  const grid = h('section', { class: 'ln-grid', 'aria-label': 'Studio tools' }, tools);
  const el = h('div', { class: 'launcher' }, h('main', { class: 'ln-stage' }, h('h1', { style: { display: 'contents' } }, logo), grid, foot));
  const sync = () => {
    const src = wordmark();
    if (logo.getAttribute('src') !== src) logo.setAttribute('src', src);
    el.classList.toggle('large', prefs().labels === 'large');
  };
  sync();
  onSetting('prefs', sync);

  const move = (key: string) => {
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const at = tools.indexOf(document.activeElement as HTMLButtonElement);
    if (key === 'Home' || (at < 0 && key !== 'End')) return 0;
    if (key === 'End') return tools.length - 1;
    if (key === 'ArrowLeft') return at % cols ? at - 1 : at;
    if (key === 'ArrowRight') return at % cols < cols - 1 ? Math.min(at + 1, tools.length - 1) : at;
    if (key === 'ArrowUp') return at >= cols ? at - cols : at;
    return at + cols < tools.length ? at + cols : at;
  };
  // Shortcuts belong to the launcher only while it is what the person is looking at.
  const onKey = (e: KeyboardEvent) => {
    if (!el.isConnected) {
      removeEventListener('keydown', onKey);
      return;
    }
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || typing(e) || document.querySelector('dialog[open], .menu') || !el.offsetParent)
      return;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !el.contains(focused)) return;
    const k = e.key.toLowerCase();
    if (/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key)) tools[move(e.key)].focus();
    else if (e.repeat) return;
    else if (k === 'l') put({ labels: prefs().labels === 'large' ? 'standard' : 'large' });
    else if (k === 'm') put({ mark: prefs().mark === 'single-p' ? 'double-p' : 'single-p' });
    else if (k === 'f')
      void (desktop
        ? desktop.call('window', 'fullscreen')
        : document.fullscreenElement
          ? document.exitFullscreen()
          : document.documentElement.requestFullscreen().catch(() => {}));
    else if (/^[1-8]$/.test(k)) tools[Number(k) - 1].click();
    else return;
    e.preventDefault();
    sync();
  };
  addEventListener('keydown', onKey);
  return el;
}

/** A thumbnail of the connected monitors, with the ones a layout uses filled in. */
function miniMap(l: Layout, ds: Display[]): HTMLElement {
  const x0 = Math.min(...ds.map((d) => d.bounds.x)),
    y0 = Math.min(...ds.map((d) => d.bounds.y));
  const w = Math.max(...ds.map((d) => d.bounds.x + d.bounds.width)) - x0,
    t = Math.max(...ds.map((d) => d.bounds.y + d.bounds.height)) - y0;
  const k = Math.min(62 / w, 22 / t);
  const boxes = ds.flatMap((d) => {
    const s = l.screens.find((q) => q.display === d.id);
    return SPLITS[s?.split ?? 'one'].cells.map((c, i) =>
      h('i', {
        class: s?.apps[i] ? 'on' : '',
        style: {
          left: (d.bounds.x - x0 + c[0] * d.bounds.width) * k + 'px',
          top: (d.bounds.y - y0 + c[1] * d.bounds.height) * k + 'px',
          width: c[2] * d.bounds.width * k - 1 + 'px',
          height: c[3] * d.bounds.height * k - 1 + 'px',
        },
      }),
    );
  });
  return h('span', { class: 'mini', 'aria-hidden': 'true', style: { width: w * k + 'px', height: t * k + 'px' } }, boxes);
}

/** The screen that opens ProPixel Studio. Pick one tool, start a whole layout, or arrange apps over the monitors. */
export async function launcher(host: HTMLElement, q: URLSearchParams) {
  let ds = await displays();
  let layout = fit(lastLayout() ?? starter('photo', ds), ds);
  const foot = h('footer', { class: 'ln-foot' });

  const openTool = async (id: AppId) => {
    if (desktop && q.get('ws')) {
      await desktop.call('open-in-app', id, []);
      await desktop.call('window', 'close');
      return;
    }
    const x = screenX + outerWidth / 2,
      y = screenY + outerHeight / 2;
    const here = ds.find(({ bounds: b }) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) ?? ds.find((d) => d.primary) ?? ds[0];
    await launch({ id: 'tool', name: layout.name, screens: [{ display: here.id, split: 'one', apps: [id] }] }, false);
  };
  const drawFoot = () => {
    const pick = (l: Layout) => {
      layout = fit(structuredClone(l), ds);
      drawFoot();
    };
    const name = h(
      'button',
      {
        type: 'button',
        class: 'btn ln-lay',
        'aria-label': `Layout: ${layout.name}. Choose another.`,
        onclick: () =>
          menu(name, [
            ...saved().map((l) => ({ label: l.name, icon: 'layout-dashboard', run: () => pick(l) })),
            ...(saved().length ? [{ sep: true, label: '' }] : []),
            ...STARTERS.map((s) => ({ label: s.name, icon: s.icon, run: () => pick(starter(s.id, ds)) })),
          ]),
      },
      miniMap(layout, ds),
      layout.name,
      icon('chevron-down'),
    );
    fill(
      foot,
      name,
      btn('Start layout', () => void launch(layout).catch(fail('Could not start the layout.')), { kind: 'solid' }),
      btn(ds.length > 1 ? 'Arrange monitors' : 'Arrange apps', () => show('arrange'), { icon: 'monitor-cog' }),
      licensedMarks(),
    );
  };
  const show = (view: string) => {
    ds.length && drawFoot();
    if (view === 'arrange') {
      void picker(host, {
        onBack: () => {
          layout = fit(lastLayout() ?? layout, ds);
          show('tools');
        },
      });
      return;
    }
    host.replaceChildren(
      h('div', { class: 'ln-drag' }),
      toolGrid(
        (id) => void openTool(id).catch(fail('Could not open it.')),
        () => openSettings('look'),
        isPhone ? undefined : foot,
      ),
    );
  };
  show(q.get('view') ?? 'tools');
  desktop?.on('boot-view', (v) => show((v as string) || 'tools'));
  desktop?.on('displays-changed', async () => {
    ds = await displays();
    layout = fit(layout, ds);
    drawFoot();
  });
}
