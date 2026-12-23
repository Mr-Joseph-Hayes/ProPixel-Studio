import { h } from '../core/ui';
/**
 * Certification marks that need a licence, such as Dolby's, are not part of ProPixel.
 * When you hold a licence, put the artwork in `public/licensed/` and list it in `marks.json`:
 * [{ "file": "dolby-atmos.svg", "name": "Dolby Atmos", "where": ["boot", "export"] }]
 */
interface Mark {
  file: string;
  name: string;
  where: string[];
}
let marks: Promise<Mark[]> | null = null;
const list = () =>
  (marks ??= fetch('./licensed/marks.json')
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => []));
export function licensedMarks(where = 'boot'): HTMLElement {
  const e = h('div', { class: 'marks' });
  list().then((l: Mark[]) =>
    l.filter((m) => m.where.includes(where)).forEach((m) => e.append(h('img', { src: './licensed/' + m.file, alt: m.name }))),
  );
  return e;
}
