import { bandRms } from '../dsp/spectrum.ts';
import { older } from '../model/types.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

/** Залишковий шум після фільтрів: саме він доходить до моторів через P і D. */
export const rule: Rule = {
  id: 'bf-gyro-noise', stacks: ['betaflight'], group: 'vibration', params: ['gyro_lpf1_static_hz', 'gyro_lpf1_dyn_hz', 'dyn_notch_count', 'rpm_filter_harmonics'],
  sources: [heuristic],
  run: ({ m, a }) => {
    const list = a.spectra.filter((s) => s.post && s.axis !== 'yaw').map((s) => ({ s, rms: bandRms(s.post!, 60, s.rate / 2) }));
    if (!list.length) return nodata('gyro');
    const w = list.sort((p, q) => q.rms - p.rms)[0]!;
    if (w.s.rate < 900) return nodata('fastLog');
    const e = { label: 'residualNoise', value: w.rms, unit: '°/s', digits: 1, threshold: { cmp: '>' as const, value: 4 }, view: 'vibration' as const, channel: `gyro.${w.s.axis}` };
    if (w.rms <= 4) return ok(e);
    return { status: 'fired', severity: w.rms > 9 ? 'critical' : 'warning', confidence: w.rms > 7 ? 'high' : 'medium', why: w.rms > 7 ? 'clear' : 'border', ...(older(m, 4, 2) ? { alt: 'old' } : {}), vars: { axis: w.s.axis }, evidence: [e] };
  },
};
