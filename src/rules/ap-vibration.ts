import { ch, longest, spans, stats, within } from '../model/series.ts';
import { nodata, ok, wiki, type Evidence, type Rule } from './types.ts';

/** Рівень VIBE: 30 м/с² — межа прийнятного, 60 м/с² — майже завжди проблеми. */
export const rule: Rule = {
  id: 'ap-vibration', stacks: ['ardupilot'], group: 'vibration', params: ['INS_ACCEL_FILTER'],
  sources: [wiki('common-measuring-vibration', 'Measuring Vibration')],
  run: ({ m, a }) => {
    const axes = (['x', 'y', 'z'] as const).map((k) => ch(m, `vibe.${k}`, a.range)).filter((c) => c !== null);
    if (!axes.length || !a.air.length) return nodata('vibe');
    const worst = axes.map((c) => ({ c, s: stats(within(c, a.air).v) })).sort((p, q) => q.s.p95 - p.s.p95)[0]!;
    const e: Evidence = { label: 'vibeP95', value: worst.s.p95, unit: 'm/s²', digits: 0, threshold: { cmp: '>', value: 30 }, view: 'vibration', channel: worst.c.id };
    if (worst.s.p95 <= 30) return ok(e);
    const limit = worst.s.p95 > 60 ? 60 : 30;
    const at = longest(spans(worst.c, (v) => v > limit, 0.2, 1));
    return {
      status: 'fired', severity: worst.s.p95 > 60 ? 'critical' : 'warning', confidence: 'high', why: limit === 60 ? 'severe' : 'direct',
      ...(m.vehicle === 'copter' ? {} : { alt: 'plane' }),
      vars: { axis: worst.c.id.slice(-1).toUpperCase(), value: Math.round(worst.s.p95) },
      evidence: [{ ...e, ...(at ?? {}) }, { label: 'vibeMax', value: worst.s.max, unit: 'm/s²', digits: 0, view: 'vibration', channel: worst.c.id }],
    };
  },
};
