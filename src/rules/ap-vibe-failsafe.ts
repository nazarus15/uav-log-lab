import { errorEvents } from './util.ts';
import { apCode, ok, wiki, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'ap-vibe-failsafe', stacks: ['ardupilot'], group: 'vibration', params: ['FS_VIBE_ENABLE'],
  sources: [wiki('vibration-failsafe', 'Vibration Failsafe'), apCode('libraries/AP_Logger/AP_Logger.h')],
  run: (c) => {
    const e = errorEvents(c, 29);
    if (!Array.isArray(e)) return e;
    if (!e.length) return ok();
    return { status: 'fired', severity: 'critical', confidence: 'high', why: 'firmware', evidence: e.map((x) => ({ label: 'errEvent', value: 'ERR 29', unit: '', t0: x.t, view: 'timeline' as const })) };
  },
};
