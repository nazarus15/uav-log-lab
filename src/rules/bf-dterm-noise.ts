import { bandRms } from '../dsp/spectrum.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'bf-dterm-noise', stacks: ['betaflight'], group: 'vibration', params: ['dterm_lpf1_static_hz', 'dterm_lpf1_dyn_hz', 'dterm_lpf2_static_hz', 'd_max'],
  sources: [heuristic],
  run: ({ a }) => {
    const list = (['roll', 'pitch'] as const).flatMap((k) => (a.dterm[k] ? [{ k, rms: bandRms(a.dterm[k]!, 60, a.dterm.rate / 2) }] : []));
    if (!list.length) return nodata('dterm');
    if (a.dterm.rate < 900) return nodata('fastLog');
    const w = list.sort((p, q) => q.rms - p.rms)[0]!;
    const e = { label: 'dNoise', value: w.rms, unit: '%', digits: 1, threshold: { cmp: '>' as const, value: 1.5 }, view: 'vibration' as const, channel: `pidD.${w.k}` };
    if (w.rms <= 1.5) return ok(e);
    return { status: 'fired', severity: w.rms > 4 ? 'critical' : 'warning', confidence: 'medium', why: 'indirect', vars: { axis: w.k }, evidence: [e] };
  },
};
