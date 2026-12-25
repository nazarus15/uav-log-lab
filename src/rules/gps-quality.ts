import { ch, longest, spans, stats, within } from '../model/series.ts';
import { nodata, ok, okBut, wiki, type Evidence, type Rule } from './types.ts';

/** HDOP понад 2,0 або менше 12 супутників — позиції довіряти не варто. */
export const rule: Rule = {
  id: 'gps-quality', stacks: ['ardupilot', 'betaflight'], group: 'navigation',
  sources: [wiki('common-diagnosing-problems-using-logs', 'Diagnosing problems: GPS glitches')],
  run: ({ m, a }) => {
    const sats = ch(m, 'gps.sats', a.range);
    if (!sats || !a.air.length) return nodata('gps');
    // Повна втрата супутників — окремий діагноз (gps-lost); тут оцінюємо час, коли прийом був
    const seen = within(sats, a.air).v.filter((v) => v > 3);
    if (!seen.length) return nodata('satellites');
    const n = stats(seen).p50;
    const hdop = ch(m, 'gps.hdop', a.range);
    const bad = hdop ? longest(spans(within(hdop, a.air), (v) => v > 2 && v < 90, 1, 1)) : null;
    const e: Evidence[] = [{ label: 'satsMedian', value: n, unit: '', digits: 0, threshold: { cmp: '<', value: 12 }, view: 'nav', channel: 'gps.sats' }];
    if (hdop) e.push({ label: 'hdopMax', value: stats(within(hdop, a.air).v.filter((v) => v < 90)).max, unit: '', digits: 1, threshold: { cmp: '>', value: 2 }, view: 'nav', channel: 'gps.hdop', ...(bad ?? {}) });
    if (n >= 12 && !bad) return ok(...e);
    // 8–11 супутників із добрим HDOP дають звичайну точність: число за порадою документації, але не проблема
    if (hdop && !bad && n >= 8 && stats(within(hdop, a.air).v.filter((v) => v < 90)).p95 < 1.5) return okBut('goodHdop', ...e);
    return { status: 'fired', severity: n < 7 ? 'warning' : 'notice', confidence: hdop ? 'high' : 'medium', why: hdop ? 'both' : 'satsOnly', evidence: e };
  },
};
