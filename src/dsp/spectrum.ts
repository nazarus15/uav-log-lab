import { fft, hann, prevPow2 } from './fft.ts';

/** Одностороння спектральна густина потужності, одиниця²/Гц. */
export interface Psd {
  df: number;
  p: Float64Array;
  windows: number;
}

/** Одне вікно короткого перетворення Фур'є разом зі станом борту в цей момент. */
export interface Frame {
  t: number;
  p: Float32Array;
  throttle: number;
  /** Середня частота обертання моторів, Гц; NaN без телеметрії обертів. */
  motorHz: number;
}

export function windowPsd(x: ArrayLike<number>, at: number, size: number, rate: number, w = hann(size)): Float64Array {
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  let mean = 0;
  for (let i = 0; i < size; i++) mean += x[at + i]!;
  mean /= size;
  let u = 0;
  for (let i = 0; i < size; i++) {
    re[i] = (x[at + i]! - mean) * w[i]!;
    u += w[i]! * w[i]!;
  }
  fft(re, im);
  const half = size / 2;
  const p = new Float64Array(half + 1);
  for (let k = 0; k <= half; k++) p[k] = ((re[k]! ** 2 + im[k]! ** 2) / (rate * u)) * (k === 0 || k === half ? 1 : 2);
  return p;
}

/** Оцінка Велча: вікно Ганна, перекриття 50 %. */
export function welch(x: ArrayLike<number>, rate: number, size: number): Psd {
  const n = Math.min(size, prevPow2(x.length));
  const w = hann(n);
  const sum = new Float64Array(n / 2 + 1);
  let windows = 0;
  // 700 вікон дають розкид оцінки близько 4 %; на довгому лозі решта вікон лише забирає час
  const hop = Math.max(n / 2, Math.floor((x.length - n) / 700));
  for (let at = 0; at + n <= x.length; at += hop) {
    const p = windowPsd(x, at, n, rate, w);
    for (let k = 0; k < p.length; k++) sum[k]! += p[k]!;
    windows++;
  }
  if (windows) for (let k = 0; k < sum.length; k++) sum[k]! /= windows;
  return { df: rate / n, p: sum, windows };
}

/** СКВ сигналу в смузі частот: корінь з інтеграла густини. */
export function bandRms(s: Psd, f0: number, f1: number): number {
  let sum = 0;
  const a = Math.max(1, Math.ceil(f0 / s.df));
  const b = Math.min(s.p.length - 1, Math.floor(f1 / s.df));
  for (let k = a; k <= b; k++) sum += s.p[k]!;
  return Math.sqrt(sum * s.df);
}

/** Амплітуда синусоїди за її піком: інтеграл по головній пелюстці вікна Ганна (±2 бін). */
export function toneAmplitude(s: Psd, hz: number): number {
  const c = Math.round(hz / s.df);
  let sum = 0;
  for (let k = Math.max(1, c - 2); k <= Math.min(s.p.length - 1, c + 2); k++) sum += s.p[k]!;
  return Math.sqrt(2 * sum * s.df);
}

export const db = (x: number): number => 10 * Math.log10(Math.max(1e-12, x));

/** Плавна «підлога» спектра: медіана в логарифмічному вікні ±1/3 октави. */
export function baseline(pdb: ArrayLike<number>, df: number, fmin: number): Float64Array {
  const out = new Float64Array(pdb.length);
  const n = pdb.length;
  // Підлога плавна: рахуємо у вузлах із кроком 1/6 вікна й зʼєднуємо прямими
  let from = 0;
  for (let k = 0, next = 0; k < n; k = next) {
    const f = Math.max(fmin, k * df);
    const half = Math.max(5, Math.round((f * 0.26) / df));
    const pick: number[] = [];
    const step = Math.max(1, Math.floor(half / 12));
    for (let j = Math.max(1, k - half); j <= Math.min(n - 1, k + half); j += step) pick.push(pdb[j]!);
    pick.sort((a, b) => a - b);
    out[k] = pick[pick.length >> 1] ?? -120;
    for (let j = from + 1; j < k; j++) out[j] = out[from]! + ((out[k]! - out[from]!) * (j - from)) / (k - from);
    from = k;
    next = k === n - 1 ? n : Math.min(n - 1, k + Math.max(1, Math.floor(half / 6)));
  }
  return out;
}

export interface Peak {
  hz: number;
  /** Рівень над місцевою підлогою, дБ. */
  prominence: number;
  level: number;
}

export function findPeaks(p: ArrayLike<number>, df: number, fmin: number, fmax: number, minProminence: number, maxCount = 6): Peak[] {
  const n = p.length;
  const l = new Float64Array(n);
  for (let k = 0; k < n; k++) l[k] = db(p[k]!);
  const base = baseline(l, df, fmin);
  const out: Peak[] = [];
  for (let k = Math.max(2, Math.ceil(fmin / df)); k < Math.min(n - 2, fmax / df); k++) {
    const y = l[k]!;
    if (y <= l[k - 1]! || y < l[k + 1]! || y - base[k]! < minProminence) continue;
    // Уточнення частоти параболою по трьох точках: крок сітки не обмежує точність піка.
    const a = l[k - 1]!;
    const b = l[k + 1]!;
    const d = (0.5 * (a - b)) / (a - 2 * y + b || 1);
    out.push({ hz: (k + d) * df, prominence: y - base[k]!, level: y });
  }
  out.sort((x, y) => y.prominence - x.prominence);
  const kept: Peak[] = [];
  for (const q of out) if (!kept.some((r) => Math.abs(r.hz - q.hz) < Math.max(4 * df, 0.04 * q.hz))) kept.push(q);
  return kept.slice(0, maxCount);
}

/** Теплова карта «газ × частота»: середня густина в кожному проміжку газу. */
export function throttleMap(frames: Frame[], bins: number): { rows: (Float32Array | null)[]; counts: number[] } {
  const rows: (Float32Array | null)[] = new Array<Float32Array | null>(bins).fill(null);
  const counts = new Array<number>(bins).fill(0);
  for (const f of frames) {
    if (!Number.isFinite(f.throttle)) continue;
    const b = Math.min(bins - 1, Math.max(0, Math.floor(f.throttle * bins)));
    const row = (rows[b] ??= new Float32Array(f.p.length));
    for (let k = 0; k < row.length; k++) row[k]! += f.p[k]!;
    counts[b]!++;
  }
  rows.forEach((row, b) => {
    if (row) for (let k = 0; k < row.length; k++) row[k]! /= counts[b]!;
  });
  return { rows, counts };
}

export type PeakOrigin = 'motor' | 'fixed' | 'throttle' | 'unknown';

export interface NoiseSource {
  origin: PeakOrigin;
  /** Для сталих піків — частота; для моторних — частота на медіанних обертах. */
  hz: number;
  /** Номер гармоніки обертання для моторного шуму. */
  order: number | null;
  /** Частка вікон, у яких пік видно, 0..1. */
  presence: number;
  /** Середня амплітуда синусоїди, одиниці сигналу. */
  amplitude: number;
  prominence: number;
  /** Найменша й найбільша частоти, на яких пік бачили. */
  span: [number, number];
}

export interface NoiseReport {
  sources: NoiseSource[];
  /** Чи змінювались оберти досить, щоб відрізнити резонанс від мотора. */
  separable: boolean;
  basis: 'rpm' | 'throttle' | 'none';
  motorRange: [number, number] | null;
}

function nearOrder(hz: number, motorHz: number): boolean {
  if (!Number.isFinite(motorHz) || motorHz < 5) return false;
  const order = Math.max(1, Math.round(hz / motorHz));
  return order <= 6 && Math.abs(hz - order * motorHz) < 0.09 * hz;
}

function median(x: number[]): number {
  const s = [...x].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1]! : NaN;
}

/**
 * Розділення джерел шуму. Пік, що тримається однієї частоти, коли оберти змінюються, — резонанс конструкції.
 * Пік, що тримається сталого відношення до обертів, — мотор або проп.
 */
export function classifyNoise(frames: Frame[], df: number, fmin: number, fmax: number): NoiseReport {
  const withPeaks = frames.map((f) => ({ f, peaks: findPeaks(f.p, df, fmin, fmax, 9, 8) }));
  const rpmFrames = withPeaks.filter((x) => Number.isFinite(x.f.motorHz) && x.f.motorHz > 5);
  const basis: NoiseReport['basis'] = rpmFrames.length >= 6 ? 'rpm' : withPeaks.filter((x) => Number.isFinite(x.f.throttle)).length >= 6 ? 'throttle' : 'none';
  const used = basis === 'rpm' ? rpmFrames : withPeaks;
  const drive = used.map((x) => (basis === 'rpm' ? x.f.motorHz : x.f.throttle)).filter(Number.isFinite).sort((a, b) => a - b);
  const lo = drive[Math.floor(drive.length * 0.05)] ?? NaN;
  const hi = drive[Math.floor(drive.length * 0.95)] ?? NaN;
  const separable = used.length >= 6 && (basis === 'rpm' ? hi / lo > 1.15 : hi - lo > 0.12);
  const amp = (f: Frame, hz: number): number => toneAmplitude({ df, p: f.p as unknown as Float64Array, windows: 1 }, hz);
  const sources: NoiseSource[] = [];
  const claimed = new Set<Peak>();

  if (basis === 'rpm') {
    const mid = median(drive);
    for (const order of [1, 2, 3, 4, 5, 6]) {
      const hits: { p: Peak; f: Frame }[] = [];
      let possible = 0;
      for (const { f, peaks } of used) {
        const want = f.motorHz * order;
        if (want < fmin || want > fmax) continue;
        possible++;
        const near = peaks.filter((q) => Math.abs(q.hz - want) < Math.max(2 * df, want * 0.05));
        if (!near.length) continue;
        near.forEach((q) => claimed.add(q));
        hits.push({ p: near[0]!, f });
      }
      if (possible < 6 || hits.length / possible < 0.35) continue;
      const hz = hits.map((h) => h.p.hz);
      sources.push({ origin: 'motor', hz: mid * order, order, presence: hits.length / possible, amplitude: median(hits.map((h) => amp(h.f, h.p.hz))), prominence: median(hits.map((h) => h.p.prominence)), span: [Math.min(...hz), Math.max(...hz)] });
    }
  }

  // Сталі частоти: скупчення незайнятих піків у вузькій смузі. Коли оберти в межах вікна пливуть,
  // гармоніка розмазується на бічні піки, тож усе ближче 9 % до гармоніки резонансом не вважаємо.
  const free = used.flatMap(({ f, peaks }) => peaks.filter((p) => !claimed.has(p) && !nearOrder(p.hz, f.motorHz)).map((p) => ({ p, f })));
  const pool = [...free].sort((a, b) => a.p.hz - b.p.hz);
  const taken = new Set<Peak>();
  for (let guard = 0; guard < 12; guard++) {
    let best: typeof pool = [];
    for (let i = 0; i < pool.length; i++) {
      if (taken.has(pool[i]!.p)) continue;
      const lim = pool[i]!.p.hz + Math.max(3 * df, pool[i]!.p.hz * 0.045);
      const seen = new Map<Frame, (typeof pool)[number]>();
      for (let j = i; j < pool.length && pool[j]!.p.hz <= lim; j++) {
        if (taken.has(pool[j]!.p)) continue;
        const was = seen.get(pool[j]!.f);
        if (!was || was.p.prominence < pool[j]!.p.prominence) seen.set(pool[j]!.f, pool[j]!);
      }
      if (seen.size > best.length) best = [...seen.values()];
    }
    if (best.length < 4) break;
    const hz = median(best.map((h) => h.p.hz));
    const lim = Math.max(3 * df, hz * 0.045);
    pool.forEach((h) => Math.abs(h.p.hz - hz) <= lim && taken.add(h.p));
    // Частку рахуємо лише серед вікон, де цю частоту не закриває гармоніка мотора: резонанс, що збігся
    // з обертами висіння, інакше сховався б за мотором.
    const open = used.map((x) => x.f).filter((f) => basis !== 'rpm' || !nearOrder(hz, f.motorHz));
    const seen = new Set(best.map((h) => h.f));
    const presence = open.length ? best.length / open.length : 0;
    if (open.length < 5 || presence < 0.3) continue;
    // Резонанс тримається в різних зонах газу; пік однієї зони повʼязаний з обертами, а не з рамою.
    const zones = [0, 1, 2].map((z) => {
      const inZone = open.filter((f) => {
        const d = basis === 'rpm' ? f.motorHz : f.throttle;
        return Math.min(2, Math.max(0, Math.floor(((d - lo) / (hi - lo || 1)) * 3))) === z;
      });
      return inZone.length >= 3 ? inZone.filter((f) => seen.has(f)).length / inZone.length : -1;
    });
    if (separable && zones.filter((z) => z >= 0.4).length < 2) continue;
    sources.push({ origin: separable ? 'fixed' : 'unknown', hz, order: null, presence: Math.min(1, presence), amplitude: median(best.map((h) => amp(h.f, h.p.hz))), prominence: median(best.map((h) => h.p.prominence)), span: [Math.min(...best.map((h) => h.p.hz)), Math.max(...best.map((h) => h.p.hz))] });
  }

  const loudest = Math.max(0, ...sources.map((q) => q.amplitude));
  for (let k = sources.length - 1; k >= 0; k--) if (sources[k]!.origin !== 'motor' && sources[k]!.amplitude < loudest * 0.12) sources.splice(k, 1);

  // Без обертів: чи зростає частота найсильнішого решткового піка разом із газом
  if (basis === 'throttle' && separable) {
    const rest = used
      .map(({ f, peaks }) => ({ x: Math.sqrt(Math.max(0, f.throttle)), f, p: peaks.filter((p) => !taken.has(p)).sort((a, b) => b.level - a.level)[0] }))
      .filter((q): q is { x: number; f: Frame; p: Peak } => !!q.p);
    const r = correlation(rest.map((q) => q.x), rest.map((q) => q.p.hz));
    if (rest.length >= Math.max(6, used.length * 0.3) && r > 0.7) {
      const hz = rest.map((q) => q.p.hz).sort((a, b) => a - b);
      sources.push({ origin: 'throttle', hz: median(hz), order: null, presence: rest.length / used.length, amplitude: median(rest.map((q) => amp(q.f, q.p.hz))), prominence: median(rest.map((q) => q.p.prominence)), span: [hz[Math.floor(hz.length * 0.1)]!, hz[Math.floor(hz.length * 0.9)]!] });
    }
  }
  sources.sort((a, b) => b.amplitude - a.amplitude);
  return { sources, separable, basis, motorRange: basis === 'rpm' && drive.length ? [lo, hi] : null };
}

export function correlation(x: ArrayLike<number>, y: ArrayLike<number>): number {
  const n = Math.min(x.length, y.length);
  let sx = 0, sy = 0, c = 0;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(x[i]!) || !Number.isFinite(y[i]!)) continue;
    sx += x[i]!;
    sy += y[i]!;
    c++;
  }
  if (c < 3) return NaN;
  const mx = sx / c, my = sy / c;
  let xy = 0, xx = 0, yy = 0;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(x[i]!) || !Number.isFinite(y[i]!)) continue;
    const a = x[i]! - mx, b = y[i]! - my;
    xy += a * b;
    xx += a * a;
    yy += b * b;
  }
  return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : NaN;
}
