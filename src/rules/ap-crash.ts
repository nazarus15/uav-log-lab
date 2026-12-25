import { errorEvents } from './util.ts';
import { apCode, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'ap-crash', stacks: ['ardupilot'], group: 'control',
  sources: [apCode('ArduCopter/crash_check.cpp')],
  run: (c) => {
    const e = errorEvents(c, 12);
    if (!Array.isArray(e)) return e;
    return e.length ? { status: 'fired', severity: 'critical', confidence: 'high', why: 'firmware', evidence: e.map((x) => ({ label: 'errEvent', value: `ERR 12.${x.code}`, unit: '', t0: x.t, view: 'timeline' as const })) } : ok();
  },
};
