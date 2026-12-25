import type { Analysis } from '../dsp/analyze.ts';
import { bandRms } from '../dsp/spectrum.ts';
import type { ParamDiff } from '../model/paramFile.ts';
import type { Stack } from '../model/types.ts';

export type MetricId = 'noise' | 'dNoise' | 'vibe' | 'overshoot' | 'rise' | 'track' | 'delay' | 'resistance' | 'hoverAmps' | 'spread' | 'saturated';

export interface Metric {
  id: MetricId;
  unit: string;
  digits: number;
  a: number;
  b: number;
  /** Різниця, меншу за яку вважаємо розкидом між польотами. */
  tolerance: number;
  /** `trade` — свідомий обмін: наростання змінилося у зворотний бік до перерегулювання. */
  verdict: 'better' | 'worse' | 'same' | 'trade';
}

export type Verdict = 'better' | 'worse' | 'same' | 'mixed' | 'incomparable';
export type Reason = 'stack' | 'craft' | 'short' | 'throttle' | 'sticks' | 'voltage' | 'noMetrics';

export interface Comparison {
  verdict: Verdict;
  reasons: Reason[];
  metrics: Metric[];
}

export interface Side {
  stack: Stack;
  craft: string;
  analysis: Analysis;
  vibe: number | null;
}

/** Відносний і абсолютний розкид між однаковими польотами. Евристика: див. docs/VALIDATION.md. */
const TOLERANCE: Record<MetricId, [number, number]> = {
  noise: [0.12, 0.15], dNoise: [0.12, 0.05], vibe: [0.15, 1], overshoot: [0, 4], rise: [0.1, 1.5], track: [0.1, 0.5], delay: [0.05, 0.15],
  resistance: [0.12, 2], hoverAmps: [0.06, 0.3], spread: [0.2, 3], saturated: [0.3, 1.5],
};
const UNITS: Record<MetricId, [string, number]> = {
  noise: ['°/s', 2], dNoise: ['%', 2], vibe: ['m/s²', 0], overshoot: ['%', 0], rise: ['ms', 0], track: ['°/s', 1], delay: ['ms', 2],
  resistance: ['mΩ', 0], hoverAmps: ['A', 1], spread: ['%', 0], saturated: ['%', 1],
};

const mean = (x: number[]): number | null => (x.length ? x.reduce((s, v) => s + v, 0) / x.length : null);

export function metricsOf(a: Analysis, vibe: number | null): Partial<Record<MetricId, number>> {
  const out: Partial<Record<MetricId, number>> = {};
  const set = (k: MetricId, v: number | null | undefined): void => {
    if (v !== null && v !== undefined && Number.isFinite(v)) out[k] = v;
  };
  set('noise', mean(a.spectra.filter((s) => s.axis !== 'yaw' && s.post).map((s) => bandRms(s.post!, 60, s.rate / 2))));
  set('dNoise', mean([a.dterm.roll, a.dterm.pitch].filter((p) => p !== null).map((p) => bandRms(p, 60, a.dterm.rate / 2))));
  set('vibe', vibe);
  const steps = [a.steps.roll, a.steps.pitch].flatMap((s) => (s?.ok && s.step.quality !== 'poor' ? [s.step] : []));
  set('overshoot', mean(steps.map((s) => s.overshoot * 100)));
  set('rise', mean(steps.map((s) => s.riseMs)));
  set('track', mean([a.tracking.roll, a.tracking.pitch].filter((t) => t !== null).map((t) => t.err.rms)));
  set('delay', a.filterDelayMs);
  set('resistance', a.power?.resistance && a.power.resistance.r2 > 0.5 ? a.power.resistance.ohm * 1000 : null);
  set('hoverAmps', a.power?.hoverAmps);
  set('spread', a.motors?.mean.length ? a.motors.spreadPct : null);
  set('saturated', a.motors ? a.motors.saturated * 100 : null);
  return out;
}

export function compare(x: Side, y: Side): Comparison {
  const reasons: Reason[] = [];
  const A = x.analysis, B = y.analysis;
  if (x.stack !== y.stack) reasons.push('stack');
  if (x.craft && y.craft && x.craft !== y.craft) reasons.push('craft');
  if (A.airSeconds < 10 || B.airSeconds < 10) reasons.push('short');
  if (A.hoverThrottle !== null && B.hoverThrottle !== null && Math.abs(A.hoverThrottle - B.hoverThrottle) > 0.12) reasons.push('throttle');
  const sticks = (a: Analysis): number => mean([a.tracking.roll, a.tracking.pitch].filter((t) => t !== null).map((t) => t.sp.rms)) ?? 0;
  const sa = sticks(A), sb = sticks(B);
  if (Math.max(sa, sb) > 10 && Math.max(sa, sb) / Math.max(1, Math.min(sa, sb)) > 2) reasons.push('sticks');
  if (A.power && B.power && Math.abs(A.power.start - B.power.start) / A.power.start > 0.1) reasons.push('voltage');

  const ma = metricsOf(A, x.vibe), mb = metricsOf(B, y.vibe);
  const metrics: Metric[] = [];
  for (const id of Object.keys(UNITS) as MetricId[]) {
    const a = ma[id], b = mb[id];
    if (a === undefined || b === undefined) continue;
    const [rel, abs] = TOLERANCE[id];
    const tolerance = Math.max(abs, rel * Math.max(a, b));
    metrics.push({ id, unit: UNITS[id][0], digits: UNITS[id][1], a, b, tolerance, verdict: Math.abs(a - b) <= tolerance ? 'same' : b < a ? 'better' : 'worse' });
  }
  if (!metrics.length) reasons.push('noMetrics');
  if (reasons.length) return { verdict: 'incomparable', reasons, metrics };
  // Повільніше наростання саме по собі не погіршення, якщо зменшилося перерегулювання: це свідомий обмін
  const over = metrics.find((m) => m.id === 'overshoot'), rise = metrics.find((m) => m.id === 'rise');
  if (over && rise && over.verdict !== 'same' && rise.verdict !== 'same' && over.verdict !== rise.verdict) rise.verdict = 'trade';
  const better = metrics.some((m) => m.verdict === 'better'), worse = metrics.some((m) => m.verdict === 'worse');
  return { verdict: better && worse ? 'mixed' : better ? 'better' : worse ? 'worse' : 'same', reasons, metrics };
}

/** Чи можна привʼязати різницю до однієї зміни. Той самий член PID на кількох осях — одна зміна, а P і D однієї осі — дві. */
export function changeCount(diff: ParamDiff[]): number {
  return new Set(diff.map((d) => d.name.replace(/^d_max_(roll|pitch|yaw)$/, 'd_$1').replace(/^(p|i|d|f)_(roll|pitch|yaw)$/, '$1').replace(/^(ATC_RAT|ATC_ANG)_(RLL|PIT|YAW)_/, '$1_'))).size;
}

/**
 * Зсув, за якого два записи газу найкраще збігаються, с. Обидва ряди з однаковим кроком dt.
 * r — кореляція Пірсона на спільному відрізку: низька означає, що маневри різні.
 */
export function alignManoeuvres(a: Float32Array, b: Float32Array, dt: number): { shift: number; r: number } | null {
  const least = Math.round(10 / dt);
  if (a.length < least || b.length < least) return null;
  let best = { shift: 0, r: -1 };
  for (let k = -(b.length - least); k <= a.length - least; k++) {
    const i0 = Math.max(0, k), i1 = Math.min(a.length, b.length + k);
    const n = i1 - i0;
    if (n < least || n < 0.5 * Math.min(a.length, b.length)) continue;
    let sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let i = i0; i < i1; i++) {
      const p = a[i]!, q = b[i - k]!;
      sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q;
    }
    const d = Math.sqrt(Math.max(1e-12, (aa - (sa * sa) / n) * (bb - (sb * sb) / n)));
    const r = (ab - (sa * sb) / n) / d;
    if (r > best.r) best = { shift: k * dt, r };
  }
  return best;
}
