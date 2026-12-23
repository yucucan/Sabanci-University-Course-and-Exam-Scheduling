// The marbled cover of a semester (ebru), drawn from its id so each semester keeps its own. Each pixel is
// traced backwards through the stylus strokes and the drops of ink, so every edge is sharp.
type Palette = readonly string[];
const PALETTES: readonly Palette[] = [
  ['#14513F', '#14513F', '#1B6650', '#F3EEDF', '#F0B429', '#8DBFAB', '#0D3329', '#CFE2D8', '#14513F', '#2F8068'],
  ['#2B4C7E', '#2B4C7E', '#8FB4DE', '#F8EFEE', '#DB8194', '#1D3357', '#F3CDD3', '#4B73AC'],
  ['#7A2E3A', '#7A2E3A', '#F4E6D8', '#D9A441', '#C06A6F', '#4B1A24', '#EBC9B7', '#94404B'],
  ['#4A3A6B', '#4A3A6B', '#EFE9F4', '#9FC1B5', '#B79BD3', '#2D2147', '#F0C67A', '#6A5792'],
];
/** `strip`: only these columns of the cover are drawn, as [first, how many]. */
export interface Marbling { big?: number; small?: number; whirl?: number; strip?: readonly [number, number] }

/** A semester's palette and pattern: autumn green for Fall, spring blue for Spring, else by its id. */
export function coverOf(id: string, name = ''): { seed: number; palette: Palette } {
  let seed = 7;
  for (const c of id || 'defterdar') seed = (seed * 31 + c.charCodeAt(0)) % 2147483646;
  const palette = !id || id === 'defterdar' || /fall|autumn|güz/i.test(name) ? 0 : /spring|bahar/i.test(name) ? 1 : /summer|yaz/i.test(name) ? 2 : seed % PALETTES.length;
  return { seed: seed + 1, palette: PALETTES[palette] };
}

/** The pixels of a cover. It may use nothing from outside itself: the worker below is made from its text. */
export function marble(W: number, H: number, seed: number, palette: Palette, options: Marbling = {}): Uint8ClampedArray<ArrayBuffer> {
  let state = seed;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 9; i++) random();
  const unit = Math.min(W, H) / 600;
  const rgb = palette.map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  const drops: { x: number; y: number; r: number; colour: number }[] = [];
  const { big = 110, small = 150, whirl = 9, strip: [from, wide] = [0, W] } = options;
  for (let i = 0; i < big; i++) drops.push({ x: random() * W, y: random() * H, r: (30 + random() * 46) * unit, colour: 1 + Math.floor(random() * (palette.length - 1)) });
  for (let i = 0; i < small; i++) drops.push({ x: random() * W, y: random() * H, r: (6 + random() * 15) * unit, colour: Math.floor(random() * palette.length) });
  type Stroke = { whirl: boolean; x: number; y: number; angle: number; push: number; width: number };
  const strokes: Stroke[] = [];
  let side = 1;
  for (let y = 52.5 * unit; y < H + 105 * unit; y += 105 * unit) { strokes.push({ whirl: false, x: 0, y, angle: (random() - 0.5) * 0.12, push: side * 120 * unit, width: 24 * unit }); side = -side; }
  for (let x = 37 * unit; x < W + 74 * unit; x += 74 * unit) { strokes.push({ whirl: false, x, y: 0, angle: Math.PI / 2 + (random() - 0.5) * 0.08, push: side * 82 * unit, width: 19 * unit }); side = -side; }
  for (let i = 0; i < whirl; i++) strokes.push({ whirl: true, x: random() * W, y: (H * (i + random())) / whirl, width: (34 + random() * 30) * unit, push: (random() < 0.5 ? -1 : 1) * (1.7 + random() * 0.9), angle: 0 });
  strokes.reverse();
  drops.reverse();
  const lines = strokes.map((s) => ({ ...s, dx: Math.cos(s.angle), dy: Math.sin(s.angle) }));
  const out = new Uint8ClampedArray(wide * H * 4);
  for (let j = 0; j < H; j++)
    for (let i = from; i < from + wide; i++) {
      let X = i, Y = j;
      for (const s of lines) {
        const ox = X - s.x, oy = Y - s.y;
        if (s.whirl) {
          const r2 = (ox * ox + oy * oy) / (s.width * s.width);
          if (r2 < 9) {
            const a = -s.push * Math.exp(-r2), c = Math.cos(a), n = Math.sin(a);
            X = s.x + ox * c - oy * n;
            Y = s.y + ox * n + oy * c;
          }
        } else {
          const d = Math.abs(oy * s.dx - ox * s.dy);
          if (d < 9 * s.width) {
            const z = s.push * Math.pow(0.5, d / s.width);
            X -= s.dx * z;
            Y -= s.dy * z;
          }
        }
      }
      let colour = 0, shade = 1;
      for (const d of drops) {
        const ox = X - d.x, oy = Y - d.y, q2 = ox * ox + oy * oy, r2 = d.r * d.r;
        if (q2 < r2) {
          colour = d.colour;
          shade = Math.sqrt(q2) / d.r > 0.975 ? 0.86 : 1;
          break;
        }
        const f = Math.sqrt(1 - r2 / q2);
        X = d.x + ox * f;
        Y = d.y + oy * f;
      }
      const p = (j * wide + i - from) * 4, grain = (random() - 0.5) * 9;
      for (let k = 0; k < 3; k++) out[p + k] = rgb[colour][k] * shade + grain;
      out[p + 3] = 255;
    }
  return out;
}

type Pixels = Uint8ClampedArray<ArrayBuffer>;
let worker: Worker | null | undefined, asked = 0;
const waiting = new Map<number, { done: (pixels: Pixels) => void; here: () => Pixels }>();
function startWorker(): Worker | null {
  try {
    // From its own text, not a file: the page also opens from disk, where a worker file is refused.
    const code = `const marble = ${marble}; onmessage = ({ data: [id, ...rest] }) => { const pixels = marble(...rest); postMessage([id, pixels], [pixels.buffer]); };`;
    const made = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    made.onmessage = ({ data: [id, pixels] }: MessageEvent<[number, Pixels]>) => { waiting.get(id)?.done(pixels); waiting.delete(id); };
    // A browser that refuses the worker draws here instead.
    made.onerror = () => { worker = null; for (const { done, here } of waiting.values()) done(here()); waiting.clear(); };
    return made;
  } catch { return null; }
}
/** A cover's pixels, worked out beside the page: a large one takes seconds on an old computer. */
export function ebru(W: number, H: number, seed: number, palette: Palette, options: Marbling = {}): Promise<Pixels> {
  if (worker === undefined) worker = typeof Worker === 'function' ? startWorker() : null;
  const here = () => marble(W, H, seed, palette, options);
  return new Promise((done) => {
    if (!worker) return void setTimeout(() => done(here()));
    waiting.set(++asked, { done, here });
    worker.postMessage([asked, W, H, seed, palette, options]);
  });
}
