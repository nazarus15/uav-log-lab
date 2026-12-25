import { param } from '../model/types.ts';
import { nodata, ok, wiki, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'ap-notch-missing', stacks: ['ardupilot'], group: 'vibration', params: ['INS_HNTCH_ENABLE', 'INS_HNTCH_MODE', 'INS_HNTCH_REF', 'INS_HNTCH_FREQ', 'INS_HNTCH_BW', 'INS_HNTCH_HMNCS'],
  sources: [wiki('common-imu-notch-filtering', 'Managing Gyro Noise with the Dynamic Harmonic Notch')],
  run: ({ m, a }) => {
    const enabled = param(m, 'INS_HNTCH_ENABLE');
    if (enabled === null) return nodata('params');
    if (enabled === 1) return ok({ label: 'notchOn', value: 'INS_HNTCH_ENABLE = 1', unit: '', view: 'params' });
    const n = a.spectra.map((s) => s.noise).filter((x) => x !== null);
    if (!n.length) return nodata('fastGyro');
    const src = n.flatMap((x) => x.sources).filter((x) => x.origin === 'motor' || x.origin === 'throttle').sort((p, q) => q.amplitude - p.amplitude)[0];
    if (!src || src.amplitude < 1) return ok();
    return { status: 'fired', severity: 'warning', confidence: src.origin === 'motor' ? 'high' : 'medium', why: src.origin === 'motor' ? 'rpm' : 'throttle', vars: { hz: Math.round(src.hz) }, evidence: [{ label: 'motorPeak', value: src.hz, unit: 'Hz', digits: 0, view: 'vibration' }, { label: 'peakAmplitude', value: src.amplitude, unit: '°/s', digits: 1, threshold: { cmp: '>', value: 1 }, view: 'vibration' }] };
  },
};
