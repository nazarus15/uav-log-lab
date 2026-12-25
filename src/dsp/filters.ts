/**
 * Частотні характеристики цифрових фільтрів. Коефіцієнти — common/filter.c Betaflight 2025.12.5
 * (PT1/PT2/PT3, biquad LPF з Q = 1/√2, notch) та Filter/NotchFilter.cpp ArduPilot.
 */
export type FilterSpec =
  /** `dyn` — зріз ходить за газом; `hz` тоді лише значення на медіанному газі. */
  | { kind: 'pt1' | 'pt2' | 'pt3' | 'biquad'; hz: number; dyn?: { min: number; max: number; expo: number }; /** У скільки разів частіше за решту працює фільтр (LPF2 Betaflight). */ over?: number }
  | { kind: 'notch'; hz: number; q: number; track?: Track; weight?: number }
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

/** Фільтри з частотами саме цієї миті. */
export function atMoment(filters: FilterSpec[], rate: number, x: Pick<Moment, 'motors' | 'throttle'>): FilterSpec[] {
  return filters.flatMap((f): FilterSpec[] => {
    if ('dyn' in f && f.dyn) return Number.isFinite(x.throttle) ? [{ kind: f.kind, hz: dynCutoff(x.throttle, f.dyn.min, f.dyn.max, f.dyn.expo) }] : [f];
    if (!('track' in f) || !f.track) return [f];
    const { by, order, minHz, fadeHz, ref } = f.track;
    const live = x.motors.filter((h) => h >= 0);
    let centers = by === 'motors' ? live : live.length ? [live.reduce((a, b) => a + b, 0) / live.length] : [];
    if (by === 'throttle') centers = ref && Number.isFinite(x.throttle) ? [Math.max(minHz, ref.hz * Math.sqrt(Math.max(0, x.throttle) / ref.throttle))] : [];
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
    default: {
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
export function delayMs(filters: FilterSpec[], rate: number, atHz = 15, moments: Pick<Moment, 'motors' | 'throttle'>[] = []): number {
  const one = (list: FilterSpec[]): number => list.reduce((d, f) => d - respond(transfer(f, rate), atHz, rate).phase / (2 * Math.PI * atHz), 0) * 1000;
  return moments.length ? moments.reduce((d, x) => d + one(atMoment(filters, rate, x)), 0) / moments.length : one(filters);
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
  const cos1 = Float64Array.from({ length: n }, (_, k) => Math.cos((2 * Math.PI * k * df) / rate));
  if (!moments.length) {
    const out = Float64Array.from(p);
    shape(out, filters, rate, cos1);
    return out;
  }
  const before = new Float64Array(n), after = new Float64Array(n);
  for (const x of moments) {
    const w = Float64Array.from(x.p);
    for (let k = 0; k < n; k++) before[k]! += w[k]!;
    shape(w, atMoment(filters, rate, x), rate, cos1);
    for (let k = 0; k < n; k++) after[k]! += w[k]!;
  }
  return Float64Array.from(p, (v, k) => (before[k]! > 0 ? (v * after[k]!) / before[k]! : v));
}
