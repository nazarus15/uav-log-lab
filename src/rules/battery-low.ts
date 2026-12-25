import { ch, longest, spans } from '../model/series.ts';
import type { Chemistry } from '../model/types.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

/** Межі під навантаженням, В на банку. Li-ion витримує глибший розряд, ніж LiPo. */
export const CELL_LIMITS: Record<Chemistry, [number, number]> = { liion: [3.0, 2.8], lipo: [3.5, 3.3], lihv: [3.5, 3.3] };

export const rule: Rule = {
  id: 'battery-low', stacks: ['ardupilot', 'betaflight'], group: 'power', params: ['BATT_LOW_VOLT', 'BATT_CRT_VOLT', 'vbatcellvoltage'],
  sources: [heuristic],
  run: ({ m, a, profile }) => {
    const v = ch(m, 'vbat', a.range);
    if (!v || !a.power) return nodata('battery');
    const cells = a.power.cells;
    if (!cells) return nodata('cells');
    const [warn, crit] = CELL_LIMITS[profile?.chemistry ?? 'lipo'];
    const at = (lim: number, sec: number) => longest(spans(v, (x) => x > 0.5 && x / cells < lim, sec, 0.3));
    const bad = at(crit, 0.5);
    const low = bad ?? at(warn, 1.5);
    const e = { label: 'cellMin', value: a.power.minCell!, unit: 'V', digits: 2, threshold: { cmp: '<' as const, value: bad ? crit : warn }, view: 'power' as const, channel: 'vbat' };
    if (!low) return ok(e);
    return { status: 'fired', severity: bad ? 'critical' : 'warning', confidence: profile ? 'high' : 'medium', why: profile ? 'profile' : 'assumed', vars: { cells, value: a.power.minCell!.toFixed(2) }, evidence: [{ ...e, ...low }] };
  },
};
