import { nodata, type Ctx, type Outcome } from './types.ts';

export interface ErrEvent {
  t: number;
  sub: number;
  code: number;
}

/**
 * Помилки підсистем з ERR. Порожній список — «прошивка нічого не записала»; якщо в лозі немає навіть
 * подій зброєння, запис надто неповний, щоб мовчання щось означало.
 */
export function errorEvents({ m, a }: Ctx, ...subs: number[]): ErrEvent[] | Extract<Outcome, { status: 'nodata' }> {
  if (!m.events.some((e) => e.kind !== 'message')) return nodata('events') as Extract<Outcome, { status: 'nodata' }>;
  return m.events
    .filter((e) => e.code.startsWith('ap.err.') && e.t >= a.range.t0 && e.t <= a.range.t1)
    .map((e) => {
      const [, , sub, code] = e.code.split('.').map(Number);
      return { t: e.t, sub: sub!, code: code! };
    })
    .filter((e) => e.code !== 0 && subs.includes(e.sub));
}
