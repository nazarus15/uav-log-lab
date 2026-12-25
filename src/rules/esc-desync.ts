import { channelGroup, longest, resample, spans, thinned, within, type Range } from '../model/series.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

/** Команда мотору велика, а оберти впали відносно решти моторів. */
export const rule: Rule = {
  id: 'esc-desync', stacks: ['ardupilot', 'betaflight'], group: 'power', multirotor: true,
  sources: [heuristic],
  run: ({ m, a }) => {
    const rpm = channelGroup(m, 'rpm', a.range);
    const cmd = channelGroup(m, 'motor', a.range);
    if (rpm.length < 3 || cmd.length < rpm.length || !a.air.length) return nodata('rpm');
    const x = thinned(within(rpm[0]!, a.air), 500);
    const all = rpm.map((c) => resample(c, x.t));
    let hit: { k: number; at: Range } | null = null;
    all.forEach((v, k) => {
      const c = resample(cmd[k]!, x.t);
      const flag = new Float32Array(v.length);
      for (let i = 0; i < v.length; i++) {
        const others = all.reduce((s, o, j) => (j === k ? s : s + o[i]!), 0) / (all.length - 1);
        flag[i] = c[i]! > 45 && others > 0 && v[i]! < others * 0.55 ? 1 : 0;
      }
      const at = longest(spans({ ...x, v: flag }, (f) => f > 0, 0.06, 0.03));
      if (at && (!hit || at.t1 - at.t0 > hit.at.t1 - hit.at.t0)) hit = { k, at };
    });
    const h = hit as { k: number; at: Range } | null;
    if (!h) return ok();
    return { status: 'fired', severity: 'critical', confidence: h.at.t1 - h.at.t0 > 0.15 ? 'high' : 'medium', why: 'mismatch', vars: { motor: h.k + 1 }, evidence: [{ label: 'desyncTime', value: h.at.t1 - h.at.t0, unit: 's', digits: 2, threshold: { cmp: '>', value: 0.06 }, ...h.at, view: 'timeline', channel: `rpm.${h.k}` }] };
  },
};
