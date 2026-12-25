import type { Envelope } from '../workers/protocol.ts';
import { lowerBound } from './series.ts';
import type { Channel } from './types.ts';

const BLOCK = 256;
interface Blocks { min: Float32Array; max: Float32Array }
const cache = new WeakMap<Float32Array, Blocks>();

/** Мінімуми й максимуми блоків по 256 точок: щоб перемальовувати мільйони точок без повного проходу. */
function blocks(v: Float32Array): Blocks {
  let b = cache.get(v);
  if (b) return b;
  const n = Math.ceil(v.length / BLOCK);
  b = { min: new Float32Array(n), max: new Float32Array(n) };
  for (let k = 0; k < n; k++) {
    let lo = Infinity, hi = -Infinity;
    const end = Math.min(v.length, (k + 1) * BLOCK);
    for (let i = k * BLOCK; i < end; i++) {
      const x = v[i]!;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    b.min[k] = lo;
    b.max[k] = hi;
  }
  cache.set(v, b);
  return b;
}

export function envelope(c: Channel, t0: number, t1: number, bins: number): Envelope {
  const a = Math.max(0, lowerBound(c.t, t0) - 1);
  const b = Math.min(c.t.length, lowerBound(c.t, t1) + 1);
  const n = b - a;
  const gap = c.t.length > 1 ? Math.max(1.5, (5 * (c.t[c.t.length - 1]! - c.t[0]!)) / c.t.length) : 1.5;
  const base = { id: c.id, unit: c.unit, gap };
  if (n <= bins * 2) {
    const v = c.v.slice(a, b);
    return { ...base, t: c.t.slice(a, b), min: v, max: v, exact: true };
  }
  const bl = blocks(c.v);
  const t: number[] = [], lo: number[] = [], hi: number[] = [];
  const dt = (t1 - t0) / bins;
  let i = a;
  for (let k = 0; k < bins && i < b; k++) {
    const end = k === bins - 1 ? b : Math.min(b, lowerBound(c.t, t0 + (k + 1) * dt));
    if (end <= i) continue;
    let mn = Infinity, mx = -Infinity;
    const at = i;
    while (i < end) {
      if (i % BLOCK === 0 && i + BLOCK <= end) {
        const q = i / BLOCK;
        if (bl.min[q]! < mn) mn = bl.min[q]!;
        if (bl.max[q]! > mx) mx = bl.max[q]!;
        i += BLOCK;
      } else {
        const x = c.v[i]!;
        if (x < mn) mn = x;
        if (x > mx) mx = x;
        i++;
      }
    }
    if (mn <= mx) {
      t.push((c.t[at]! + c.t[end - 1]!) / 2);
      lo.push(mn);
      hi.push(mx);
    }
  }
  return { ...base, t: Float64Array.from(t), min: Float32Array.from(lo), max: Float32Array.from(hi), exact: false };
}
