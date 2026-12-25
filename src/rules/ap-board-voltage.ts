import { ch, stats, within } from '../model/series.ts';
import { nodata, ok, wiki, type Rule } from './types.ts';

/** Коливання живлення плати: 0,10–0,15 В звичайні, більше — ознака пульсацій. */
export const rule: Rule = {
  id: 'ap-board-voltage', stacks: ['ardupilot'], group: 'power',
  sources: [wiki('common-diagnosing-problems-using-logs', 'Diagnosing problems: power')],
  run: ({ m, a }) => {
    const c = ch(m, 'vcc', a.range);
    if (!c || !a.air.length) return nodata('vcc');
    const s = stats(within(c, a.air).v);
    if (s.max < 1) return nodata('vcc'); // плата не міряє Vcc і пише нуль
    const swing = s.max - s.min;
    const e = { label: 'vccSwing', value: swing, unit: 'V', digits: 2, threshold: { cmp: '>' as const, value: 0.15 }, view: 'power' as const, channel: 'vcc' };
    const low = { label: 'vccMin', value: s.min, unit: 'V', digits: 2, view: 'power' as const, channel: 'vcc' };
    if (swing <= 0.15) return ok(e, low);
    return { status: 'fired', severity: swing > 0.3 || s.min < 4.6 ? 'critical' : 'warning', confidence: 'high', why: 'direct', evidence: [e, low] };
  },
};
