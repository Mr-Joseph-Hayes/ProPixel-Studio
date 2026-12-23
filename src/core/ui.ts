import { icon } from './icons';
type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, any>;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...kids: Child[]): HTMLElementTagNameMap[K];
export function h(tag: string, props?: Props | null, ...kids: Child[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [a, b] of Object.entries(v)) a.startsWith('--') ? e.style.setProperty(a, String(b)) : ((e.style as any)[a] = b);
    } else if (k in e && k !== 'list' && !k.startsWith('aria') && typeof v !== 'string') (e as any)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  add(e, kids);
  return e;
}
export function add(e: Node, kids: Child[]) {
  for (const c of kids) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) add(e, c);
    else e.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export function fill(e: Element, ...kids: Child[]) {
  e.replaceChildren();
  add(e, kids);
  return e;
}
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export { icon };

export function btn(
  label: string,
  onClick: (e: MouseEvent) => void,
  o: { icon?: string; kind?: 'solid' | 'plain' | 'danger'; title?: string; key?: string; cls?: string; iconOnly?: boolean } = {},
): HTMLButtonElement {
  const t = o.title ?? (o.iconOnly ? label : '');
  const e = h(
    'button',
    {
      type: 'button',
      class: `btn ${o.kind ?? ''} ${o.iconOnly ? 'icon-only' : ''} ${o.cls ?? ''}`,
      'data-tip': t ? t + (o.key ? `  ${o.key}` : '') : undefined,
      'aria-label': o.iconOnly ? label : undefined,
      onclick: onClick,
    },
    o.icon && icon(o.icon),
    !o.iconOnly && h('span', null, label),
  );
  return e;
}
export function toggle(label: string, get: () => boolean, set: (v: boolean) => void): HTMLElement {
  const b = h('button', {
    type: 'button',
    role: 'switch',
    class: 'switch',
    'aria-label': label,
    onclick: () => {
      set(!get());
      sync();
    },
  });
  const sync = () => b.setAttribute('aria-checked', String(get()));
  sync();
  const row = h('label', { class: 'row-toggle' }, h('span', null, label), b);
  (row as any).sync = sync;
  return row;
}
export function segmented<T extends string>(
  items: { id: T; label: string; icon?: string }[],
  get: () => T,
  set: (v: T) => void,
  cls = '',
): HTMLElement & { sync(): void } {
  const e = h('div', { class: 'seg ' + cls, role: 'radiogroup' }) as unknown as HTMLElement & { sync(): void };
  const bs = items.map((i) => {
    const b = h(
      'button',
      {
        type: 'button',
        role: 'radio',
        'data-tip': i.icon ? i.label : undefined,
        'aria-label': i.label,
        onclick: () => {
          set(i.id);
          e.sync();
        },
      },
      i.icon ? icon(i.icon) : i.label,
    );
    e.append(b);
    return [i.id, b] as const;
  });
  e.sync = () => bs.forEach(([id, b]) => b.setAttribute('aria-checked', String(id === get())));
  e.sync();
  return e;
}
export function select(
  label: string,
  options: { id: string; label: string; group?: string }[],
  value: string,
  set: (v: string) => void,
): HTMLSelectElement {
  const s = h('select', { class: 'select', 'aria-label': label, onchange: () => set(s.value) }) as HTMLSelectElement;
  const groups = new Map<string, HTMLElement>();
  for (const o of options) {
    const op = h('option', { value: o.id }, o.label);
    if (o.group) {
      let g = groups.get(o.group);
      if (!g) {
        g = document.createElement('optgroup');
        g.setAttribute('label', o.group);
        groups.set(o.group, g);
        s.append(g);
      }
      g.append(op);
    } else s.append(op);
  }
  s.value = value;
  return s;
}

export interface SliderOpts {
  min: number;
  max: number;
  step?: number;
  value: number;
  def?: number;
  track?: string;
  unit?: string;
  fmt?: (v: number) => string;
  onInput: (v: number) => void;
  onCommit?: (v: number) => void;
}
export type SliderEl = HTMLElement & { set(v: number): void; value: number };
/** Drag anywhere on the row, hold Shift for fine steps, double-click to reset, or type a number. */
export function slider(label: string, o: SliderOpts): SliderEl {
  const step = o.step ?? 1,
    def = o.def ?? 0,
    dec = step < 1 ? (step < 0.1 ? 2 : 1) : 0;
  let v = o.value,
    x0 = 0,
    v0 = 0,
    moved = false;
  const num = h('input', { class: 'sl-num', type: 'text', inputmode: 'decimal', 'aria-label': label + ' value', spellcheck: 'false' }),
    fillEl = h('i', { class: 'sl-fill' }),
    knob = h('i', { class: 'sl-knob' });
  const rail = h(
    'div',
    { class: 'sl-rail', role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': o.min, 'aria-valuemax': o.max },
    h('div', { class: 'sl-track', style: o.track ? { background: o.track } : {} }),
    fillEl,
    knob,
  );
  const e = h('div', { class: 'sl' }, h('span', { class: 'sl-label', 'data-tip': 'Double-click to reset' }, label), num, rail) as unknown as SliderEl;
  const pct = (x: number) => ((x - o.min) / (o.max - o.min)) * 100;
  const paint = () => {
    const p = pct(v),
      z = pct(clamp(o.min < 0 ? def : o.min, o.min, o.max));
    knob.style.left = p + '%';
    if (!o.track) {
      fillEl.style.left = Math.min(p, z) + '%';
      fillEl.style.width = Math.abs(p - z) + '%';
    }
    if (document.activeElement !== num) num.value = o.fmt ? o.fmt(v) : (o.min < 0 && v > 0 ? '+' : '') + v.toFixed(dec) + (o.unit ?? '');
    rail.setAttribute('aria-valuenow', String(v));
    e.classList.toggle('changed', Math.abs(v - def) > 1e-6);
  };
  const put = (n: number, commit = false) => {
    n = clamp(Math.round(n / step) * step, o.min, o.max);
    n = Number(n.toFixed(4));
    if (n !== v) {
      v = n;
      paint();
      o.onInput(v);
    }
    if (commit) o.onCommit?.(v);
  };
  rail.onpointerdown = (ev) => {
    if (ev.button) return;
    rail.setPointerCapture(ev.pointerId);
    rail.focus();
    const r = rail.getBoundingClientRect();
    x0 = ev.clientX;
    moved = false;
    const kx = r.left + (r.width * pct(v)) / 100;
    if (Math.abs(ev.clientX - kx) > 10) put(o.min + ((ev.clientX - r.left) / r.width) * (o.max - o.min));
    v0 = v;
    e.classList.add('drag');
  };
  rail.onpointermove = (ev) => {
    if (!rail.hasPointerCapture(ev.pointerId)) return;
    const w = rail.getBoundingClientRect().width;
    moved = true;
    put(v0 + ((ev.clientX - x0) / w) * (o.max - o.min) * (ev.shiftKey ? 0.2 : 1));
  };
  rail.onpointerup = rail.onpointercancel = () => {
    e.classList.remove('drag');
    o.onCommit?.(v);
    void moved;
  };
  e.ondblclick = (ev) => {
    if (ev.target !== num) put(def, true);
  };
  rail.onkeydown = (ev) => {
    const k = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[ev.key];
    if (k) {
      ev.preventDefault();
      ev.stopPropagation();
      put(v + k * step * (ev.shiftKey ? 10 : 1), true);
    }
    if (ev.key === 'Home') put(def, true);
  };
  num.onfocus = () => {
    num.value = String(v);
    num.select();
  };
  num.onblur = () => paint();
  num.onkeydown = (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter') {
      const n = parseFloat(num.value.replace(',', '.'));
      if (!isNaN(n)) put(n, true);
      num.blur();
    }
    if (ev.key === 'Escape') num.blur();
  };
  e.set = (n) => {
    v = n;
    paint();
  };
  Object.defineProperty(e, 'value', { get: () => v });
  paint();
  return e;
}

const openSections = new Map<string, boolean>();
export function section(title: string, body: Child[], o: { open?: boolean; id?: string; actions?: Child[]; cls?: string } = {}): HTMLElement {
  const id = o.id ?? title,
    open = openSections.get(id) ?? o.open ?? true;
  const d = h(
    'section',
    { class: 'sec ' + (o.cls ?? '') + (open ? ' open' : '') },
    h(
      'header',
      null,
      h(
        'button',
        {
          type: 'button',
          class: 'sec-h',
          'aria-expanded': String(open),
          onclick: (ev: MouseEvent) => {
            const on = d.classList.toggle('open');
            openSections.set(id, on);
            (ev.currentTarget as HTMLElement).setAttribute('aria-expanded', String(on));
          },
        },
        icon('chevron-right'),
        title,
      ),
      o.actions && h('div', { class: 'sec-a' }, o.actions),
    ),
    h('div', { class: 'sec-b' }, body),
  );
  return d;
}

export interface MenuItem {
  label: string;
  icon?: string;
  key?: string;
  run?: () => void;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  sep?: boolean;
  head?: boolean;
  sub?: MenuItem[];
}
let openMenu: (() => void) | null = null;
export function menu(at: { x: number; y: number } | HTMLElement, items: (MenuItem | false | null | undefined)[]) {
  openMenu?.();
  const list = items.filter(Boolean) as MenuItem[],
    prev = document.activeElement as HTMLElement | null;
  const build = (its: MenuItem[]): HTMLElement =>
    h(
      'div',
      { class: 'menu', role: 'menu' },
      its.map((i) =>
        i.sep
          ? h('hr')
          : i.head
            ? h('div', { class: 'menu-head' }, i.label)
            : (() => {
                const b = h(
                  'button',
                  {
                    type: 'button',
                    role: i.checked === undefined ? 'menuitem' : 'menuitemcheckbox',
                    'aria-checked': i.checked === undefined ? undefined : String(i.checked),
                    disabled: !!i.disabled,
                    class: i.danger ? 'danger' : '',
                    onclick: () => {
                      if (i.sub) return;
                      close();
                      i.run?.();
                    },
                  },
                  i.checked !== undefined ? icon(i.checked ? 'check' : 'blank') : i.icon ? icon(i.icon) : icon('blank'),
                  h('span', null, i.label),
                  i.key && h('kbd', null, i.key),
                  i.sub && icon('chevron-right'),
                );
                if (i.sub) {
                  const w = h('div', { class: 'menu-sub' }, b, build(i.sub));
                  return w;
                }
                return b;
              })(),
      ),
    );
  const m = build(list);
  document.body.append(m);
  const r = at instanceof HTMLElement ? at.getBoundingClientRect() : null;
  let x = r ? r.left : (at as any).x,
    y = r ? r.bottom + 4 : (at as any).y;
  const mr = m.getBoundingClientRect();
  x = clamp(x, 6, innerWidth - mr.width - 6);
  if (y + mr.height > innerHeight - 6) y = Math.max(6, r ? r.top - mr.height - 4 : innerHeight - mr.height - 6);
  m.style.left = x + 'px';
  m.style.top = y + 'px';
  if (x + mr.width * 2 > innerWidth) m.classList.add('flip');
  const out = (e: Event) => {
    if (!m.contains(e.target as Node)) close();
  };
  const key = (e: KeyboardEvent) => {
    const f = [...m.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],
      i = f.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown') f[(i + 1) % f.length]?.focus();
    else if (e.key === 'ArrowUp') f[(i - 1 + f.length) % f.length]?.focus();
    else if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Tab') return;
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const close = () => {
    m.remove();
    removeEventListener('pointerdown', out, true);
    removeEventListener('keydown', key, true);
    removeEventListener('blur', close);
    openMenu = null;
    prev?.focus?.({ preventScroll: true });
  };
  setTimeout(() => {
    addEventListener('pointerdown', out, true);
    addEventListener('keydown', key, true);
    addEventListener('blur', close);
  });
  openMenu = close;
  m.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
}

let toastBox: HTMLElement | null = null;
export function toast(text: string, o: { kind?: 'ok' | 'bad' | ''; action?: { label: string; run: () => void }; ms?: number } = {}) {
  toastBox ??= document.body.appendChild(h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }));
  const t = h(
    'div',
    { class: 'toast ' + (o.kind ?? '') },
    h('span', null, text),
    o.action &&
      h(
        'button',
        {
          type: 'button',
          class: 'btn',
          onclick: () => {
            o.action!.run();
            t.remove();
          },
        },
        o.action.label,
      ),
  );
  toastBox.append(t);
  setTimeout(() => t.remove(), o.ms ?? (o.action ? 8000 : 4000));
}
export const fail = (what: string) => (e: unknown) => {
  if ((e as Error)?.name === 'AbortError') return;
  console.error(e);
  toast(`${what} ${(e as Error)?.message ?? e}`, { kind: 'bad', ms: 8000 });
};

export function dialog(
  title: string,
  body: Child[],
  o: { wide?: boolean; cls?: string; actions?: (close: () => void) => Child[]; onClose?: () => void } = {},
): { close(): void; el: HTMLDialogElement } {
  const d = h('dialog', { class: `dlg ${o.wide ? 'wide' : ''} ${o.cls ?? ''}` }) as HTMLDialogElement;
  const close = () => {
    if (d.open) d.close();
  };
  add(d, [
    h('header', null, h('h2', null, title), btn('Close', close, { icon: 'x', iconOnly: true })),
    h('div', { class: 'dlg-b' }, body),
    o.actions && h('footer', null, o.actions(close)),
  ]);
  d.addEventListener('close', () => {
    d.remove();
    o.onClose?.();
  });
  d.addEventListener('keydown', (e) => e.stopPropagation());
  let down: EventTarget | null = null;
  d.addEventListener('pointerdown', (e) => (down = e.target));
  d.addEventListener('click', (e) => {
    if (e.target === d && down === d) close();
  });
  document.body.append(d);
  ((d.autofocus = true), d.showModal());
  return { close, el: d };
}
export function ask(title: string, text: string, yes: string, danger = false): Promise<boolean> {
  return new Promise((res) => {
    let r = false;
    dialog(title, [h('p', null, text)], {
      actions: (c) => [
        btn('Cancel', c),
        btn(
          yes,
          () => {
            r = true;
            c();
          },
          { kind: danger ? 'danger' : 'solid' },
        ),
      ],
      onClose: () => res(r),
    });
  });
}
export function prompt(title: string, value: string, yes = 'Save'): Promise<string | null> {
  return new Promise((res) => {
    let r: string | null = null;
    const i = h('input', { class: 'text', value, 'aria-label': title });
    const ok = (c: () => void) => {
      if (!i.value.trim()) return;
      r = i.value.trim();
      c();
    };
    const d = dialog(title, [i], { actions: (c) => [btn('Cancel', c), btn(yes, () => ok(c), { kind: 'solid' })], onClose: () => res(r) });
    i.onkeydown = (e) => {
      if (e.key === 'Enter') ok(d.close);
    };
    i.focus();
    i.select();
  });
}
/** A task with progress and a Stop button. */
export function progress(title: string): { set(p: number, note?: string): void; done(): void; signal: AbortSignal } {
  const ac = new AbortController(),
    bar = h('i'),
    note = h('span', { class: 'num' }, '0%');
  const box = h(
    'div',
    { class: 'job', role: 'status' },
    h('b', null, title),
    note,
    h('div', { class: 'bar' }, bar),
    btn(
      'Stop',
      () => {
        ac.abort();
        box.remove();
      },
      { cls: 'small' },
    ),
  );
  let host = document.querySelector('.jobs');
  if (!host) {
    host = h('div', { class: 'jobs' });
    document.body.append(host);
  }
  host.append(box);
  return {
    set: (p, n) => {
      bar.style.width = clamp(p, 0, 1) * 100 + '%';
      note.textContent = n ?? Math.round(clamp(p, 0, 1) * 100) + '%';
    },
    done: () => box.remove(),
    signal: ac.signal,
  };
}

export const time = (s: number, frames?: number) => {
  s = Math.max(0, s || 0);
  const H = Math.floor(s / 3600),
    M = Math.floor((s % 3600) / 60),
    S = Math.floor(s % 60),
    z = (n: number) => String(n).padStart(2, '0');
  return (H ? H + ':' + z(M) : M) + ':' + z(S) + (frames ? ':' + z(Math.min(Math.round(frames) - 1, Math.floor((s % 1) * frames + 1e-4))) : '');
};
export const bytes = (n: number) =>
  n < 1e3 ? n + ' B' : n < 1e6 ? (n / 1e3).toFixed(0) + ' KB' : n < 1e9 ? (n / 1e6).toFixed(1) + ' MB' : (n / 1e9).toFixed(2) + ' GB';
/** Runs a callback at most once per frame. */
export function frame(fn: () => void): () => void {
  let q = 0;
  return () => {
    if (!q)
      q = requestAnimationFrame(() => {
        q = 0;
        fn();
      });
  };
}
export function debounce(fn: () => void, ms: number) {
  let t = 0;
  return () => {
    clearTimeout(t);
    t = window.setTimeout(fn, ms);
  };
}
export const typing = (e: Event) => {
  const t = e.target as HTMLElement;
  return !!t?.closest?.('input,textarea,select,[contenteditable="true"],[contenteditable="plaintext-only"]');
};

let tip: HTMLElement | null = null,
  tipT = 0;
export function initTips() {
  addEventListener('pointerover', (e) => {
    const t = (e.target as HTMLElement).closest?.<HTMLElement>('[data-tip]');
    clearTimeout(tipT);
    tip?.remove();
    tip = null;
    if (!t || e.pointerType === 'touch') return;
    tipT = window.setTimeout(() => {
      if (!t.isConnected) return;
      tip = h('div', { class: 'tip', role: 'tooltip' }, t.dataset.tip);
      document.body.append(tip);
      const r = t.getBoundingClientRect(),
        w = tip.getBoundingClientRect();
      tip.style.left = clamp(r.left + r.width / 2 - w.width / 2, 6, innerWidth - w.width - 6) + 'px';
      tip.style.top = (r.bottom + w.height + 10 > innerHeight ? r.top - w.height - 7 : r.bottom + 7) + 'px';
    }, 450);
  });
  addEventListener(
    'pointerdown',
    () => {
      clearTimeout(tipT);
      tip?.remove();
      tip = null;
    },
    true,
  );
}
/** Draggable divider that resizes the panel next to it. */
export function resizer(target: HTMLElement, side: 'left' | 'right' | 'top', min: number, max: number, done?: () => void): HTMLElement {
  const r = h('div', { class: 'resizer ' + side, role: 'separator' });
  r.onpointerdown = (e) => {
    r.setPointerCapture(e.pointerId);
    const s = side === 'top' ? target.offsetHeight : target.offsetWidth,
      p = side === 'top' ? e.clientY : e.clientX;
    r.onpointermove = (m) => {
      const d = (side === 'top' ? m.clientY : m.clientX) - p,
        v = clamp(s + (side === 'left' ? d : -d), min, max) + 'px';
      if (side === 'top') target.style.height = v;
      else target.style.width = v;
      done?.();
    };
    r.onpointerup = () => {
      r.onpointermove = null;
    };
  };
  return r;
}
