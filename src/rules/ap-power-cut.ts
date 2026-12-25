import { ch } from '../model/series.ts';
import { nodata, ok, okBut, wiki, type Rule } from './types.ts';

/** Запис обірвався в повітрі: перша підозра — зникло живлення контролера. */
export const rule: Rule = {
  id: 'ap-power-cut', stacks: ['ardupilot'], group: 'power',
  sources: [wiki('common-diagnosing-problems-using-logs', 'Diagnosing problems: brownouts')],
  run: ({ m }) => {
    const alt = ch(m, 'alt');
    const thr = ch(m, 'throttle');
    if (!alt || !thr) return nodata('altitude');
    if (!m.armed.length) return ok();
    const h = alt.v[alt.v.length - 1]!;
    const last = thr.v[thr.v.length - 1]!;
    const e = { label: 'altAtEnd', value: h, unit: 'm', digits: 1, threshold: { cmp: '>' as const, value: 2 }, t0: alt.t[alt.t.length - 1]!, view: 'timeline' as const, channel: 'alt' };
    if (m.integrity.cleanEnd || h <= 2 || last <= 0.1) return okBut('cleanEnd', e);
    return { status: 'fired', severity: 'critical', confidence: 'medium', why: 'cutInAir', evidence: [e, { label: 'throttleAtEnd', value: last * 100, unit: '%', digits: 0, view: 'timeline', channel: 'throttle' }] };
  },
};
