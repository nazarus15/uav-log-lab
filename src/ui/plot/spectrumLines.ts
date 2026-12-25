import { db, type Psd } from '../../dsp/spectrum.ts';
import type { Line } from './types.ts';

/** Спектр у дБ, стиснутий до читабельної кількості точок зі збереженням піків. */
export function spectrumLine(id: string, label: string, color: number, p: { df: number; p: ArrayLike<number> }, fmax: number, points = 700, dash = false): Line {
  const n = Math.min(p.p.length - 1, Math.floor(fmax / p.df));
  const k = Math.max(1, Math.ceil(n / points));
  const x: number[] = [], y: number[] = [];
  for (let i = 1; i <= n; i += k) {
    let m = 0, at = i;
    for (let j = i; j < Math.min(i + k, n + 1); j++) if (p.p[j]! > m) {
      m = p.p[j]!;
      at = j;
    }
    x.push(at * p.df);
    y.push(db(m));
  }
  return { id, label, color, x, y, ...(dash ? { dash } : {}) };
}

/** Нижня межа шкали: 70 дБ нижче від піка, щоб порожнеча не стискала корисне. */
export function dbRange(lines: Line[]): [number, number] {
  let hi = -Infinity, lo = Infinity;
  for (const l of lines) for (let i = 0; i < l.y.length; i++) {
    hi = Math.max(hi, l.y[i]!);
    lo = Math.min(lo, l.y[i]!);
  }
  if (!Number.isFinite(hi)) return [-60, 0];
  return [Math.max(lo - 2, hi - 72), hi + 4];
}

export type AnyPsd = Psd;
