import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-semi-condensed/500.css';
import '@fontsource/barlow-semi-condensed/600.css';
import '@fontsource/b612-mono/400.css';
import './theme.css';
import { initTips } from './core/ui';
import { codecList, desktop, isPhone, onSetting } from './core/platform';
import { applyPrefs } from './shell/settings';

applyPrefs();
onSetting('prefs', applyPrefs);
initTips();
const q = new URLSearchParams(location.search),
  root = document.getElementById('app')!,
  role = q.get('role') ?? (isPhone ? 'workspace' : 'boot');
document.documentElement.dataset.role = role;
if (desktop) document.documentElement.dataset.os = desktop.platform;
if (isPhone) document.documentElement.dataset.phone = '1';
if (desktop) setTimeout(() => void codecList(), 3000); // Ready before an export panel asks
addEventListener('contextmenu', (e) => {
  if (!(e.target as HTMLElement).closest('input,textarea')) e.preventDefault();
});
// The wheel moves a toolbar sideways when it has more buttons than room.
addEventListener(
  'wheel',
  (e) => {
    const b = (e.target as Element).closest?.('.app-bar');
    if (b && !e.deltaX && b.scrollWidth > b.clientWidth) b.scrollLeft += e.deltaY;
  },
  { passive: true },
);
// Not awaited at the top level: Safari can wait forever when a screen shares code with this file.
async function start() {
  if (role === 'boot') {
    const { launcher } = await import('./shell/launcher');
    await launcher(root, q);
    void desktop?.call('hello', []);
  } else if (role === 'show') {
    const { output } = await import('./shell/output');
    output(root, q);
    void desktop?.call('hello', []);
  } else {
    const { workspace } = await import('./shell/workspace');
    await workspace(root, q);
  }
}
start().catch((e) => {
  console.error('Start failed', e?.message, e?.stack);
  if (!root.childElementCount) root.textContent = 'ProPixel Studio could not start. ' + (e?.message ?? e);
});
