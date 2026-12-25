import type { Channel, FlightModel } from './types.ts';

export interface Range {
  t0: number;
  t1: number;
}

/** Перший індекс, де t[i] >= x. */
export function lowerBound(t: Float64Array, x: number): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Канал, обмежений діапазоном; дані не копіюються. */
export function slice(c: Channel, r: Range | null): Channel {
  if (!r) return c;
  const a = lowerBound(c.t, r.t0);
  const b = lowerBound(c.t, r.t1 + 1e-9);
  return { ...c, t: c.t.subarray(a, b), v: c.v.subarray(a, b) };
}

export function sampleRate(c: Channel): number {
  const n = c.t.length;
  if (n < 3) return 0;
  // Медіана на вибірці: паузи запису не повинні занижувати частоту.
  const d: number[] = [];
  const step = Math.max(1, Math.floor(n / 2000));
  for (let i = 1; i < n; i += step) d.push(c.t[i]! - c.t[i - 1]!);
  d.sort((x, y) => x - y);
  const m = d[d.length >> 1]!;
  return m > 0 ? 1 / m : 0;
}

/** Значення каналу в довільний момент (лінійна інтерполяція). */
export function valueAt(c: Channel, t: number): number {
  const n = c.t.length;
  if (n === 0) return NaN;
  const i = lowerBound(c.t, t);
  if (i === 0) return c.v[0]!;
  if (i >= n) return c.v[n - 1]!;
  const a = c.t[i - 1]!;
  const b = c.t[i]!;
  const k = b > a ? (t - a) / (b - a) : 0;
  return c.v[i - 1]! + (c.v[i]! - c.v[i - 1]!) * k;
}

/** Перенести канал на іншу сітку часу одним проходом. */
export function resample(c: Channel, grid: Float64Array): Float32Array {
  if (c.t === grid) return c.v;
  const out = new Float32Array(grid.length);
  const n = c.t.length;
  if (n === 0) return out.fill(NaN);
  let j = 0;
  for (let i = 0; i < grid.length; i++) {
    const x = grid[i]!;
    while (j < n - 1 && c.t[j + 1]! <= x) j++;
    if (x <= c.t[0]!) out[i] = c.v[0]!;
    else if (j >= n - 1) out[i] = c.v[n - 1]!;
    else {
      const a = c.t[j]!;
      const b = c.t[j + 1]!;
      out[i] = c.v[j]! + (c.v[j + 1]! - c.v[j]!) * (b > a ? (x - a) / (b - a) : 0);
    }
  }
  return out;
}

/** Кожен k-й відлік, щоб частота не перевищувала `hz`: для подій, довших за десятки мілісекунд, цього досить. */
export function thinned(c: Channel, hz: number): Channel {
  const k = Math.floor(sampleRate(c) / hz);
  if (k < 2) return c;
  const n = Math.floor(c.t.length / k);
  return { ...c, t: Float64Array.from({ length: n }, (_, i) => c.t[i * k]!), v: Float32Array.from({ length: n }, (_, i) => c.v[i * k]!) };
}

export interface Stats {
  n: number;
  min: number;
  max: number;
  mean: number;
  rms: number;
  sd: number;
  p05: number;
  p50: number;
  p95: number;
}

export function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const x = (n - 1) * q;
  const k = Math.floor(x);
  const a = sorted[k]!;
  return k + 1 < n ? a + (sorted[k + 1]! - a) * (x - k) : a;
}

export function stats(v: ArrayLike<number>): Stats {
  let n = 0, min = Infinity, max = -Infinity, sum = 0, sq = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i]!;
    if (!Number.isFinite(x)) continue;
    n++;
    if (x < min) min = x;
    if (x > max) max = x;
    sum += x;
    sq += x * x;
  }
  if (n === 0) return { n: 0, min: NaN, max: NaN, mean: NaN, rms: NaN, sd: NaN, p05: NaN, p50: NaN, p95: NaN };
  // Квантилі на вибірці до 50 тис. точок: похибка нижча за роздільність графіка, а час не залежить від лога.
  const step = Math.max(1, Math.floor(v.length / 50000));
  const pick: number[] = [];
  for (let i = 0; i < v.length; i += step) if (Number.isFinite(v[i]!)) pick.push(v[i]!);
  const s = Float64Array.from(pick).sort();
  const mean = sum / n;
  return { n, min, max, mean, rms: Math.sqrt(sq / n), sd: Math.sqrt(Math.max(0, sq / n - mean * mean)), p05: quantile(s, 0.05), p50: quantile(s, 0.5), p95: quantile(s, 0.95) };
}

/** Відрізки, де умова тримається щонайменше `minSeconds`; коротші за `join` розриви зшиваються. */
export function spans(c: Channel, test: (v: number) => boolean, minSeconds = 0, join = 0.3): Range[] {
  const out: Range[] = [];
  let start = -1;
  let last = -1;
  for (let i = 0; i < c.t.length; i++) {
    const t = c.t[i]!;
    if (test(c.v[i]!)) {
      if (start < 0) start = t;
      last = t;
    } else if (start >= 0 && t - last > join) {
      if (last - start >= minSeconds) out.push({ t0: start, t1: last });
      start = -1;
    }
  }
  if (start >= 0 && last - start >= minSeconds) out.push({ t0: start, t1: last });
  return out;
}

export function longest(r: Range[]): Range | null {
  return r.reduce<Range | null>((a, b) => (!a || b.t1 - b.t0 > a.t1 - a.t0 ? b : a), null);
}

export function ch(m: FlightModel, id: string, r: Range | null = null): Channel | null {
  const c = m.channels.get(id);
  if (!c) return null;
  const s = slice(c, r);
  return s.t.length ? s : null;
}

export function channelGroup(m: FlightModel, prefix: string, r: Range | null = null): Channel[] {
  const out: Channel[] = [];
  for (let i = 0; i < 12; i++) {
    const c = ch(m, `${prefix}.${i}`, r);
    if (c) out.push(c);
  }
  return out;
}

/** Час у повітрі: газ вище холостого всередині озброєних відрізків. */
export function airborne(m: FlightModel, r: Range | null = null): Range[] {
  const thr = ch(m, 'throttle', r);
  const lim = r ?? { t0: 0, t1: m.duration };
  if (!thr) return m.armed.map((a) => ({ t0: Math.max(a.t0, lim.t0), t1: Math.min(a.t1, lim.t1) })).filter((a) => a.t1 > a.t0);
  const list = spans(thr, (v) => v > 0.12, 1, 0.8);
  if (!m.armed.length) return list;
  return list
    .map((s) => {
      const a = m.armed.find((x) => x.t1 > s.t0 && x.t0 < s.t1);
      return a ? { t0: Math.max(a.t0, s.t0), t1: Math.min(a.t1, s.t1) } : null;
    })
    .filter((x): x is Range => !!x && x.t1 - x.t0 > 1);
}

/** Точки каналу лише з потрібних відрізків. */
export function within(c: Channel, list: Range[]): Channel {
  if (list.length === 1) return slice(c, list[0]!);
  const parts = list.map((r) => slice(c, r));
  const n = parts.reduce((s, p) => s + p.t.length, 0);
  const t = new Float64Array(n);
  const v = new Float32Array(n);
  let at = 0;
  for (const p of parts) {
    t.set(p.t, at);
    v.set(p.v, at);
    at += p.t.length;
  }
  return { ...c, t, v };
}

/** Навіть одна розряджена банка має понад 2,5 В. Нижче — датчик напруги не підключено: такого каналу немає, а не «0,7 В». */
export function dropDeadBattery(channels: Map<string, Channel>): void {
  const v = channels.get('vbat')?.v;
  if (v && !v.some((x) => x > 2.5)) channels.delete('vbat');
}
