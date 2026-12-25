import { ch, longest, spans, stats } from '../model/series.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

/** Межа гіроскопа ±2000 °/с: біля неї датчик обрізає сигнал. */
export const rule: Rule = {
  id: 'bf-gyro-saturation', stacks: ['betaflight'], group: 'control',
  sources: [heuristic],
  run: ({ m, a }) => {
    const list = ['roll', 'pitch', 'yaw'].map((k) => ch(m, `gyroRaw.${k}`, a.range) ?? ch(m, `gyro.${k}`, a.range)).filter((c) => c !== null);
    if (!list.length) return nodata('gyro');
    const w = list.map((c) => ({ c, s: stats(c.v) })).map((x) => ({ ...x, top: Math.max(x.s.max, -x.s.min) })).sort((p, q) => q.top - p.top)[0]!;
    const e = { label: 'gyroPeak', value: w.top, unit: '°/s', digits: 0, threshold: { cmp: '>' as const, value: 1950 }, view: 'timeline' as const, channel: w.c.id };
    if (w.top <= 1950) return ok(e);
    return { status: 'fired', severity: 'critical', confidence: 'high', why: 'direct', evidence: [{ ...e, ...(longest(spans(w.c, (v) => Math.abs(v) > 1950, 0, 0.1)) ?? {}) }] };
  },
};
