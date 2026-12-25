import { ch, longest, spans, stats } from '../model/series.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'radio-link', stacks: ['ardupilot', 'betaflight'], group: 'radio',
  sources: [heuristic],
  run: ({ m, a }) => {
    const lq = ch(m, 'lq', a.range);
    const usable = lq && stats(lq.v).max > 0 ? lq : null;
    const c = usable ?? ch(m, 'rssi', a.range);
    if (!c || stats(c.v).max <= 0) return nodata('rssi');
    const limit = usable ? 70 : 35;
    const at = longest(spans(c, (v) => v < limit, 0.5, 0.5));
    const e = { label: usable ? 'lqMin' : 'rssiMin', value: stats(c.v).min, unit: '%', digits: 0, threshold: { cmp: '<' as const, value: limit }, view: 'nav' as const, channel: c.id };
    return at ? { status: 'fired', severity: stats(c.v).min < limit / 2 ? 'critical' : 'warning', confidence: usable ? 'high' : 'low', why: usable ? 'lq' : 'rssi', evidence: [{ ...e, ...at }] } : ok(e);
  },
};
