import { bfCode, nodata, ok, type Rule } from './types.ts';

/** Причина роззброєння, яку записала прошивка: disarmReason_e у fc/core.h. */
export const rule: Rule = {
  id: 'bf-disarm', stacks: ['betaflight'], group: 'control',
  sources: [bfCode('src/main/fc/core.h')],
  run: ({ m }) => {
    const e = m.events.filter((x) => x.code.startsWith('bf.disarm.'));
    if (!e.length) return nodata('disarmEvent');
    const reason = Number(e[e.length - 1]!.code.split('.')[2]);
    const ev = { label: 'disarmReason', value: String(reason), unit: '', t0: e[e.length - 1]!.t, view: 'timeline' as const };
    const why = ({ 1: 'failsafe', 5: 'crash', 6: 'runaway' } as Record<number, string>)[reason];
    return why ? { status: 'fired', severity: 'critical', confidence: 'high', why, evidence: [ev] } : ok(ev);
  },
};
