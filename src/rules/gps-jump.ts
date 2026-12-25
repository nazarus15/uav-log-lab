import { ch, stats } from '../model/series.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

/** Позиція стрибнула далі, ніж борт міг пролетіти. */
export const rule: Rule = {
  id: 'gps-jump', stacks: ['ardupilot', 'betaflight'], group: 'navigation',
  sources: [heuristic],
  run: ({ m, a }) => {
    const n = ch(m, 'pos.n', a.range);
    const e = ch(m, 'pos.e', a.range);
    if (!n || !e || n.v.length < 10) return nodata('gps');
    if (!n.v.some(Number.isFinite)) return nodata('gps');
    const speed = ch(m, 'gps.speed', a.range);
    const vmax = speed ? stats(speed.v).max : 25;
    let best = 0, at = 0;
    for (let i = 1; i < n.v.length; i++) {
      const dt = n.t[i]! - n.t[i - 1]!;
      if (dt > 1.5) continue;
      const extra = Math.hypot(n.v[i]! - n.v[i - 1]!, e.v[i]! - e.v[i - 1]!) - (vmax + 5) * dt;
      if (extra > best) {
        best = extra;
        at = n.t[i]!;
      }
    }
    const ev = { label: 'jumpMeters', value: best, unit: 'm', digits: 0, threshold: { cmp: '>' as const, value: 5 }, view: 'nav' as const, channel: 'pos.n' };
    return best > 5 ? { status: 'fired', severity: best > 15 ? 'critical' : 'warning', confidence: 'high', why: 'physics', vars: { meters: Math.round(best) }, evidence: [{ ...ev, t0: at }] } : ok(ev);
  },
};
