import { ch, resample, stats, within } from '../model/series.ts';
import { correlation } from '../dsp/spectrum.ts';
import { nodata, ok, wiki, type Rule } from './types.ts';

/** Зміна довжини магнітного вектора разом зі струмом: до 30 % прийнятно, понад 60 % — погано. */
export const rule: Rule = {
  id: 'ap-mag-interference', stacks: ['ardupilot'], group: 'navigation', params: ['COMPASS_USE', 'COMPASS_MOTCT'],
  sources: [wiki('common-diagnosing-problems-using-logs', 'Diagnosing problems: compass interference')],
  run: ({ m, a }) => {
    const mag = ch(m, 'mag.field', a.range);
    if (!mag) return nodata('mag');
    const load = ch(m, 'current', a.range) ?? ch(m, 'throttle', a.range);
    if (!load || !a.air.length) return nodata('current');
    const g = within(mag, a.air);
    const l = resample(load, g.t);
    const s = stats(l);
    // Порівнюємо поле на малому й великому навантаженні, а не мінімум із максимумом: оберти корпусу теж міняють поле.
    const pick = (lo: number, hi: number): number => stats(Array.from(g.v).filter((_, i) => l[i]! >= lo && l[i]! <= hi)).p50;
    const low = pick(-Infinity, s.p05 + (s.p95 - s.p05) * 0.2);
    const high = pick(s.p95 - (s.p95 - s.p05) * 0.2, Infinity);
    const change = (Math.abs(high - low) / low) * 100;
    const r = correlation(l, g.v);
    if (!Number.isFinite(change) || s.p95 - s.p05 < 0.15 * Math.abs(s.p95)) return nodata('loadChange');
    const e = { label: 'magChange', value: change, unit: '%', digits: 0, threshold: { cmp: '>' as const, value: 30 }, view: 'nav' as const, channel: 'mag.field' };
    const c = { label: 'correlation', value: r, unit: '', digits: 2, view: 'nav' as const, channel: 'mag.field' };
    if (change <= 30) return ok(e, c);
    return { status: 'fired', severity: change > 60 ? 'critical' : 'warning', confidence: Math.abs(r) > 0.8 ? 'high' : 'medium', why: Math.abs(r) > 0.8 ? 'follows' : 'partly', evidence: [e, c], vars: { change: Math.round(change) } };
  },
};
