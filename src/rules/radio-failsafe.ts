import { ch, longest, spans } from '../model/series.ts';
import { errorEvents } from './util.ts';
import { apCode, bfCode, nodata, ok, type Rule } from './types.ts';

export const rule: Rule = {
  id: 'radio-failsafe', stacks: ['ardupilot', 'betaflight'], group: 'radio', params: ['FS_THR_ENABLE'],
  sources: [apCode('libraries/AP_Logger/AP_Logger.h'), bfCode('src/main/flight/failsafe.h')],
  run: (c) => {
    if (c.m.stack === 'ardupilot') {
      const e = errorEvents(c, 5);
      if (!Array.isArray(e)) return e;
      return e.length ? { status: 'fired', severity: 'critical', confidence: 'high', why: 'firmware', evidence: e.map((x) => ({ label: 'errEvent', value: 'ERR 5', unit: '', t0: x.t, view: 'timeline' as const })) } : ok();
    }
    const f = ch(c.m, 'failsafe');
    if (!f) return nodata('slowFrames');
    // S-кадр пишеться лише на зміні: останнє значення тримається до наступного
    const at = longest(spans(f, (v) => v > 0, 0, 1e9));
    if (!at) return ok();
    const next = f.t.find((t, i) => t > at.t0 && f.v[i] === 0) ?? c.m.duration;
    return { status: 'fired', severity: 'critical', confidence: 'high', why: 'firmware', evidence: [{ label: 'failsafeTime', value: next - at.t0, unit: 's', digits: 1, t0: at.t0, t1: next, view: 'timeline', channel: 'rssi' }] };
  },
};
