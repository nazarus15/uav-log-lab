import { channelGroup, spans } from '../model/series.ts';
import { nodata, ok, wiki, type Rule } from './types.ts';

/** Обмеження акселерометра: до 100 подій за політ терпимо, стале зростання — серйозно. */
export const rule: Rule = {
  id: 'ap-clipping', stacks: ['ardupilot'], group: 'vibration',
  sources: [wiki('common-measuring-vibration', 'Measuring Vibration')],
  run: ({ m, a }) => {
    const list = channelGroup(m, 'clip', a.range);
    if (!list.length || !a.air.length) return nodata('vibe');
    const rows = list.map((c) => {
      const total = Math.max(0, c.v[c.v.length - 1]! - c.v[0]!);
      // У скількох 5-секундних вікнах лічильник ріс: поодинокі удари відрізняються від сталого зростання
      let grew = 0, all = 0, k = 0;
      for (let t = c.t[0]! + 5; t <= c.t[c.t.length - 1]!; t += 5) {
        const from = c.v[k]!;
        while (k < c.t.length - 1 && c.t[k]! < t) k++;
        all++;
        if (c.v[k]! > from) grew++;
      }
      return { c, total, steady: all ? grew / all : 0 };
    }).sort((p, q) => q.total - p.total);
    const w = rows[0]!;
    const e = { label: 'clipTotal', value: w.total, unit: '', digits: 0, threshold: { cmp: '>' as const, value: 100 }, view: 'vibration' as const, channel: w.c.id };
    const steady = w.steady > 0.5 && w.total >= 20;
    if (w.total <= 100 && !steady) return ok(e);
    const base = w.c.v[0]!;
    const at = spans(w.c, (v) => v > base, 0, 1e9)[0];
    return {
      status: 'fired', severity: steady ? 'critical' : 'warning', confidence: 'high', why: steady ? 'steady' : 'bursts', vars: { total: w.total },
      evidence: [{ ...e, ...(at ?? {}) }, { label: 'clipWindows', value: w.steady * 100, unit: '%', digits: 0, threshold: { cmp: '>', value: 50 }, view: 'vibration', channel: w.c.id }],
    };
  },
};
