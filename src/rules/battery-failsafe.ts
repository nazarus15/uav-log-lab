import { errorEvents } from './util.ts';
import { apCode, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'battery-failsafe', stacks: ['ardupilot'], group: 'power', params: ['BATT_LOW_VOLT', 'BATT_LOW_MAH', 'BATT_FS_LOW_ACT', 'BATT_FS_CRT_ACT'],
  sources: [apCode('libraries/AP_Logger/AP_Logger.h')],
  run: (c) => {
    const e = errorEvents(c, 6);
    if (!Array.isArray(e)) return e;
    return e.length ? { status: 'fired', severity: 'critical', confidence: 'high', why: 'firmware', evidence: e.map((x) => ({ label: 'errEvent', value: 'ERR 6', unit: '', t0: x.t, view: 'timeline' as const })) } : ok();
  },
};
