import { heuristic, nodata, ok, type Rule } from './types.ts';

/** Перша гармоніка обертання: дисбаланс пропа, вал, підшипник. */
export const rule: Rule = {
  id: 'motor-noise', stacks: ['ardupilot', 'betaflight'], group: 'vibration',
  sources: [heuristic],
  run: ({ a, profile }) => {
    const n = a.spectra.filter((s) => s.noise);
    if (!n.length) return nodata('fastGyro');
    const all = n.flatMap((s) => s.noise!.sources.filter((x) => x.order !== null || x.origin === 'throttle').map((x) => ({ x, s }))).sort((p, q) => q.x.amplitude - p.x.amplitude);
    if (!all.length) return n.every((s) => s.noise!.basis === 'none') ? nodata('throttleSweep') : ok();
    const w = all[0]!;
    const e = { label: 'peakAmplitude', value: w.x.amplitude, unit: '°/s', digits: 1, threshold: { cmp: '>' as const, value: 12 }, view: 'vibration' as const };
    if (w.x.amplitude <= 12) return ok(e);
    const known = w.x.origin === 'motor';
    return {
      status: 'fired', severity: w.x.amplitude > 25 ? 'critical' : 'warning', confidence: known ? 'high' : 'medium', why: known ? 'rpm' : 'throttle',
      // Лише перша гармоніка — дисбаланс. Збіг із кількістю лопатей — їхній прохід повз промінь
      ...(known && w.x.order !== 1 ? { alt: w.x.order === profile?.blades ? 'blades' : 'higher' } : {}),
      vars: { order: w.x.order ?? '?', hz: Math.round(w.x.hz), axis: w.s.axis }, evidence: [e, { label: 'motorPeak', value: w.x.hz, unit: 'Hz', digits: 0, view: 'vibration' }],
    };
  },
};
