import type { CraftProfile, FlightModel, HighRate } from '../model/types.ts';
import { param, paramAt } from '../model/types.ts';
import { airborne, ch, channelGroup, resample, sampleRate, slice, stats, valueAt, within, type Range, type Stats } from '../model/series.ts';
import { hann, prevPow2 } from './fft.ts';
import { classifyNoise, correlation, throttleMap, welch, windowPsd, type Frame, type NoiseReport, type Psd } from './spectrum.ts';
import { phaseDelay, stepResponse, type StepResult } from './step.ts';
import { delayMs, dynCutoff, notchQ, type FilterSpec, type Moment, type Track } from './filters.ts';

export const AXES = ['roll', 'pitch', 'yaw'] as const;
export type Axis = (typeof AXES)[number];
export const HEAT_BINS = 25;

export interface AxisSpectrum {
  axis: Axis;
  rate: number;
  pre: Psd | null;
  post: Psd | null;
  noise: NoiseReport | null;
  /** Теплова карта сигналу до фільтрів (або після, якщо іншого немає). */
  heat: { rows: (Float32Array | null)[]; df: number; stage: 'pre' | 'post' } | null;
  /** Вибірка вікон до фільтрів для симулятора: фільтри на борту щомиті інші. */
  moments: Moment[];
}

export interface Resistance {
  ohm: number;
  r2: number;
}

export interface PowerReport {
  cells: number | null;
  start: number;
  end: number;
  min: number;
  minAt: number;
  minCell: number | null;
  /** Найглибше просідання під навантаженням відносно напруги без навантаження, В. */
  sag: number;
  resistance: Resistance | null;
  usedMah: number | null;
  hoverAmps: number | null;
  maxAmps: number | null;
  /** Хвилин до порога за темпом витрати цього польоту. */
  minutesLeft: number | null;
}

export interface MotorReport {
  /** Середній вихід кожного мотора на рівних відрізках, %. */
  mean: number[];
  spreadPct: number;
  highest: number;
  /** Частка часу в повітрі, коли хоч один мотор на верхній межі. */
  saturated: number;
  lowSaturated: number;
}

export interface Analysis {
  range: Range;
  air: Range[];
  airSeconds: number;
  hoverThrottle: number | null;
  spectra: AxisSpectrum[];
  dterm: { rate: number; roll: Psd | null; pitch: Psd | null };
  steps: Record<Axis, StepResult | null>;
  tracking: Record<Axis, { err: Stats; sp: Stats } | null>;
  motors: MotorReport | null;
  power: PowerReport | null;
  /** Фільтри, налаштовані на борту, на медіанних обертах. */
  filters: FilterSpec[];
  filterRate: number;
  filterDelayMs: number | null;
  measuredDelayMs: number | null;
  medianMotorHz: number | null;
}

/** Середня частота обертання, Гц, у момент t. */
function motorHzAt(rpm: ReturnType<typeof channelGroup>): (t: number) => number {
  if (!rpm.length) return () => NaN;
  return (t) => rpm.reduce((s, c) => s + valueAt(c, t), 0) / rpm.length / 60;
}

export function analyze(m: FlightModel, range: Range | null, profile: CraftProfile | null, onProgress?: (f: number) => void): Analysis {
  const r = range ?? { t0: 0, t1: m.duration };
  const air = airborne(m, r);
  const airSeconds = air.reduce((s, a) => s + a.t1 - a.t0, 0);
  const thr = ch(m, 'throttle', r);
  const thrAir = thr && air.length ? within(thr, air) : null;
  const hoverThrottle = thrAir ? stats(thrAir.v).p50 : null;
  const rpm = channelGroup(m, 'rpm', r);
  const hzAt = motorHzAt(rpm);
  const motorsAt = (t: number): number[] => rpm.map((c) => valueAt(c, t) / 60).filter(Number.isFinite);
  const med = rpm.length && air.length ? stats(within(rpm[0]!, air).v).p50 / 60 : null;

  const spectra = AXES.map((axis, k) => {
    const s = axisSpectrum(m, r, air, axis, k, thr, hzAt, motorsAt);
    onProgress?.((k + 1) / 5);
    return s;
  });

  const steps = {} as Analysis['steps'];
  const tracking = {} as Analysis['tracking'];
  for (const axis of AXES) {
    const sp = ch(m, `setpoint.${axis}`, r);
    const gy = ch(m, `gyro.${axis}`, r);
    if (!sp || !gy || !air.length) {
      steps[axis] = null;
      tracking[axis] = null;
      continue;
    }
    const a = within(sp, air);
    const b = within(gy, air);
    // 1 кГц досить для відгуку контуру: вище — лише шум і зайва робота.
    const rate = sampleRate(sp);
    const k = Math.max(1, Math.floor(rate / 1000));
    const thin = (v: Float32Array): Float32Array => (k === 1 ? v : Float32Array.from({ length: Math.floor(v.length / k) }, (_, i) => v[i * k]!));
    const x = thin(a.v);
    const y = thin(b.v.length === a.v.length ? b.v : resample(b, a.t));
    steps[axis] = stepResponse(x, y, rate / k, m.stack === 'betaflight' ? 60 : 20, m.stack === 'betaflight' ? 500 : 1000);
    const err = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) err[i] = x[i]! - y[i]!;
    tracking[axis] = { err: stats(err), sp: stats(x) };
  }
  onProgress?.(0.85);

  const filterRate = m.stack === 'betaflight' ? 1e6 / (((param(m, 'looptime') ?? 125) || 125) * (param(m, 'pid_process_denom') || 1)) : m.highRate.find((h) => h.sensor === 'gyro')?.bursts[0]?.rate ?? 1000;
  const filters = boardFilters(m, med, hoverThrottle);
  let measured: number | null = null;
  const pre = ch(m, 'gyroRaw.roll', r);
  const post = ch(m, 'gyro.roll', r);
  if (pre && post && air.length && pre.t === post.t) {
    const a = within(pre, air);
    const b = within(post, air);
    measured = phaseDelay(a.v, b.v, sampleRate(pre), 15, 50);
  } else if (pre && post && air.length) {
    const a = within(pre, air);
    const b = within(post, air);
    if (a.v.length === b.v.length) measured = phaseDelay(a.v, b.v, sampleRate(pre), 15, 50);
  }
  const dSpec = (axis: Axis): Psd | null => {
    const d = ch(m, `pidD.${axis}`, r);
    if (!d || !air.length || m.stack !== 'betaflight') return null;
    return welch(within(d, air).v, sampleRate(d), 2048);
  };
  const out: Analysis = {
    range: r, air, airSeconds, hoverThrottle, spectra,
    dterm: { rate: m.channels.has('pidD.roll') ? sampleRate(m.channels.get('pidD.roll')!) : 0, roll: dSpec('roll'), pitch: dSpec('pitch') },
    steps, tracking, motors: motorReport(m, r, air), power: powerReport(m, r, air, hoverThrottle, profile),
    filters, filterRate, filterDelayMs: filters.length ? delayMs(filters, filterRate, 15, spectra[0]!.moments, spectra[0]!.pre?.df) : null, measuredDelayMs: measured, medianMotorHz: med,
  };
  onProgress?.(1);
  return out;
}

function axisSpectrum(m: FlightModel, r: Range, air: Range[], axis: Axis, k: number, thr: ReturnType<typeof ch>, hzAt: (t: number) => number, motorsAt: (t: number) => number[]): AxisSpectrum {
  const none: AxisSpectrum = { axis, rate: 0, pre: null, post: null, noise: null, heat: null, moments: [] };
  if (!air.length) return none;
  const thrAt = (t: number): number => (thr ? valueAt(thr, t) : NaN);
  let rate: number;
  let size: number;
  const frames: Record<'pre' | 'post', Frame[]> = { pre: [], post: [] };

  if (m.stack === 'betaflight') {
    const post = ch(m, `gyro.${axis}`, r);
    const pre = ch(m, `gyroRaw.${axis}`, r);
    const any = pre ?? post;
    if (!any) return none;
    rate = sampleRate(any);
    size = prevPow2(rate / 2);
    if (size < 64) return none;
    const w = hann(size);
    const budget = 500;
    const hop = Math.max(size / 2, Math.floor((air.reduce((s, a) => s + a.t1 - a.t0, 0) * rate) / budget));
    for (const [stage, c] of [['pre', pre], ['post', post]] as const) {
      if (!c) continue;
      for (const a of air) {
        const s = slice(c, a);
        for (let at = 0; at + size <= s.v.length; at += hop) {
          const t = s.t[at + size / 2]!;
          // Вікно з пропуском кадрів дає хибні частоти
          if (s.t[at + size - 1]! - s.t[at]! > (size / rate) * 1.05) continue;
          frames[stage].push({ t, p: Float32Array.from(windowPsd(s.v, at, size, rate, w)), throttle: thrAt(t), motorHz: hzAt(t) });
        }
      }
    }
  } else {
    const src = m.highRate.filter((h) => h.sensor === 'gyro');
    const usable = (h: HighRate): HighRate['bursts'] => h.bursts.filter((b) => b.t >= r.t0 && b.t <= r.t1 && air.some((a) => b.t >= a.t0 && b.t <= a.t1));
    const first = src.map(usable).find((b) => b.length);
    if (!first) return none;
    rate = first[0]!.rate;
    size = prevPow2(Math.min(first[0]!.axes[0].length, 2048));
    const w = hann(size);
    for (const h of src) {
      const list = usable(h);
      const skip = Math.max(1, Math.ceil(list.length / 500));
      list.forEach((b, i) => {
        if (i % skip || b.axes[k]!.length < size || Math.abs(b.rate - rate) > rate * 0.02) return;
        const t = b.t + size / rate / 2;
        frames[h.stage].push({ t, p: Float32Array.from(windowPsd(b.axes[k]!, 0, size, rate, w)), throttle: thrAt(t), motorHz: hzAt(t) });
      });
    }
  }
  const df = rate / size;
  const mean = (list: Frame[]): Psd | null => {
    if (!list.length) return null;
    const p = new Float64Array(size / 2 + 1);
    for (const f of list) for (let i = 0; i < p.length; i++) p[i]! += f.p[i]! / list.length;
    return { df, p, windows: list.length };
  };
  const stage = frames.pre.length ? 'pre' : 'post';
  const every = Math.max(1, Math.ceil(frames.pre.length / 90));
  const fmin = m.stack === 'betaflight' ? 35 : 25;
  return {
    axis, rate, pre: mean(frames.pre), post: mean(frames.post),
    noise: frames[stage].length >= 6 ? classifyNoise(frames[stage], df, fmin, rate / 2) : null,
    heat: frames[stage].length ? { rows: throttleMap(frames[stage], HEAT_BINS).rows, df, stage } : null,
    moments: frames.pre.filter((_, i) => i % every === 0).map((f) => ({ p: f.p, throttle: f.throttle, motors: motorsAt(f.t) })),
  };
}

function motorReport(m: FlightModel, r: Range, air: Range[]): MotorReport | null {
  const motors = channelGroup(m, 'motor', r);
  if (motors.length < 3 || !air.length) return null;
  const grid = within(motors[0]!, air).t;
  const step = Math.max(1, Math.floor(grid.length / 60000));
  const t = step === 1 ? grid : Float64Array.from({ length: Math.floor(grid.length / step) }, (_, i) => grid[i * step]!);
  const cols = motors.map((c) => resample(c, t));
  const sp = AXES.map((a) => ch(m, `setpoint.${a}`, r)).filter((c) => c !== null).map((c) => resample(c, t));
  const sum = new Array<number>(cols.length).fill(0);
  let calm = 0, high = 0, low = 0;
  for (let i = 0; i < t.length; i++) {
    let top = -Infinity, bottom = Infinity;
    for (const c of cols) {
      top = Math.max(top, c[i]!);
      bottom = Math.min(bottom, c[i]!);
    }
    if (top >= 98.5) high++;
    if (bottom <= 6.5) low++;
    // Рівний політ: пілот майже не дає команд, жоден мотор не вперся в межу
    if (sp.some((s) => Math.abs(s[i]!) > 25) || top >= 98.5) continue;
    calm++;
    cols.forEach((c, k) => (sum[k]! += c[i]!));
  }
  const enough = calm > Math.max(50, t.length * 0.03);
  const mean = enough ? sum.map((s) => s / calm) : [];
  const avg = mean.reduce((a, b) => a + b, 0) / (mean.length || 1);
  return {
    mean, spreadPct: enough && avg > 0 ? ((Math.max(...mean) - Math.min(...mean)) / avg) * 100 : NaN, highest: enough ? mean.indexOf(Math.max(...mean)) : -1,
    saturated: high / t.length, lowSaturated: low / t.length,
  };
}

/** Нижня межа, до якої рахуємо запас, В на банку під навантаженням. */
export const RESERVE_CELL: Record<CraftProfile['chemistry'], number> = { liion: 3.0, lipo: 3.5, lihv: 3.5 };

function powerReport(m: FlightModel, r: Range, air: Range[], hover: number | null, profile: CraftProfile | null): PowerReport | null {
  const v = ch(m, 'vbat', r);
  if (!v || v.v.length < 10) return null;
  const i = ch(m, 'current', r);
  // 10 Гц з усередненням: шум АЦП не повинен визначати мінімум
  const smooth = averageTo(v, 10);
  let min = Infinity, minAt = 0;
  for (let k = 0; k < smooth.v.length; k++) if (smooth.v[k]! < min && smooth.v[k]! > 0.5) {
    min = smooth.v[k]!;
    minAt = smooth.t[k]!;
  }
  const n = smooth.v.length;
  const start = stats(smooth.v.subarray(0, Math.max(1, Math.min(5, n)))).p50;
  const end = stats(smooth.v.subarray(Math.max(0, n - 5))).p50;
  const cells = profile?.cells ?? m.cells;
  let resistance: Resistance | null = null;
  let sag = 0;
  let hoverAmps: number | null = null;
  let maxAmps: number | null = null;
  let used: number | null = null;
  // Повільний хід напруги спокою оцінюємо верхньою обвідною в ковзному вікні 12 с
  for (let k = 0; k < n; k++) {
    let top = 0;
    for (let j = Math.max(0, k - 60); j <= Math.min(n - 1, k + 60); j++) top = Math.max(top, smooth.v[j]!);
    sag = Math.max(sag, top - smooth.v[k]!);
  }
  if (i) {
    const cur = averageTo(i, 10, smooth.t);
    resistance = estimateResistance(smooth.t, smooth.v, cur.v);
    maxAmps = stats(cur.v).max;
    const mah = ch(m, 'mah', r);
    if (mah) used = mah.v[mah.v.length - 1]! - mah.v[0]!;
    const thr = ch(m, 'throttle', r);
    if (thr && hover !== null && air.length && m.vehicle === 'copter') {
      const tv = resample(thr, smooth.t);
      const pick = Array.from(cur.v).filter((_, k) => Math.abs(tv[k]! - hover) < Math.max(0.03, hover * 0.1));
      if (pick.length > 10) hoverAmps = stats(pick).p50;
    }
  }
  let minutesLeft: number | null = null;
  const airMin = air.reduce((s, a) => s + a.t1 - a.t0, 0) / 60;
  if (profile && cells && used !== null && used > 0 && airMin > 0.25) {
    // Запас рахуємо від ємності профілю мінус уже витрачене; 20 % лишаємо недоторканими.
    const total = m.channels.get('mah')?.v.at(-1) ?? used;
    minutesLeft = Math.max(0, (profile.capacityMah * 0.8 - total) / (used / airMin));
  }
  return { cells, start, end, min, minAt, minCell: cells ? min / cells : null, sag, resistance, usedMah: used, hoverAmps, maxAmps, minutesLeft };
}

function averageTo(c: { t: Float64Array; v: Float32Array }, hz: number, grid?: Float64Array): { t: Float64Array; v: Float32Array } {
  const t0 = c.t[0]!;
  const n = grid ? grid.length : Math.max(1, Math.floor((c.t[c.t.length - 1]! - t0) * hz));
  const t = grid ?? Float64Array.from({ length: n }, (_, k) => t0 + (k + 0.5) / hz);
  const v = new Float32Array(n);
  let j = 0;
  let last = c.v[0]!;
  for (let k = 0; k < n; k++) {
    const to = t[k]! + 0.5 / hz;
    let s = 0, m = 0;
    while (j < c.t.length && c.t[j]! < to) {
      if (Number.isFinite(c.v[j]!)) {
        s += c.v[j]!;
        m++;
      }
      j++;
    }
    if (m) last = s / m;
    v[k] = last;
  }
  return { t, v };
}

/** Опір з нахилу U(I) після вилучення повільного розряду (різниця з ковзним середнім 8 с). */
export function estimateResistance(t: Float64Array, v: Float32Array, i: Float32Array): Resistance | null {
  const n = v.length;
  const half = Math.round(4 * (n > 1 ? 1 / (t[1]! - t[0]!) : 10));
  if (n < half * 3) return null;
  const detrend = (x: Float32Array): Float64Array => {
    const acc = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) acc[k + 1] = acc[k]! + x[k]!;
    return Float64Array.from(x, (y, k) => {
      const a = Math.max(0, k - half), b = Math.min(n, k + half + 1);
      return y - (acc[b]! - acc[a]!) / (b - a);
    });
  };
  const dv = detrend(v), di = detrend(i);
  let xy = 0, xx = 0;
  for (let k = 0; k < n; k++) {
    xy += dv[k]! * di[k]!;
    xx += di[k]! * di[k]!;
  }
  const swing = Math.sqrt(xx / n);
  if (swing < Math.max(0.5, stats(i).max * 0.03)) return null; // струм майже не змінювався
  const ohm = -xy / xx;
  const c = correlation(dv, di);
  return ohm > 0 ? { ohm, r2: c * c } : null;
}

/** Ланцюг фільтрів гіроскопа, як він налаштований у прошивці. */
export function boardFilters(m: FlightModel, motorHz: number | null, hover: number | null): FilterSpec[] {
  const out: FilterSpec[] = [];
  const p = (n: string): number => param(m, n) ?? 0;
  if (m.stack === 'betaflight') {
    const kind = (n: string): FilterSpec['kind'] & ('pt1' | 'pt2' | 'pt3' | 'biquad') => (['pt1', 'biquad', 'pt2', 'pt3'] as const)[p(n)] ?? 'pt1';
    const dynMin = paramAt(m, 'gyro_lpf1_dyn_hz', 0) ?? 0;
    const dynMax = paramAt(m, 'gyro_lpf1_dyn_hz', 1) ?? 0;
    const expo = param(m, 'gyro_lpf1_dyn_expo') ?? 5;
    if (dynMin > 0) out.push({ kind: kind('gyro_lpf1_type'), hz: dynCutoff(hover ?? 0.3, dynMin, dynMax, expo), dyn: { min: dynMin, max: dynMax, expo } });
    else if (p('gyro_lpf1_static_hz') > 0) out.push({ kind: kind('gyro_lpf1_type'), hz: p('gyro_lpf1_static_hz') });
    if (p('gyro_lpf2_static_hz') > 0) out.push({ kind: kind('gyro_lpf2_type'), hz: p('gyro_lpf2_static_hz'), over: param(m, 'pid_process_denom') ?? 1 });
    for (const i of [0, 1]) {
      const hz = paramAt(m, 'gyro_notch_hz', i) ?? 0;
      const cut = paramAt(m, 'gyro_notch_cutoff', i) ?? 0;
      if (hz > 0 && cut > 0 && cut < hz) out.push({ kind: 'notch', hz, q: notchQ(hz, cut) });
    }
    if (p('rpm_filter_harmonics') > 0 && p('dshot_bidir') > 0 && motorHz) {
      const minHz = param(m, 'rpm_filter_min_hz') ?? 100, fadeHz = param(m, 'rpm_filter_fade_range_hz') ?? 50;
      for (let h = 1; h <= p('rpm_filter_harmonics'); h++) {
        const weight = (paramAt(m, 'rpm_filter_weights', h - 1) ?? 100) / 100;
        if (weight > 0) out.push({ kind: 'notch', hz: motorHz * h, q: (param(m, 'rpm_filter_q') ?? 500) / 100, track: { by: 'motors', order: h, minHz, fadeHz, weight } });
      }
    }
    // dynNotchInit(): за циклу, повільнішого за 2 кГц, фільтр не працює
    const loop = 1e6 / (((param(m, 'looptime') ?? 125) || 125) * (param(m, 'pid_process_denom') || 1));
    if (p('dyn_notch_count') > 0 && loop >= 2000) {
      const min = param(m, 'dyn_notch_min_hz') ?? 100, max = Math.min(loop / 2, Math.max(min, param(m, 'dyn_notch_max_hz') ?? 600));
      out.push({ kind: 'dynnotch', hz: (min + max) / 2, q: (param(m, 'dyn_notch_q') ?? 300) / 100, count: p('dyn_notch_count'), min, max });
    }
  } else {
    if (p('INS_GYRO_FILTER') > 0) out.push({ kind: 'biquad', hz: p('INS_GYRO_FILTER') });
    for (const pre of ['INS_HNTCH_', 'INS_HNTC2_']) {
      if (p(`${pre}ENABLE`) !== 1) continue;
      // INS_HNTCH_MODE: 0 — сталий, 1 — за газом, 2 і вище — за обертами чи FFT; OPTS біт 1 — notch на кожен мотор
      const mode = p(`${pre}MODE`), freq = p(`${pre}FREQ`), bw = p(`${pre}BW`), ref = p(`${pre}REF`);
      if (freq <= 0 || bw <= 0) continue;
      const minHz = freq * (param(m, `${pre}FM_RAT`) ?? 1);
      const by: Track['by'] | null = mode === 1 && ref > 0 ? 'throttle' : mode >= 2 && ref > 0 && motorHz ? (p(`${pre}OPTS`) & 2 ? 'motors' : 'mean') : null;
      const base = by === 'throttle' ? Math.max(minHz, freq * Math.sqrt((hover ?? ref) / ref)) : by ? Math.max(motorHz!, minHz) : freq;
      const mask = p(`${pre}HMNCS`) || 1;
      for (let h = 1; h <= 8; h++) if (mask & (1 << (h - 1))) out.push({
        kind: 'apnotch', hz: base * h, bw: (bw * base * h) / freq, att: p(`${pre}ATT`) || 40,
        ...(by ? { track: { by, order: h, minHz, fadeHz: 0, weight: 1, ...(by === 'throttle' ? { ref: { throttle: ref, hz: freq } } : {}) } } : {}),
      });
    }
  }
  return out;
}
