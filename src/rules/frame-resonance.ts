import { heuristic, nodata, ok, type Rule } from './types.ts';

/** Пік, що стоїть на одній частоті, коли оберти змінюються. */
export const rule: Rule = {
  id: 'frame-resonance', stacks: ['ardupilot', 'betaflight'], group: 'vibration', params: ['dyn_notch_min_hz', 'dyn_notch_max_hz', 'INS_HNTC2_FREQ'],
  sources: [heuristic],
  run: ({ a }) => {
    const n = a.spectra.filter((s) => s.noise);
    if (!n.length) return nodata('fastGyro');
    if (!n.some((s) => s.noise!.separable)) return nodata('throttleSweep');
    const all = n.flatMap((s) => s.noise!.sources.filter((x) => x.origin === 'fixed').map((x) => ({ x, s }))).sort((p, q) => q.x.amplitude - p.x.amplitude);
    const w = all[0];
    if (!w) return ok({ label: 'fixedPeaks', value: 0, unit: '', digits: 0, view: 'vibration' });
    const e = { label: 'resonanceAmp', value: w.x.amplitude, unit: '°/s', digits: 1, threshold: { cmp: '>' as const, value: 2 }, view: 'vibration' as const };
    if (w.x.amplitude <= 2) return ok(e);
    const rpm = w.s.noise!.basis === 'rpm';
    return {
      status: 'fired', severity: w.x.amplitude > 6 ? 'critical' : 'warning', confidence: rpm && w.x.presence > 0.6 ? 'high' : 'medium', why: rpm ? 'rpm' : 'throttle',
      vars: { hz: Math.round(w.x.hz), axis: w.s.axis },
      evidence: [{ label: 'resonanceHz', value: w.x.hz, unit: 'Hz', digits: 0, view: 'vibration' }, e, { label: 'presence', value: w.x.presence * 100, unit: '%', digits: 0, view: 'vibration' },
        ...(w.s.noise!.motorRange ? [{ label: 'motorRange', value: `${w.s.noise!.motorRange.map((v) => Math.round(v)).join('–')}`, unit: 'Hz', view: 'vibration' as const }] : [])],
    };
  },
};
