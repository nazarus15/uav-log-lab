import { heuristic, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'log-loss', stacks: ['ardupilot', 'betaflight'], group: 'system', params: ['LOG_BITMASK', 'LOG_FILE_BUFSIZE'],
  sources: [heuristic],
  run: ({ m }) => {
    const i = m.integrity;
    if (i.lossFraction === null) return nodata('logStats');
    const pct = i.lossFraction * 100;
    const e = { label: 'lostRecords', value: pct, unit: '%', digits: 2, threshold: { cmp: '>' as const, value: 1 }, view: 'overview' as const };
    if (pct <= 1 && i.corrupt <= 3) return ok(e);
    return { status: 'fired', severity: pct > 5 ? 'warning' : 'notice', confidence: 'high', why: 'counted', evidence: [e, { label: 'corruptRecords', value: i.corrupt, unit: '', digits: 0, view: 'overview' }] };
  },
};
