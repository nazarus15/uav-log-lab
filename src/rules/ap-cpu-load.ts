import { ch, stats } from '../model/series.ts';
import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'ap-cpu-load', stacks: ['ardupilot'], group: 'system', params: ['SCHED_LOOP_RATE', 'INS_GYRO_RATE', 'LOG_BITMASK'],
  sources: [heuristic],
  run: ({ m, a }) => {
    const c = ch(m, 'cpu', a.range);
    if (!c) return nodata('cpu');
    const s = stats(c.v);
    const slow = ch(m, 'longLoops', a.range);
    const loops = slow ? stats(slow.v).p50 : 0;
    const e = { label: 'cpuLoad', value: s.p95, unit: '%', digits: 0, threshold: { cmp: '>' as const, value: 80 }, view: 'timeline' as const, channel: 'cpu' };
    if (s.p95 <= 80) return ok(e);
    return { status: 'fired', severity: loops > 20 ? 'warning' : 'notice', confidence: loops > 20 ? 'high' : 'medium', why: loops > 20 ? 'loops' : 'loadOnly', evidence: [e, { label: 'longLoops', value: loops, unit: '', digits: 0, view: 'timeline', channel: 'longLoops' }] };
  },
};
