import { ch, longest, resample, spans, within } from '../model/series.ts';
import { nodata, okBut, wiki, type Rule } from './types.ts';

/** Раптова розбіжність бажаного й фактичного кута — типова ознака механічної відмови. */
export const rule: Rule = {
  id: 'ap-attitude-divergence', stacks: ['ardupilot'], group: 'control',
  sources: [wiki('common-diagnosing-problems-using-logs', 'Diagnosing problems: mechanical failures')],
  run: ({ m, a }) => {
    if (!a.air.length) return nodata('attitude');
    let max = 0;
    let axis = 'roll';
    let at: { t0: number; t1: number } | null = null;
    for (const k of ['roll', 'pitch']) {
      const act = ch(m, `att.${k}`, a.range);
      const des = ch(m, `attDes.${k}`, a.range);
      if (!act || !des) return nodata('attitude');
      const x = within(act, a.air);
      const d = resample(des, x.t);
      const diff = { ...x, v: x.v.map((v, i) => Math.abs(v - d[i]!)) };
      const top = diff.v.reduce((p, q) => Math.max(p, q), 0);
      const s = longest(spans(diff, (v) => v > 20, 0.6, 0.2));
      if (s && !at) {
        at = s;
        axis = k;
      }
      if (top > max) max = top;
    }
    const e = { label: 'angleError', value: max, unit: '°', digits: 0, threshold: { cmp: '>' as const, value: 20 }, view: 'timeline' as const, channel: `att.${axis}` };
    return at ? { status: 'fired', severity: 'critical', confidence: max > 45 ? 'high' : 'medium', why: max > 45 ? 'far' : 'near', evidence: [{ ...e, ...at }], vars: { axis } } : okBut('brief', e);
  },
};
