import { heuristic, nodata, ok, type Rule } from './types.ts';

/** Частка напруги, що губиться на опорі пака й проводів за найбільшого струму. */
export const rule: Rule = {
  id: 'battery-resistance', stacks: ['ardupilot', 'betaflight'], group: 'power',
  sources: [heuristic],
  run: ({ a }) => {
    const p = a.power;
    if (!p) return nodata('battery');
    if (p.maxAmps === null) return nodata('current');
    if (!p.resistance || p.resistance.r2 < 0.3) return nodata('loadChange');
    // Одна банка з малим роз'ємом просідає сильніше навіть справна: межа для 1S м'якша
    const limit = p.cells === 1 ? 25 : 18;
    const loss = ((p.maxAmps * p.resistance.ohm) / p.start) * 100;
    const e = [{ label: 'sagShare', value: loss, unit: '%', digits: 0, threshold: { cmp: '>' as const, value: limit }, view: 'power' as const, channel: 'vbat' }, { label: 'packOhm', value: p.resistance.ohm * 1000, unit: 'mΩ', digits: 0, view: 'power' as const }];
    if (loss <= limit) return ok(...e);
    return { status: 'fired', severity: loss > limit + 10 ? 'critical' : 'warning', confidence: p.resistance.r2 > 0.8 ? 'high' : 'medium', why: p.resistance.r2 > 0.8 ? 'clean' : 'noisy', vars: { ohm: Math.round(p.resistance.ohm * 1000) }, evidence: e };
  },
};
