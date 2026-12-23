import { Command } from '../core/apps';
import { btn, dialog, fill, h, icon, select, segmented, toast, toggle, fail } from '../core/ui';
import { codecList, desktop, load, store } from '../core/platform';
import { AUDIO_PRESETS, VIDEO_PRESETS } from '../core/formats';
import { picker } from './picker';

export interface Prefs {
  ui: 'compact' | 'normal' | 'large';
  metal: 'graphite' | 'gunmetal' | 'black';
  motion: boolean;
  wheel: 'zoom' | 'browse';
  hwPlay: boolean;
  mark: 'single-p' | 'double-p';
  labels: 'standard' | 'large';
}
export const prefs = (): Prefs => ({
  ui: 'normal',
  metal: 'graphite',
  motion: true,
  wheel: 'zoom',
  hwPlay: true,
  mark: 'single-p',
  labels: 'standard',
  ...load<Partial<Prefs>>('prefs', {}),
});
export function applyPrefs() {
  const p = prefs(),
    r = document.documentElement;
  r.dataset.ui = p.ui;
  r.dataset.metal = p.metal;
  r.dataset.motion = p.motion ? 'on' : 'off';
}
export const put = (p: Partial<Prefs>) => {
  store('prefs', { ...prefs(), ...p });
  applyPrefs();
};

export function openSettings(tab = 'layout') {
  const body = h('div', { class: 'set-body' }),
    nav = h('nav', { class: 'set-nav' });
  const tabs: [string, string, string][] = [
    ['layout', 'Layout', 'layout-dashboard'],
    ['look', 'Appearance', 'sun-moon'],
    ['formats', 'Formats', 'file-video'],
    ['about', 'About', 'info'],
  ];
  const d = dialog('Studio Settings', [h('div', { class: 'settings' }, nav, body)], { wide: true, cls: 'dlg-settings' });
  const go = (t: string) => {
    fill(
      nav,
      tabs.map(([id, n, i]) =>
        h('button', { type: 'button', class: 'pk-row', 'aria-current': id === t ? 'true' : undefined, onclick: () => go(id) }, icon(i), n),
      ),
    );
    if (t === 'layout') void picker(body, { embedded: true, onDone: d.close });
    if (t === 'look') {
      const p = prefs();
      fill(
        body,
        h(
          'div',
          { class: 'form' },
          field('Studio logo', logoChoice()),
          field(
            'Launcher labels',
            segmented(
              [
                { id: 'standard', label: 'Standard' },
                { id: 'large', label: 'Large' },
              ],
              () => prefs().labels,
              (v) => put({ labels: v }),
            ),
          ),
          field(
            'Text and control size',
            segmented(
              [
                { id: 'compact', label: 'Compact' },
                { id: 'normal', label: 'Normal' },
                { id: 'large', label: 'Large' },
              ],
              () => prefs().ui,
              (v) => put({ ui: v }),
            ),
          ),
          field(
            'Finish',
            segmented(
              [
                { id: 'graphite', label: 'Graphite' },
                { id: 'gunmetal', label: 'Gunmetal' },
                { id: 'black', label: 'Blackout' },
              ],
              () => prefs().metal,
              (v) => put({ metal: v }),
            ),
          ),
          toggle(
            'Animate panels and menus',
            () => prefs().motion,
            (v) => put({ motion: v }),
          ),
          field(
            'Mouse wheel in Image Viewer',
            select(
              'Mouse wheel',
              [
                { id: 'zoom', label: 'Zooms the picture' },
                { id: 'browse', label: 'Goes to the next picture' },
              ],
              p.wheel,
              (v) => put({ wheel: v as Prefs['wheel'] }),
            ),
          ),
          desktop && viewerField(),
        ),
      );
    }
    if (t === 'formats') {
      fill(body, h('p', { class: 'dim' }, 'Checking what this device can do.'));
      codecList()
        .then(({ encoders, decoders }) => {
          const has = new Set(encoders.map((e) => e.id)),
            table = (ps: typeof VIDEO_PRESETS | typeof AUDIO_PRESETS) =>
              h(
                'table',
                { class: 'tbl' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    ['Quality', 'Format', 'Good for', 'File'].map((x) => h('th', null, x)),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  (ps as any[])
                    .filter((p) => !desktop || has.has(p.needs))
                    .map((p: any) =>
                      h(
                        'tr',
                        null,
                        h('td', null, p.group),
                        h('td', null, p.name),
                        h('td', { class: 'dim' }, p.note),
                        h('td', { class: 'num' }, '.' + p.ext),
                      ),
                    ),
                ),
              );
          fill(
            body,
            desktop
              ? h(
                  'p',
                  { class: 'dim' },
                  `This copy of ProPixel can read ${decoders.length} formats and write ${encoders.length}. The ones below are ready to choose when you export.`,
                )
              : h(
                  'p',
                  { class: 'dim' },
                  'On phones and in the browser, ProPixel exports MP4 and WebM through the device. The full list below needs the desktop version.',
                ),
            h('h3', null, 'Video'),
            table(VIDEO_PRESETS),
            h('h3', null, 'Sound'),
            table(AUDIO_PRESETS),
            desktop &&
              h(
                'details',
                null,
                h('summary', null, 'Every format this copy can read'),
                h('p', { class: 'num codecs' }, decoders.map((x) => x.id).join('  ')),
              ),
          );
        })
        .catch(fail('Could not read the format list.'));
    }
    if (t === 'about')
      fill(
        body,
        h(
          'div',
          { class: 'form' },
          h('p', null, 'ProPixel Studio is open source under the MIT licence.'),
          h(
            'p',
            { class: 'dim' },
            'It uses FFmpeg (GPL) for video and sound formats, LibRaw for camera RAW files, Paper.js for vector drawing, Lucide icons, and the Selawik, Barlow and B612 typefaces.',
          ),
          h(
            'p',
            { class: 'dim' },
            'Dolby, Dolby Atmos and the double-D symbol are trademarks of Dolby Laboratories. ProPixel Studio is not licensed or certified by Dolby.',
          ),
          btn(
            'Open the project page',
            () =>
              desktop
                ? desktop.call('external', 'https://github.com/Mr-Joseph-Hayes/ProPixel-Studio')
                : window.open('https://github.com/Mr-Joseph-Hayes/ProPixel-Studio'),
            { icon: 'external-link' },
          ),
        ),
      );
  };
  go(tab);
}
const logoChoice = () => {
  const e = h('div', { class: 'row', role: 'radiogroup', 'aria-label': 'Studio logo' });
  const draw = () =>
    fill(
      e,
      (['single-p', 'double-p'] as const).map((m) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            class: 'choice',
            'aria-checked': String(prefs().mark === m),
            onclick: () => {
              put({ mark: m });
              draw();
            },
          },
          h('img', { src: `./brand/${m}-horizontal-silver.svg`, alt: '' }),
          m === 'single-p' ? 'Single P' : 'Double P',
        ),
      ),
    );
  draw();
  return e;
};
const field = (l: string, c: Node) => h('div', { class: 'field' }, h('span', null, l), c);
export function shortcutsDialog(cmds: Command[], name: string) {
  const k = cmds.filter((c) => c.key);
  dialog('Keyboard shortcuts', [
    k.length ? h('h3', null, name) : null,
    h(
      'div',
      { class: 'keys' },
      k.map((c) => h('div', null, h('span', null, c.label), h('kbd', null, c.key!))),
    ),
    h('h3', null, 'Everywhere'),
    h(
      'div',
      { class: 'keys' },
      [
        ['Find a command', 'Ctrl+K'],
        ['Open files', 'Ctrl+O'],
        ['Shelf', 'Ctrl+B'],
        ['Settings', 'Ctrl+,'],
        ['Full screen', 'F11'],
        ['Reset a slider', 'Double-click'],
        ['Fine slider steps', 'Shift+drag'],
      ].map(([a, b]) => h('div', null, h('span', null, a), h('kbd', null, b))),
    ),
  ]);
}

/** Puts ProPixel in the list of programs that can open pictures, video and sound. */
function viewerField(): HTMLElement {
  const call = (on: boolean) =>
    desktop!
      .call('default-viewer', on)
      .then((r: string) => {
        if (!on) toast('ProPixel Studio was removed from the list of programs that open files.', { kind: 'ok' });
        else if (r === 'settings')
          toast('In the Windows settings that just opened, choose ProPixel Studio for photos, video and music.', { ms: 12000 });
        else if (r === 'done') toast('ProPixel Studio now opens your pictures, video and sound.', { kind: 'ok' });
        else
          toast(
            desktop!.platform === 'darwin'
              ? 'In Finder, select a file, press Command+I, choose ProPixel Studio under Open with, then Change All.'
              : 'Right-click a file, choose Open With, then pick ProPixel Studio.',
            { ms: 9000 },
          );
      })
      .catch(fail('Could not change which program opens your files.'));
  return field(
    'Open files with ProPixel',
    h(
      'div',
      { class: 'row' },
      btn('Make it my viewer', () => call(true)),
      desktop!.platform !== 'darwin' && btn('Undo', () => call(false)),
    ),
  );
}
