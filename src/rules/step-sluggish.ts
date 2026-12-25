import { heuristic, nodata, okBut, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'step-sluggish', stacks: ['ardupilot', 'betaflight'], group: 'control', multirotor: true, params: ['rollPID', 'pitchPID', 'ff_weight', 'ATC_RAT_RLL_P', 'ATC_RAT_PIT_P'],
  sources: [heuristic],
  run: ({ m, a }) => {
    const list = (['roll', 'pitch'] as const).flatMap((k) => {
      const s = a.steps[k];
      return s?.ok && s.step.quality !== 'poor' ? [{ k, s: s.step }] : [];
    });
    if (!list.length) return nodata([a.steps.roll, a.steps.pitch].some((s) => s && !s.ok && s.reason === 'slow') ? 'fastRate' : 'stickMoves');
    const limit = m.stack === 'betaflight' ? 70 : 180;
    const w = list.sort((p, q) => q.s.riseMs - p.s.riseMs)[0]!;
    const e = { label: 'riseTime', value: w.s.riseMs, unit: 'ms', digits: 0, threshold: { cmp: '>' as const, value: limit }, view: 'pid' as const, channel: `gyro.${w.k}` };
    if (w.s.riseMs <= limit || w.s.overshoot > 0.08) return okBut('calm', e);
    return { status: 'fired', severity: 'notice', confidence: 'low', why: 'size', vars: { axis: w.k }, evidence: [e] };
  },
};
