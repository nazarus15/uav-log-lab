import { channelGroup, longest, spans, within } from '../model/series.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'motor-saturation', stacks: ['ardupilot', 'betaflight'], group: 'control', multirotor: true, params: ['MOT_SPIN_MAX', 'MOT_THST_HOVER', 'tpa_rate'],
  sources: [heuristic],
  run: ({ m, a }) => {
    if (!a.motors) return nodata('motors');
    const pct = a.motors.saturated * 100;
    const e = { label: 'saturatedTime', value: pct, unit: '%', digits: 1, threshold: { cmp: '>' as const, value: 5 }, view: 'pid' as const, channel: 'motor.0' };
    const runs = channelGroup(m, 'motor', a.range).map((c) => ({ c, r: longest(spans(within(c, a.air), (v) => v >= 98.5, 0.05, 0.02)) })).filter((x) => x.r).sort((p, q) => q.r!.t1 - q.r!.t0 - (p.r!.t1 - p.r!.t0));
    const long = runs[0];
    const seconds = long ? long.r!.t1 - long.r!.t0 : 0;
    const e2 = { label: 'saturatedRun', value: seconds, unit: 's', digits: 2, threshold: { cmp: '>' as const, value: 0.5 }, view: 'pid' as const, channel: long?.c.id ?? 'motor.0', ...(long?.r ?? {}) };
    if (pct <= 5 && seconds <= 0.5) return ok(e, e2);
    return { status: 'fired', severity: pct > 15 || seconds > 1 ? 'critical' : 'warning', confidence: 'high', why: 'direct', evidence: [e, e2] };
  },
};
