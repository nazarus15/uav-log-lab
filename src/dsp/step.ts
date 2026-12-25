import { fft, hann, nextPow2 } from './fft.ts';

export interface StepResponse {
  /** Час, мс. */
  t: Float32Array;
  y: Float32Array;
  /** Розкид між половинами даних: напівширина довіри. */
  spread: Float32Array;
  overshoot: number;
  /** Час до 50 % усталеного значення, мс. */
  delayMs: number;
  /** Час від 10 % до 90 %, мс. */
  riseMs: number;
  settled: number;
  windows: number;
  coherence: number;
  quality: 'good' | 'fair' | 'poor';
}

export type StepResult = { ok: true; step: StepResponse } | { ok: false; reason: 'calm' | 'short' | 'incoherent' | 'slow'; windows: number; maxInput: number; rate: number };

/** За меншої частоти запису відгук контуру (наростання 20–180 мс) — це кілька відліків, і перерегулювання вигадане. Евристика. */
export const MIN_STEP_RATE = 50;

/**
 * Step response через деконволюцію: оцінка H1 = Sxy / Sxx за усередненими крос-спектрами вікон,
 * де пілот справді рухав стіками, потім імпульсна характеристика та її інтеграл.
 * Ідея — PID-Analyzer (Plasmatree) і PIDtoolbox; усереднення спектрів замість усереднення кривих дає когерентність.
 */
export function stepResponse(input: Float32Array, output: Float32Array, rate: number, minInput: number, showMs = 500): StepResult {
  const size = nextPow2(rate * 2);
  const n = Math.min(input.length, output.length);
  let maxInput = 0;
  for (let i = 0; i < n; i++) maxInput = Math.max(maxInput, Math.abs(input[i]!));
  if (rate < MIN_STEP_RATE) return { ok: false, reason: 'slow', windows: 0, maxInput, rate };
  if (n < size * 2) return { ok: false, reason: 'short', windows: 0, maxInput, rate };
  const w = hann(size);
  const half = size / 2;
  const acc = [0, 1].map(() => ({ xx: new Float64Array(half + 1), yy: new Float64Array(half + 1), xr: new Float64Array(half + 1), xi: new Float64Array(half + 1), n: 0 }));
  // Спершу шукаємо вікна з рухом стіків. Понад 600 вікон точності не додають, тож беремо їх рівномірно за політ.
  const active: number[] = [];
  for (let at = 0; at + size <= n; at += size / 4) {
    let lo = Infinity, hi = -Infinity;
    for (let i = at; i < at + size; i++) {
      const x = input[i]!;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    if (hi - lo >= minInput) active.push(at);
  }
  const keep = Math.max(1, active.length / 600);
  let windows = 0;
  for (let q = 0; q < active.length; q += keep) {
    const at = active[Math.floor(q)]!;
    let mx = 0, my = 0;
    for (let i = at; i < at + size; i++) {
      mx += input[i]!;
      my += output[i]!;
    }
    mx /= size;
    my /= size;
    // Два дійсні сигнали за одне комплексне ШПФ
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      re[i] = (input[at + i]! - mx) * w[i]!;
      im[i] = (output[at + i]! - my) * w[i]!;
    }
    fft(re, im);
    const a = acc[Math.floor(windows / 4) & 1]!;
    for (let k = 0; k <= half; k++) {
      const j = (size - k) % size;
      const xr = (re[k]! + re[j]!) / 2, xi = (im[k]! - im[j]!) / 2;
      const yr = (im[k]! + im[j]!) / 2, yi = (re[j]! - re[k]!) / 2;
      a.xx[k]! += xr * xr + xi * xi;
      a.yy[k]! += yr * yr + yi * yi;
      a.xr[k]! += xr * yr + xi * yi;
      a.xi[k]! += xr * yi - xi * yr;
    }
    a.n++;
    windows++;
  }
  if (windows < 6) return { ok: false, reason: 'calm', windows, maxInput, rate };

  const len = Math.round((showMs / 1000) * rate), lead = Math.round(rate * 0.06);
  const solve = (parts: typeof acc): { y: Float64Array; coh: number } => {
    const re = new Float64Array(size), im = new Float64Array(size);
    let peak = 0, cw = 0, cs = 0;
    const get = (k: number, f: 'xx' | 'yy' | 'xr' | 'xi'): number => parts.reduce((s, p) => s + p[f][k]!, 0);
    for (let k = 1; k <= half; k++) peak = Math.max(peak, get(k, 'xx'));
    // Де когерентність зникає, стіки не мають енергії, і відношення спектрів — чистий шум.
    // Від цієї частоти H плавно зводимо до нуля протягом октави, інакше на кривій зʼявляються зубці.
    const reach = 4, from = Math.ceil((8 * size) / rate);
    let edge = half;
    for (let k = from; k < half - reach; k++) {
      let c = 0;
      for (let j = k - reach; j <= k + reach; j++) c += (get(j, 'xr') ** 2 + get(j, 'xi') ** 2) / (get(j, 'xx') * get(j, 'yy') || 1);
      if (c / (2 * reach + 1) < 0.2) {
        edge = k;
        break;
      }
    }
    const taper = (k: number): number => (k <= edge ? 1 : k >= 2 * edge ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * (k - edge)) / edge));
    for (let k = 0; k <= half; k++) {
      const xx = get(k, 'xx'), yy = get(k, 'yy'), xr = get(k, 'xr'), xi = get(k, 'xi');
      const d = (xx + peak * 1e-5) / taper(k);
      re[k] = xr / d;
      im[k] = xi / d;
      if (k > 0 && k < half) {
        re[size - k] = re[k]!;
        im[size - k] = -im[k]!;
      }
      const f = (k * rate) / size;
      if (f >= 0.5 && f <= 15 && xx > peak * 1e-4) {
        cs += (xx * (xr * xr + xi * xi)) / (xx * yy || 1);
        cw += xx;
      }
    }
    // Нульовий бін знищено відніманням середнього: беремо сусідній.
    re[0] = re[1]!;
    fft(re, im, true);
    // Згладжування розмазує фронт трохи раніше нуля: зберігаємо й цей шматок, щоб виміряти наростання.
    const y = new Float64Array(lead + len);
    let s = 0;
    for (let i = 0; i < y.length; i++) y[i] = s += re[(i - lead + size) % size]!;
    return { y, coh: cw ? cs / cw : 0 };
  };
  const all = solve(acc);
  if (all.coh < 0.35) return { ok: false, reason: 'incoherent', windows, maxInput, rate };
  const halves = acc.map((a) => (a.n > 1 ? solve([a]).y : all.y));
  // Усталене значення — середнє на 200–500 мс
  const from = lead + Math.round(rate * 0.2), end = lead + len;
  let settled = 0;
  for (let i = from; i < end; i++) settled += all.y[i]!;
  settled /= Math.max(1, end - from);
  /** Перше перевищення рівня після відліку `at`, а з `dir = -1` — останнє перед ним, у відліках від нуля. */
  const cross = (lvl: number, at: number, dir: 1 | -1): number => {
    for (let i = at; i > 0 && i < end; i += dir) if (all.y[i]! >= lvl && all.y[i - 1]! < lvl) return i - 1 + (lvl - all.y[i - 1]!) / (all.y[i]! - all.y[i - 1]!) - lead;
    return NaN;
  };
  const mid = cross(0.5 * settled, 1, 1);
  const at = Math.max(1, Math.ceil(mid + lead));
  const delay = (mid * 1000) / rate, rise = ((cross(0.9 * settled, at, 1) - cross(0.1 * settled, at, -1)) * 1000) / rate;
  // Крива, що не доходить до рівня або не перетинає 10 і 90 %, — не відгук на команду
  if (!(settled > 0.3) || !(rise > 0) || !(delay >= 0)) return { ok: false, reason: 'incoherent', windows, maxInput, rate };
  let top = 0;
  for (let i = lead; i < end; i++) top = Math.max(top, all.y[i]!);
  const points = Math.min(500, len);
  const pick = (i: number): number => Math.min(len - 1, Math.round((i * (len - 1)) / (points - 1)));
  const spread = Float32Array.from({ length: points }, (_, i) => Math.abs(halves[0]![lead + pick(i)]! - halves[1]![lead + pick(i)]!) / 2);
  const worst = Math.max(...spread);
  const quality = windows >= 16 && all.coh > 0.8 && worst < 0.12 ? 'good' : all.coh > 0.55 && worst < 0.3 ? 'fair' : 'poor';
  return {
    ok: true,
    step: {
      t: Float32Array.from({ length: points }, (_, i) => (pick(i) * 1000) / rate),
      y: Float32Array.from({ length: points }, (_, i) => all.y[lead + pick(i)]!),
      spread, overshoot: Math.max(0, top / settled - 1), delayMs: delay, riseMs: rise,
      settled, windows, coherence: all.coh, quality,
    },
  };
}

/** Затримка між двома сигналами з нахилу фази крос-спектра у смузі, мс. Додатна — `b` відстає. */
export function phaseDelay(a: Float32Array, b: Float32Array, rate: number, f0: number, f1: number): number | null {
  const size = nextPow2(rate / 2);
  if (a.length < size * 4) return null;
  const w = hann(size);
  const half = size / 2;
  const xr = new Float64Array(half + 1), xi = new Float64Array(half + 1);
  for (let at = 0; at + size <= a.length; at += size / 2) {
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      re[i] = a[at + i]! * w[i]!;
      im[i] = b[at + i]! * w[i]!;
    }
    fft(re, im);
    for (let k = 1; k <= half; k++) {
      const j = size - k;
      const ar = (re[k]! + re[j]!) / 2, ai = (im[k]! - im[j]!) / 2;
      const br = (im[k]! + im[j]!) / 2, bi = (re[j]! - re[k]!) / 2;
      xr[k]! += ar * br + ai * bi;
      xi[k]! += ar * bi - ai * br;
    }
  }
  // Зважена регресія фази через нуль: φ = −2πfτ
  let num = 0, den = 0;
  for (let k = Math.ceil((f0 * size) / rate); k <= Math.min(half, (f1 * size) / rate); k++) {
    const f = (k * rate) / size;
    const mag = Math.hypot(xr[k]!, xi[k]!);
    num += mag * f * Math.atan2(xi[k]!, xr[k]!);
    den += mag * f * f;
  }
  return den > 0 ? (-num / den / (2 * Math.PI)) * 1000 : null;
}
