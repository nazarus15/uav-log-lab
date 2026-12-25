import { ch, longest, resample, spans } from '../model/series.ts';
import { nodata, ok, wiki, type Rule } from './types.ts';

/** «The Leans»: оцінки кута різних ядер мають збігатися в межах кількох градусів. */
export const rule: Rule = {
  id: 'ap-estimator-split', stacks: ['ardupilot'], group: 'vibration',
  sources: [wiki('common-measuring-vibration', 'Measuring Vibration: The Leans')],
  run: ({ m, a }) => {
    const pairs = (['ekfRoll', 'ekfPitch'] as const).map((k) => [ch(m, `${k}.0`, a.range), ch(m, `${k}.1`, a.range)] as const);
    if (pairs.some(([x, y]) => !x || !y)) return nodata('ekfCores');
    let max = 0;
    let at: { t0: number; t1: number } | null = null;
    for (const [x, y] of pairs) {
      const other = resample(y!, x!.t);
      const d = { ...x!, v: x!.v.map((v, i) => Math.abs(v - other[i]!)) };
      const top = d.v.reduce((p, q) => Math.max(p, q), 0);
      if (top > max) max = top;
      at ??= longest(spans(d, (v) => v > 5, 1, 0.5));
    }
    const e = { label: 'coreSplit', value: max, unit: '°', digits: 1, threshold: { cmp: '>' as const, value: 5 }, view: 'nav' as const, channel: 'ekfRoll.0' };
    return at ? { status: 'fired', severity: max > 10 ? 'critical' : 'warning', confidence: 'medium', why: 'twoCores', evidence: [{ ...e, ...at }] } : ok(e);
  },
};
