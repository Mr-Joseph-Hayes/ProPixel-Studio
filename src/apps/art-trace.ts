/** Turns a picture into flat shapes: picks the main colours, then walks the outline of every area. */
export interface Traced {
  color: string;
  loops: [number, number][][];
  area: number;
  solid: boolean;
}

export function trace(img: ImageData, colours: number, speck: number): Traced[] {
  const { width: w, height: h, data } = img;
  const palette = pickColours(data, colours);
  let map: Uint8Array = new Uint8Array(w * h);
  for (let i = 0; i < map.length; i++) map[i] = data[i * 4 + 3] < 128 ? 255 : nearest(palette, data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  const solid = !map.includes(255);
  map = merge(smooth(map, w, h), w, h, speck);
  const out: Traced[] = [];
  palette.forEach((c, k) => {
    const loops = outline(map, w, h, k).filter((l) => Math.abs(area(l)) >= 2);
    if (loops.length)
      out.push({
        color: '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''),
        loops,
        area: loops.reduce((s, l) => s + Math.abs(area(l)), 0),
        solid,
      });
  });
  return out.sort((a, b) => b.area - a.area);
}

const nearest = (p: number[][], r: number, g: number, b: number) => {
  let best = 0,
    bd = Infinity;
  for (let i = 0; i < p.length; i++) {
    const d = (p[i][0] - r) ** 2 * 0.6 + (p[i][1] - g) ** 2 + (p[i][2] - b) ** 2 * 0.5;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
};

/** k-means over a sample of the pixels, started from well-separated colours so the result does not depend on chance. */
function pickColours(d: Uint8ClampedArray, k: number): number[][] {
  const px: number[][] = [],
    step = Math.max(1, Math.floor(d.length / 4 / 6000));
  for (let i = 0; i < d.length; i += 4 * step) if (d[i + 3] >= 128) px.push([d[i], d[i + 1], d[i + 2]]);
  if (!px.length) return [[0, 0, 0]];
  const dist = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const mean = px.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]).map((v) => v / px.length);
  let c = [px.reduce((a, b) => (dist(b, mean) > dist(a, mean) ? b : a))];
  while (c.length < k) {
    const far = px.reduce((a, b) => (Math.min(...c.map((q) => dist(q, b))) > Math.min(...c.map((q) => dist(q, a))) ? b : a));
    if (Math.min(...c.map((q) => dist(q, far))) < 60) break;
    c.push(far);
  }
  for (let n = 0; n < 12; n++) {
    const sum = c.map(() => [0, 0, 0, 0]);
    for (const p of px) {
      const s = sum[nearest(c, p[0], p[1], p[2])];
      s[0] += p[0];
      s[1] += p[1];
      s[2] += p[2];
      s[3]++;
    }
    c = c.map((q, i) => (sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : q));
  }
  return c;
}

/** Each pixel takes the colour most common around it, which removes noise and soft edges. */
function smooth(m: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(m.length),
    n = new Uint8Array(256);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      n.fill(0);
      let best = m[y * w + x];
      n[best] = 1;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const X = x + i,
            Y = y + j;
          if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
          const v = m[Y * w + X];
          if (++n[v] > n[best]) best = v;
        }
      out[y * w + x] = best;
    }
  return out;
}

/** Gives areas too small to keep the colour of the area next to them. */
function merge(m: Uint8Array, w: number, h: number, least: number): Uint8Array {
  const seen = new Uint8Array(m.length),
    stack: number[] = [];
  for (let s = 0; s < m.length; s++) {
    if (seen[s]) continue;
    const k = m[s],
      cells: number[] = [],
      beside = new Map<number, number>();
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!,
        x = i % w;
      if (cells.length <= least) cells.push(i);
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= m.length) continue;
        if (m[j] === k) {
          if (!seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        } else beside.set(m[j], (beside.get(m[j]) ?? 0) + 1);
      }
    }
    if (cells.length > least || !beside.size) continue;
    const to = [...beside].sort((a, b) => b[1] - a[1])[0][0];
    for (const i of cells) m[i] = to;
  }
  return m;
}

/** Closed outlines along pixel edges. The area is always on the right of the direction of travel. */
function outline(m: Uint8Array, w: number, h: number, k: number): [number, number][][] {
  const is = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] === k;
  const W = w + 1,
    next = new Map<number, number[]>();
  const edge = (x0: number, y0: number, x1: number, y1: number) => {
    const a = y0 * W + x0,
      l = next.get(a);
    if (l) l.push(y1 * W + x1);
    else next.set(a, [y1 * W + x1]);
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!is(x, y)) continue;
      if (!is(x, y - 1)) edge(x, y, x + 1, y);
      if (!is(x + 1, y)) edge(x + 1, y, x + 1, y + 1);
      if (!is(x, y + 1)) edge(x + 1, y + 1, x, y + 1);
      if (!is(x - 1, y)) edge(x, y + 1, x, y);
    }
  const loops: [number, number][][] = [];
  for (const start of next.keys()) {
    while (next.get(start)?.length) {
      const loop: [number, number][] = [];
      let at = start,
        dir = 0;
      do {
        const l = next.get(at)!;
        // Where two areas touch at a corner, turn right, so they stay separate shapes.
        let i = 0;
        if (l.length > 1)
          i = Math.max(
            0,
            l.findIndex((t) => t - at === turnRight(dir, W)),
          );
        const to = l.splice(i, 1)[0];
        dir = to - at;
        loop.push([at % W, Math.floor(at / W)]);
        at = to;
      } while (at !== start);
      loops.push(loop);
    }
  }
  return loops;
}
const turnRight = (d: number, W: number) => (d === 1 ? W : d === W ? -1 : d === -1 ? -W : 1);
export const area = (l: [number, number][]) =>
  l.reduce((s, p, i) => {
    const q = l[(i + 1) % l.length];
    return s + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;
