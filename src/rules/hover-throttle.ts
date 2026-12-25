import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'hover-throttle', stacks: ['ardupilot', 'betaflight'], group: 'power', multirotor: true, params: ['MOT_THST_HOVER', 'MOT_THST_EXPO'],
  sources: [heuristic],
  run: ({ a }) => {
    if (a.hoverThrottle === null) return nodata('throttle');
    if (a.airSeconds < 10) return nodata('levelFlight');
    const pct = a.hoverThrottle * 100;
    const e = { label: 'hoverThrottle', value: pct, unit: '%', digits: 0, threshold: { cmp: '>' as const, value: 60 }, view: 'power' as const, channel: 'throttle' };
    if (pct >= 12.5 && pct <= 60) return ok(e);
    if (pct > 60) return { status: 'fired', severity: pct > 75 ? 'critical' : 'warning', confidence: 'medium', why: 'heavy', evidence: [e] };
    return { status: 'fired', severity: 'notice', confidence: 'low', why: 'light', evidence: [{ ...e, threshold: { cmp: '<', value: 12.5 } }] };
  },
};
