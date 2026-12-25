import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'step-overshoot', stacks: ['ardupilot', 'betaflight'], group: 'control', multirotor: true, params: ['rollPID', 'pitchPID', 'd_max', 'ATC_RAT_RLL_P', 'ATC_RAT_RLL_D', 'ATC_RAT_PIT_P', 'ATC_RAT_PIT_D'],
  sources: [heuristic],
  run: ({ a }) => {
    const list = (['roll', 'pitch'] as const).flatMap((k) => {
      const s = a.steps[k];
      return s?.ok && s.step.quality !== 'poor' ? [{ k, s: s.step }] : [];
    });
    if (!list.length) return nodata([a.steps.roll, a.steps.pitch].some((s) => s && !s.ok && s.reason === 'slow') ? 'fastRate' : 'stickMoves');
    const w = list.sort((p, q) => q.s.overshoot - p.s.overshoot)[0]!;
    const e = { label: 'overshoot', value: w.s.overshoot * 100, unit: '%', digits: 0, threshold: { cmp: '>' as const, value: 18 }, view: 'pid' as const, channel: `gyro.${w.k}` };
    if (w.s.overshoot <= 0.18) return ok(e);
    return { status: 'fired', severity: w.s.overshoot > 0.4 ? 'warning' : 'notice', confidence: w.s.quality === 'good' ? 'high' : 'medium', why: w.s.quality, vars: { axis: w.k, value: Math.round(w.s.overshoot * 100) }, evidence: [e, { label: 'stepWindows', value: w.s.windows, unit: '', digits: 0, view: 'pid' }] };
  },
};
