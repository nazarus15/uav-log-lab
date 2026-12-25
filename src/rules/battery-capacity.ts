import { ch } from '../model/series.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'battery-capacity', stacks: ['ardupilot', 'betaflight'], group: 'power', params: ['BATT_CAPACITY'],
  sources: [heuristic],
  run: ({ m, profile }) => {
    const mah = ch(m, 'mah');
    if (!mah) return nodata('current');
    if (!profile) return nodata('profile');
    const pct = (mah.v[mah.v.length - 1]! / profile.capacityMah) * 100;
    const e = { label: 'capacityUsed', value: pct, unit: '%', digits: 0, threshold: { cmp: '>' as const, value: 80 }, view: 'power' as const, channel: 'mah' };
    if (pct <= 80) return ok(e);
    return { status: 'fired', severity: pct > 95 ? 'critical' : 'warning', confidence: 'medium', why: 'sensor', evidence: [e] };
  },
};
