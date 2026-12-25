import { errorEvents } from './util.ts';
import { apCode, ok, wiki, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'ap-ekf-failsafe', stacks: ['ardupilot'], group: 'navigation', params: ['FS_EKF_THRESH', 'FS_EKF_ACTION'],
  sources: [wiki('ekf-inav-failsafe', 'EKF Failsafe'), apCode('libraries/AP_Logger/AP_Logger.h')],
  run: (c) => {
    const e = errorEvents(c, 16, 17);
    if (!Array.isArray(e)) return e;
    if (!e.length) return ok();
    const acted = e.some((x) => x.sub === 17);
    return { status: 'fired', severity: 'critical', confidence: 'high', why: acted ? 'acted' : 'check', evidence: e.map((x) => ({ label: 'errEvent', value: `ERR ${x.sub}`, unit: '', t0: x.t, view: 'timeline' as const })) };
  },
};
