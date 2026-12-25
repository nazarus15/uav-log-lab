/**
 * Частотні характеристики цифрових фільтрів. Коефіцієнти — common/filter.c Betaflight 2025.12.5
 * (PT1/PT2/PT3, biquad LPF з Q = 1/√2, notch) та Filter/NotchFilter.cpp ArduPilot.
 */
export type FilterSpec =
  | { kind: 'pt1' | 'pt2' | 'pt3' | 'biquad'; hz: number }
  | { kind: 'notch'; hz: number; q: number }
  | { kind: 'apnotch'; hz: number; bw: number; att: number };

export interface Response {
  /** Коефіцієнт передачі за амплітудою. */
  mag: number;
  phase: number;
}

const PT2_CORR = 1 / Math.sqrt(2 ** (1 / 2) - 1);
const PT3_CORR = 1 / Math.sqrt(2 ** (1 / 3) - 1);

interface Tf { b: [number, number, number]; a: [number, number] }

function biquad(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): Tf {
  return { b: [b0 / a0, b1 / a0, b2 / a0], a: [a1 / a0, a2 / a0] };
}

export function transfer(f: FilterSpec, rate: number): Tf[] {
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
      return [biquad(1, -2 * cs, 1, 1 + al, -2 * cs, 1 - al)];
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

/** Фазова затримка ланцюга на низькій частоті, мс: саме вона псує відгук. */
export function delayMs(filters: FilterSpec[], rate: number, atHz = 15): number {
  let d = 0;
  for (const f of filters) d += -respond(transfer(f, rate), atHz, rate).phase / (2 * Math.PI * atHz);
  return d * 1000;
}

/** Добротність notch за центром і зрізом, як filterGetNotchQ(). */
export const notchQ = (center: number, cutoff: number): number => (center * cutoff) / (center * center - cutoff * cutoff);

export function applyToPsd(p: ArrayLike<number>, df: number, filters: FilterSpec[], rate: number): Float64Array {
  const out = Float64Array.from(p);
  for (const f of filters) {
    const tf = transfer(f, rate);
    for (let k = 1; k < out.length; k++) out[k]! *= respond(tf, k * df, rate).mag ** 2;
  }
  return out;
}
