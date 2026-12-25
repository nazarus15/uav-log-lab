import { ch, longest, spans, stats } from '../model/series.ts';
import { param } from '../model/types.ts';
import { nodata, ok, wiki, type Evidence, type Rule } from './types.ts';

/** Датчик, який найбільше розходиться з рештою: з нього починають перевірку. */
const suspect = (hot: Evidence[]): string => {
  const top = hot.reduce((a, b) => (Number(b.value) > Number(a.value) ? b : a)).label;
  return top === 'ekf_mag' ? 'mag' : top === 'ekf_hgt' ? 'height' : 'gps';
};

/** Failsafe EKF спрацьовує, коли дві з трьох варіацій понад секунду вищі за FS_EKF_THRESH. */
export const rule: Rule = {
  id: 'ap-ekf-variance', stacks: ['ardupilot'], group: 'navigation', params: ['FS_EKF_THRESH'],
  sources: [wiki('ekf-inav-failsafe', 'EKF Failsafe')],
  run: ({ m, a }) => {
    const names = ['vel', 'pos', 'hgt', 'mag'];
    const list = names.map((k) => ch(m, `ekf.${k}`, a.range)).filter((c) => c !== null);
    if (!list.length) return nodata('ekf');
    const limit = param(m, 'FS_EKF_THRESH') || 0.8;
    const hot: Evidence[] = [];
    let peak = 0;
    let top = list[0]!;
    for (const c of list) {
      const s = stats(c.v);
      if (s.max > peak) {
        peak = s.max;
        top = c;
      }
      const at = longest(spans(c, (v) => v > limit, 0.5, 0.5));
      if (at) hot.push({ label: `ekf_${c.id.slice(4)}`, value: s.max, unit: '', digits: 2, threshold: { cmp: '>', value: limit }, ...at, view: 'nav', channel: c.id });
    }
    if (hot.length) return { status: 'fired', severity: hot.length > 1 ? 'critical' : 'warning', confidence: 'high', why: hot.length > 1 ? 'several' : 'one', alt: suspect(hot), evidence: hot };
    return ok({ label: `ekf_${top.id.slice(4)}`, value: peak, unit: '', digits: 2, threshold: { cmp: '>', value: limit }, view: 'nav', channel: top.id });
  },
};
