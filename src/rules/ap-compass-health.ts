import { errorEvents } from './util.ts';
import { apCode, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'ap-compass-health', stacks: ['ardupilot'], group: 'navigation',
  sources: [apCode('libraries/AP_Logger/AP_Logger.h')],
  run: (c) => {
    const e = errorEvents(c, 3);
    if (!Array.isArray(e)) return e;
    return e.length ? { status: 'fired', severity: 'warning', confidence: 'high', why: 'firmware', evidence: e.map((x) => ({ label: 'errEvent', value: `ERR 3.${x.code}`, unit: '', t0: x.t, view: 'timeline' as const })) } : ok();
  },
};
