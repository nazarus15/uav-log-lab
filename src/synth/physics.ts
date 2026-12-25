/**
 * Спрощена фізика польоту для синтетичних логів. Мета — не реалізм, а відома відповідь:
 * власна частота, затримка, частота резонансу й опір батареї задаються, а аналіз має їх знайти.
 */
import { rng } from './bytes.ts';

export interface Craft {
  poles: number;
  cells: number;
  /** Ємність, мА·год. */
  capacity: number;
  /** Внутрішній опір пака, Ом. */
  resistance: number;
  /** Струм за повного газу, А. */
  maxCurrent: number;
  idleHz: number;
  maxHz: number;
  hover: number;
  blades: number;
  chemistry: 'liion' | 'lipo' | 'lihv';
}

export const CRAFTS = {
  mark4: { poles: 14, cells: 6, capacity: 14700, resistance: 0.045, maxCurrent: 95, idleHz: 22, maxHz: 235, hover: 0.34, blades: 3, chemistry: 'liion' },
  meteor75: { poles: 12, cells: 1, capacity: 550, resistance: 0.055, maxCurrent: 17, idleHz: 90, maxHz: 760, hover: 0.42, blades: 3, chemistry: 'lihv' },
} satisfies Record<string, Craft>;

/** Напруга спокою на банку від рівня заряду (узагальнені криві, лише для синтетики). */
export function restVoltage(chem: Craft['chemistry'], soc: number): number {
  const curves: Record<Craft['chemistry'], number[]> = {
    liion: [2.8, 3.25, 3.42, 3.52, 3.6, 3.66, 3.74, 3.83, 3.93, 4.04, 4.18],
    lipo: [3.27, 3.61, 3.69, 3.73, 3.77, 3.8, 3.85, 3.92, 4.0, 4.1, 4.2],
    lihv: [3.3, 3.63, 3.71, 3.75, 3.79, 3.83, 3.9, 3.98, 4.08, 4.2, 4.34],
  };
  const c = curves[chem];
  const x = Math.min(0.99999, Math.max(0, soc)) * 10;
  const k = Math.floor(x);
  return c[k]! + (c[k + 1]! - c[k]!) * (x - k);
}

export class Pt1 {
  y = 0;
  private readonly k: number;
  constructor(hz: number, dt: number) {
    const w = 2 * Math.PI * hz * dt;
    this.k = w / (w + 1);
  }
  step(x: number): number {
    this.y += this.k * (x - this.y);
    return this.y;
  }
}

/** Вузькосмуговий шум: білий шум крізь резонатор другого порядку, нормований до одиничного СКВ. */
/** Biquad у прямій формі 1 зі змінними коефіцієнтами: генератор не бере код із `dsp`. */
export class Biquad {
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  private c = [1, 0, 0, 0, 0];
  /** LPF другого порядку з Q = 1/√2 (Filter/LowPassFilter2p). */
  lowpass(hz: number, dt: number): this {
    const o = Math.tan(Math.PI * hz * dt), k = 1 + Math.SQRT2 * o + o * o;
    this.c = [(o * o) / k, (2 * o * o) / k, (o * o) / k, (2 * (o * o - 1)) / k, (1 - Math.SQRT2 * o + o * o) / k];
    return this;
  }
  /** Notch з кінцевим ослабленням (Filter/NotchFilter.cpp). */
  notch(hz: number, q: number, attDb: number, dt: number): this {
    const A2 = 10 ** (-attDb / 20), w = 2 * Math.PI * hz * dt, al = Math.sin(w) / (2 * q), k = 1 + al;
    this.c = [(1 + al * A2) / k, (-2 * Math.cos(w)) / k, (1 - al * A2) / k, (-2 * Math.cos(w)) / k, (1 - al) / k];
    return this;
  }
  step(x: number): number {
    const c = this.c;
    const y = c[0]! * x + c[1]! * this.x1 + c[2]! * this.x2 - c[3]! * this.y1 - c[4]! * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

export class Resonator {
  private y1 = 0;
  private y2 = 0;
  private readonly a1: number;
  private readonly a2: number;
  private readonly g: number;
  constructor(hz: number, q: number, dt: number) {
    const w = 2 * Math.PI * hz * dt;
    const r = Math.exp(-w / (2 * q));
    this.a1 = 2 * r * Math.cos(w);
    this.a2 = -r * r;
    const c = Math.cos(w);
    this.g = Math.sqrt(((1 - r * r) * ((1 + r * r) ** 2 - 4 * r * r * c * c)) / (1 + r * r));
  }
  step(white: number): number {
    const y = this.g * white + this.a1 * this.y1 + this.a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Замкнений контур кутової швидкості: система другого порядку плюс чиста затримка. */
export class RateLoop {
  y = 0;
  private v = 0;
  private readonly delay: Float64Array;
  private at = 0;
  private readonly wn: number;
  private readonly zeta: number;
  private readonly dt: number;
  constructor(hz: number, zeta: number, delayMs: number, dt: number) {
    this.wn = 2 * Math.PI * hz;
    this.zeta = zeta;
    this.dt = dt;
    this.delay = new Float64Array(Math.max(1, Math.round(delayMs / 1000 / dt)));
  }
  step(target: number, disturbance = 0): number {
    const r = this.delay[this.at]!;
    this.delay[this.at] = target;
    this.at = (this.at + 1) % this.delay.length;
    this.v += (this.wn * this.wn * (r - this.y) - 2 * this.zeta * this.wn * this.v + disturbance) * this.dt;
    this.y += this.v * this.dt;
    return this.y;
  }
}

/** Команди пілота: поодинокі поштовхи по осях, згладжені як після RC smoothing. */
export class Pilot {
  readonly out = [0, 0, 0];
  private readonly target = [0, 0, 0];
  private readonly next = [2.5, 2.8, 3.3];
  private readonly f: Pt1[][];
  private readonly r: ReturnType<typeof rng>;
  private readonly amp: number;
  private readonly end: number;
  constructor(seed: number, amp: number, end: number, dt: number, smoothHz = 35) {
    this.r = rng(seed ^ 0x51ed);
    this.amp = amp;
    this.end = end;
    this.f = [0, 1, 2].map(() => [new Pt1(smoothHz, dt), new Pt1(smoothHz, dt)]);
  }
  step(t: number): number[] {
    for (let a = 0; a < 3; a++) {
      if (t >= this.next[a]!) {
        const busy = this.target[a] !== 0;
        const mag = this.amp * (0.35 + 0.65 * this.r.uniform()) * (a === 2 ? 0.5 : 1);
        this.target[a] = busy || t > this.end ? 0 : (this.r.uniform() < 0.5 ? -mag : mag);
        this.next[a] = t + (busy ? 0.35 + 0.9 * this.r.uniform() : 0.18 + 0.22 * this.r.uniform());
      }
      this.out[a] = this.f[a]![1]!.step(this.f[a]![0]!.step(this.target[a]!));
    }
    return this.out;
  }
}

/** Профіль газу 0..1: зліт, висіння, повільні розгони, короткі ривки, посадка. */
export function throttleAt(t: number, seconds: number, hover: number, style: 'mixed' | 'hover'): number {
  if (t < 1) return 0.02;
  if (t > seconds - 1) return 0.02;
  const up = Math.min(1, (t - 1) / 1.2) * Math.min(1, (seconds - 1 - t) / 1.5);
  let x = hover + 0.02 * Math.sin(t * 1.3);
  if (style === 'mixed' && t < seconds - 11) {
    const phase = t % 14;
    if (phase > 5 && phase < 9) x += (0.75 - hover) * Math.sin(((phase - 5) / 4) * Math.PI) ** 2;
    if (phase > 11 && phase < 12) x += 0.5 * Math.sin((phase - 11) * Math.PI);
  }
  return Math.min(1, x) * up + 0.02 * (1 - up);
}

export const motorHz = (c: Craft, cmd: number): number => (cmd <= 0 ? 0 : c.idleHz + (c.maxHz - c.idleHz) * Math.sqrt(Math.min(1, cmd)));
export const currentAt = (c: Craft, cmd: number): number => 0.4 + c.maxCurrent * Math.max(0, cmd) ** 1.6;
