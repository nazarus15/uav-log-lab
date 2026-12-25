import { ch, valueAt } from '../model/series.ts';
import { param } from '../model/types.ts';
import { heuristic, nodata, ok, type Evidence, type Rule } from './types.ts';

/** Супутники зникають миттєво: справжнє небо так не робить, а живлення чи завада — так. */
export const rule: Rule = {
  id: 'gps-lost', stacks: ['ardupilot', 'betaflight'], group: 'navigation', params: ['gps_provider', 'GPS1_TYPE'],
  sources: [heuristic],
  run: ({ m, a }) => {
    const c = ch(m, 'gps.sats', a.range);
    if (!c) return nodata('gps');
    const vbat = ch(m, 'vbat', a.range);
    const amps = ch(m, 'current', a.range);
    const state = (t: number): Evidence[] => [
      ...(vbat ? [{ label: 'vbatThen', value: valueAt(vbat, t), unit: 'V', digits: 1, t0: t, view: 'nav' as const, channel: 'vbat' }] : []),
      ...(amps ? [{ label: 'ampsThen', value: valueAt(amps, t), unit: 'A', digits: 0, t0: t, view: 'nav' as const, channel: 'current' }] : []),
    ];
    const top = c.v.reduce((x, y) => Math.max(x, y), 0);
    if (top < 4) return { status: 'fired', severity: 'warning', confidence: 'medium', why: 'never', evidence: [{ label: 'satsMax', value: top, unit: '', digits: 0, threshold: { cmp: '<', value: 4 }, view: 'nav', channel: 'gps.sats' }, ...state(c.t[0]!)], vars: { mode: param(m, 'gps_provider') ?? '' } };
    for (let i = 0, j = 0; i < c.v.length; i++) {
      while (c.t[i]! - c.t[j]! > 1.5) j++;
      if (c.v[j]! >= 6 && c.v[i]! <= 3 && c.v[i]! < c.v[j]! - 5) {
        const back = c.v.subarray(i).findIndex((x) => x >= 6);
        const t1 = back >= 0 ? c.t[i + back]! : c.t[c.t.length - 1]!;
        return { status: 'fired', severity: 'critical', confidence: 'high', why: 'sudden', vars: { from: c.v[j]!, to: c.v[i]! }, evidence: [{ label: 'satsDrop', value: `${c.v[j]} → ${c.v[i]}`, unit: '', t0: c.t[i]!, t1, view: 'nav', channel: 'gps.sats' }, ...state(c.t[i]!)] };
      }
    }
    return ok({ label: 'satsMax', value: top, unit: '', digits: 0, view: 'nav', channel: 'gps.sats' });
  },
};
