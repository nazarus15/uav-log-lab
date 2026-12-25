export interface Line {
  id: string;
  label: string;
  /** Номер місця в палітрі 1..8; 0 — нейтральний сірий. */
  color: number;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  /** Верхня межа: малюємо смугу між y та y2. */
  y2?: ArrayLike<number>;
  /** Точки, розділені більшою відстанню, не зʼєднуємо. */
  gap?: number;
  dash?: boolean;
  /** Напівпрозора смуга без лінії: розкид оцінки. */
  soft?: boolean;
  /** Ступінчастий сигнал: стан тримається до наступної точки. */
  step?: boolean;
}

export interface Mark {
  x: number;
  label: string;
  tone: 'critical' | 'warning' | 'neutral';
}

export interface Band {
  x0: number;
  x1: number;
  tone: 'critical' | 'warning' | 'neutral';
}

export interface PlotSpec {
  title: string;
  lines: Line[];
  x: [number, number];
  y?: [number, number];
  unit: string;
  digits?: number;
  marks?: Mark[];
  bands?: Band[];
  /** Горизонтальні межі. */
  limits?: { y: number; label: string }[];
  /** Однаковий масштаб осей: траєкторія. */
  square?: boolean;
}

export const PAD = { l: 52, r: 10, t: 10, b: 22 };

export function ticks(a: number, b: number, want: number): number[] {
  const span = b - a;
  if (!(span > 0) || !Number.isFinite(span)) return [];
  const raw = span / Math.max(1, want);
  const p = 10 ** Math.floor(Math.log10(raw));
  const at = (step: number): number[] => {
    const out: number[] = [];
    for (let k = Math.ceil(a / step - 1e-9); k * step <= b + step * 1e-6; k++) out.push(k * step);
    return out;
  };
  // За однією поділкою масштаб не прочитати: беремо дрібніший крок, доки їх не стане хоча б дві
  const steps = [10, 5, 2, 1, 0.5, 0.2, 0.1].map((k) => k * p);
  const from = steps.findLastIndex((s) => s >= raw * (1 - 1e-9));
  return steps.slice(Math.max(0, from)).map(at).find((t) => t.length >= Math.min(3, want)) ?? at(steps[steps.length - 1]!);
}

/** Поділки часу: 1, 2, 5, 10, 15, 30 с, хвилини. */
export function timeTicks(a: number, b: number, want: number): number[] {
  const raw = (b - a) / Math.max(1, want);
  if (raw < 1) return ticks(a, b, want);
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600].find((s) => s >= raw) ?? 7200;
  const out: number[] = [];
  for (let k = Math.ceil(a / step); k * step <= b; k++) out.push(k * step);
  return out;
}

export const tickDigits = (list: number[]): number => {
  const step = list.length > 1 ? Math.abs(list[1]! - list[0]!) : Math.abs(list[0] ?? 1);
  return step >= 1 || step === 0 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9));
};

export function yRange(s: PlotSpec): [number, number] {
  if (s.y) return s.y;
  let lo = Infinity, hi = -Infinity;
  for (const l of s.lines) for (const arr of l.y2 ? [l.y, l.y2] : [l.y]) for (let i = 0; i < arr.length; i++) {
    const x = l.x[i]!;
    if (x < s.x[0] || x > s.x[1]) continue;
    const v = arr[i]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  for (const l of s.limits ?? []) {
    // Межу показуємо, якщо вона не стискає графік більш ніж удвічі
    if (Number.isFinite(lo) && l.y > hi && l.y - lo < (hi - lo) * 2.2) hi = l.y;
    if (Number.isFinite(lo) && l.y < lo && hi - l.y < (hi - lo) * 2.2) lo = l.y;
  }
  if (!(hi >= lo)) return [0, 1];
  if (hi === lo) return [lo - Math.max(0.5, Math.abs(lo) * 0.05), hi + Math.max(0.5, Math.abs(hi) * 0.05)];
  const pad = (hi - lo) * 0.06;
  return [lo >= 0 && lo < (hi - lo) * 0.35 ? 0 : lo - pad, hi + pad];
}

/** Індекс точки, найближчої до x. */
export function nearest(x: ArrayLike<number>, at: number): number {
  let a = 0, b = x.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (x[m]! < at) a = m + 1;
    else b = m;
  }
  if (a > 0 && (a === x.length || at - x[a - 1]! < x[a]! - at)) a--;
  return a;
}
