/**
 * Частотні характеристики цифрових фільтрів. Коефіцієнти — common/filter.c Betaflight 2025.12.5
 * (PT1/PT2/PT3, biquad LPF з Q = 1/√2, notch) та Filter/NotchFilter.cpp ArduPilot.
 */
export type FilterSpec =
  /** `dyn` — зріз ходить за газом; `hz` тоді лише значення на медіанному газі. */
  | { kind: 'pt1' | 'pt2' | 'pt3' | 'biquad'; hz: number; dyn?: { min: number; max: number; expo: number }; /** У скільки разів частіше за решту працює фільтр (LPF2 Betaflight). */ over?: number }
  | { kind: 'notch'; hz: number; q: number; track?: Track; weight?: number }
  /** Dynamic notch Betaflight: `count` вузьких фільтрів самі шукають найбільші піки в межах min–max. `hz` — середина смуги, для підпису. */
  | { kind: 'dynnotch'; hz: number; q: number; count: number; min: number; max: number }
  | { kind: 'apnotch'; hz: number; bw: number; att: number; track?: Track };

/** Notch, що стежить за обертами або газом. `hz` — значення на медіанних обертах, лише для підпису. */
export interface Track {
  /** `motors` — окремий notch на кожен мотор, `mean` — один на середні оберти, `throttle` — за квадратним коренем газу. */
  by: 'motors' | 'mean' | 'throttle';
  order: number;
  minHz: number;
  /** Betaflight: на скільки герців вище межі фільтр вмикається повністю. */
  fadeHz: number;
  weight: number;
  /** ArduPilot: газ, на якому частота дорівнює INS_HNTCH_FREQ. */
  ref?: { throttle: number; hz: number };
}

/** Коротке вікно польоту: спектр до фільтрів, оберти моторів і газ у ту саму мить. */
export interface Moment {
  p: Float32Array;
  motors: number[];
  throttle: number;
}

/** dynLpfCutoffFreq() з sensors/gyro.c: зріз за газом. */
export const dynCutoff = (x: number, min: number, max: number, expo: number): number =>
  expo > 0 ? min + (max - min) * (x * (1 - x) * (expo / 10) + x) : Math.max(x * (1 - (x * x) / 3) * 1.5 * max, min);

const SDFT_SIZE = 72;

/**
 * Частоти dynamic notch за спектром миті `p`, уже після решти фільтрів: dynNotchProcess() з flight/dyn_notch_filter.c.
 * Прошивка бачить спектр грубо (72 відліки), тому спершу огрублюємо його. Без виразного піка лишається попередня частота.
 */
export function dynCenters(p: ArrayLike<number>, df: number, f: Extract<FilterSpec, { kind: 'dynnotch' }>, rate: number, last: number[]): number[] {
  const res = rate / Math.max(1, Math.floor(rate / 2 / f.max)) / SDFT_SIZE;
  const a = Math.max(1, Math.round(f.min / res)), b = Math.min(SDFT_SIZE / 2 - 1, Math.round(f.max / res));
  const v = new Float64Array(b + 2);
  for (let i = a; i <= b; i++) {
    for (let k = Math.max(1, Math.ceil((i - 2) * res / df)); k < p.length && k * df < (i + 2) * res; k++) {
      // Форма вікна Ганна в частотній області
      const x = (k * df) / res - i;
      const h = Math.abs(x) < 1e-6 ? 1 : Math.abs(Math.abs(x) - 1) < 1e-6 ? 0.5 : Math.sin(Math.PI * x) / (Math.PI * x * (1 - x * x));
      v[i]! += p[k]! * h * h;
    }
  }
  const peaks: number[] = [];
  let floor = 0;
  for (let i = a; i <= b; i++) floor += v[i]!;
  for (let i = a + 1; i < b; i++) if (v[i]! > v[i - 1]! && v[i]! > v[i + 1]!) peaks.push(i++);
  const top = peaks.sort((x, y) => v[y]! - v[x]!).slice(0, f.count).sort((x, y) => x - y);
  for (const i of top) floor -= 0.75 * v[i - 1]! + v[i]! + 0.75 * v[i + 1]!;
  floor = (2 * floor) / (b - a - top.length + 1);
  return last.map((hz, n) => {
    const i = top[n];
    if (i === undefined || v[i]! <= floor) return hz;
    const den = 2 * (v[i - 1]! - 2 * v[i]! + v[i + 1]!);
    return Math.min(f.max, Math.max(f.min, (i + (den ? (v[i - 1]! - v[i + 1]!) / den : 0)) * res));
  });
}

/** dynNotchInit(): спершу notch стоять рівномірно по смузі. */
const spread = (f: Extract<FilterSpec, { kind: 'dynnotch' }>): number[] => Array.from({ length: f.count }, (_, i) => ((i + 0.5) * (f.max - f.min)) / f.count + f.min);

/** Фільтри кожної миті польоту по черзі. Dynamic notch бачить сигнал після решти фільтрів і памʼятає свої частоти. */
function walk(filters: FilterSpec[], rate: number, moments: Moment[], df: number, each: (x: Moment, now: FilterSpec[]) => void): void {
  const fixed = filters.filter((f) => f.kind !== 'dynnotch');
  const dyn = filters.filter((f) => f.kind === 'dynnotch').map((f) => ({ f, at: spread(f) }));
  const cos1 = dyn.length && moments.length ? cosines(moments[0]!.p.length, df, rate) : null;
  for (const x of moments) {
    const now = atMoment(fixed, rate, x);
    if (cos1) {
      const w = Float64Array.from(x.p);
      shape(w, now, rate, cos1);
      for (const s of dyn) {
        s.at = dynCenters(w, df, s.f, rate, s.at);
        now.push(...s.at.map((hz): FilterSpec => ({ kind: 'notch', hz, q: s.f.q })));
      }
    }
    each(x, now);
  }
}

const cosines = (n: number, df: number, rate: number): Float64Array => Float64Array.from({ length: n }, (_, k) => Math.cos((2 * Math.PI * k * df) / rate));

/** Фільтри з частотами саме цієї миті. */
export function atMoment(filters: FilterSpec[], rate: number, x: Pick<Moment, 'motors' | 'throttle'>): FilterSpec[] {
  return filters.flatMap((f): FilterSpec[] => {
    if ('dyn' in f && f.dyn) return Number.isFinite(x.throttle) ? [{ kind: f.kind, hz: dynCutoff(x.throttle, f.dyn.min, f.dyn.max, f.dyn.expo) }] : [f];
    if (!('track' in f) || !f.track) return [f];
    const { by, order, minHz, fadeHz, ref } = f.track;
    const live = x.motors.filter((h) => h >= 0);
    let centers = by === 'motors' ? live : live.length ? [live.reduce((a, b) => a + b, 0) / live.length] : [];
    if (by === 'throttle') centers = ref && Number.isFinite(x.throttle) ? [ref.hz * Math.sqrt(Math.max(0, x.throttle) / ref.throttle)] : [];
    if (!centers.length) return [{ ...f, track: undefined } as FilterSpec];
    return centers.flatMap((c): FilterSpec[] => {
      if (f.kind === 'notch') {
        // rpmFilterUpdate(): біля нижньої межі notch плавно вимикається
        const hz = Math.min(0.48 * rate, Math.max(minHz, c * order));
        const weight = f.track!.weight * (fadeHz > 0 ? Math.min(1, (hz - minHz) / fadeHz) : 1);
        return weight > 0 ? [{ kind: 'notch', hz, q: f.q, weight }] : [];
      }
      // HarmonicNotchFilter::set_center_frequency(): нижче межі ослаблення згасає, нижче чверті notch вимкнено
      const want = c * order;
      if (want < minHz * 0.25) return [];
      const hz = Math.max(minHz, want);
      const A = 10 ** (-f.att / 40);
      const fade = want < minHz ? A + ((1 - A) * (minHz - want)) / (minHz * 0.75) : A;
      return [{ kind: 'apnotch', hz, bw: (f.bw * hz) / f.hz, att: -40 * Math.log10(fade) }];
    });
  });
}

export interface Response {
  /** Коефіцієнт передачі за амплітудою. */
  mag: number;
  phase: number;
}

const PT2_CORR = 1 / Math.sqrt(2 ** (1 / 2) - 1);
const PT3_CORR = 1 / Math.sqrt(2 ** (1 / 3) - 1);

export interface Tf { b: [number, number, number]; a: [number, number]; }

function biquad(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): Tf {
  return { b: [b0 / a0, b1 / a0, b2 / a0], a: [a1 / a0, a2 / a0] };
}

export function transfer(f: FilterSpec, rate: number): Tf[] {
  if ('over' in f && f.over && f.over > 1) {
    // Повільний PT1/PT2/PT3 на вищій частоті: той самий полюс, перерахований на базовий крок
    const { over, ...rest } = f;
    return transfer(rest, rate * over).map(({ b, a }) => {
      const p = (-a[0]) ** over;
      return a[1] === 0 ? { b: [1 - p, 0, 0], a: [-p, 0] } : { b, a };
    });
  }
  if (!(f.hz > 0) || f.hz >= rate / 2) return [];
  const w = (2 * Math.PI * f.hz) / rate;
  const sn = Math.sin(w), cs = Math.cos(w);
  switch (f.kind) {
    case 'pt1': case 'pt2': case 'pt3': {
      const order = f.kind === 'pt1' ? 1 : f.kind === 'pt2' ? 2 : 3;
      const corr = order === 1 ? 1 : order === 2 ? PT2_CORR : PT3_CORR;
      const om = w * corr;
      const k = om / (om + 1);
      return Array.from({ length: order }, () => ({ b: [k, 0, 0] as [number, number, number], a: [k - 1, 0] as [number, number] }));
    }
    case 'biquad': {
      const al = sn / Math.SQRT2;
      return [biquad((1 - cs) / 2, 1 - cs, (1 - cs) / 2, 1 + al, -2 * cs, 1 - al)];
    }
    case 'notch': {
      const al = sn / (2 * f.q);
      // biquadFilterApplyDF1Weighted(): суміш входу й виходу з вагою w — це той самий знаменник
      const lost = (1 - (f.weight ?? 1)) * al;
      return [biquad(1 + lost, -2 * cs, 1 - lost, 1 + al, -2 * cs, 1 - al)];
    }
    case 'dynnotch': return []; // частоти зʼявляються лише в walk()
    case 'apnotch': {
      if (f.hz <= f.bw / 2) return [];
      // calculate_A_and_Q(): Q за октавами між нижнім краєм смуги та центром, A — за ослабленням
      const oct = Math.log2(f.hz / (f.hz - f.bw / 2)) * 2;
      const q = Math.sqrt(2 ** oct) / (2 ** oct - 1);
      const A = 10 ** (-f.att / 40);
      const al = sn / (2 * q);
      return [biquad(1 + al * A * A, -2 * cs, 1 - al * A * A, 1 + al, -2 * cs, 1 - al)];
    }
  }
}

export function respond(tf: Tf[], hz: number, rate: number): Response {
  const w = (2 * Math.PI * hz) / rate;
  const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  let mag = 1, phase = 0;
  for (const { b, a } of tf) {
    const nr = b[0] + b[1] * c1 + b[2] * c2, ni = -b[1] * s1 - b[2] * s2;
    const dr = 1 + a[0] * c1 + a[1] * c2, di = -a[0] * s1 - a[1] * s2;
    mag *= Math.hypot(nr, ni) / Math.hypot(dr, di);
    phase += Math.atan2(ni, nr) - Math.atan2(di, dr);
  }
  return { mag, phase: Math.atan2(Math.sin(phase), Math.cos(phase)) };
}

/** Фазова затримка ланцюга на низькій частоті, мс: саме вона псує відгук. З `moments` — середня за політ. */
export function delayMs(filters: FilterSpec[], rate: number, atHz = 15, moments: Moment[] = [], df = 0): number {
  const one = (list: FilterSpec[]): number => list.reduce((d, f) => d - respond(transfer(f, rate), atHz, rate).phase / (2 * Math.PI * atHz), 0) * 1000;
  if (!moments.length) return one(filters);
  let sum = 0;
  walk(filters, rate, moments, df, (_, now) => (sum += one(now)));
  return sum / moments.length;
}

/** Добротність notch за центром і зрізом, як filterGetNotchQ(). */
export const notchQ = (center: number, cutoff: number): number => (center * cutoff) / (center * center - cutoff * cutoff);

/** Квадрат підсилення ланцюга на сітці частот, помножений на `out`. */
function shape(out: Float64Array, filters: FilterSpec[], rate: number, cos1: Float64Array): void {
  for (const f of filters) for (const { b, a } of transfer(f, rate)) {
    // |b0 + b1 z⁻¹ + b2 z⁻²|² через косинуси, без синусів і фази
    const n0 = b[0] ** 2 + b[1] ** 2 + b[2] ** 2, n1 = 2 * b[1] * (b[0] + b[2]), n2 = 2 * b[0] * b[2];
    const d0 = 1 + a[0] ** 2 + a[1] ** 2, d1 = 2 * a[0] * (1 + a[1]), d2 = 2 * a[1];
    for (let k = 1; k < out.length; k++) {
      const c = cos1[k]!, c2 = 2 * c * c - 1;
      out[k]! *= Math.max(0, n0 + n1 * c + n2 * c2) / (d0 + d1 * c + d2 * c2);
    }
  }
}

/**
 * Спектр після фільтрів. З `moments` кожне вікно множимо на характеристику фільтрів саме тієї миті:
 * notch, що стежить за обертами, інакше залишив би провал на одній частоті, якого на борту немає.
 */
export function applyToPsd(p: ArrayLike<number>, df: number, filters: FilterSpec[], rate: number, moments: Moment[] = []): Float64Array {
  const n = p.length;
  const cos1 = cosines(n, df, rate);
  if (!moments.length) {
    const out = Float64Array.from(p);
    shape(out, filters, rate, cos1);
    return out;
  }
  const before = new Float64Array(n), after = new Float64Array(n);
  walk(filters, rate, moments, df, (x, now) => {
    const w = Float64Array.from(x.p);
    for (let k = 0; k < n; k++) before[k]! += w[k]!;
    shape(w, now, rate, cos1);
    for (let k = 0; k < n; k++) after[k]! += w[k]!;
  });
  return Float64Array.from(p, (v, k) => (before[k]! > 0 ? (v * after[k]!) / before[k]! : v));
}
