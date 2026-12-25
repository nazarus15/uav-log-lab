import { describe, expect, it } from 'vitest';
import { localPosition } from '../src/model/fromBetaflight.ts';
import type { Channel } from '../src/model/types.ts';
import { ap, outcomes } from './helpers.ts';

/** Випадки, знайдені на справжніх логах: кожен колись давав хибний висновок. */
describe('хибні тривоги зі справжніх логів', () => {
  it('точка до фіксу не робить стрибка на 144 км', () => {
    const ch = new Map<string, Channel>();
    localPosition(ch, [-35.0, -35.0, 49.8, 49.8001], [149, 149, 24, 24], Float64Array.from([0, 0.2, 0.4, 0.6]), 1, [0, 1, 3, 3]);
    const n = ch.get('pos.n')!.v;
    expect([...n].slice(0, 2).every(Number.isNaN)).toBe(true);
    expect(Math.abs(n[3]!)).toBeLessThan(20);
  });
  it('плата без датчика Vcc пише NaN: недостатньо даних', () => {
    const m = ap();
    const c = m.channels.get('vcc')!;
    m.channels.set('vcc', { ...c, v: c.v.map(() => NaN) });
    expect(outcomes(m)['ap-board-voltage']!.status).toBe('nodata');
  });
  it('шумне, але рівне живлення плати не критичне', () => {
    const m = ap();
    const c = m.channels.get('vcc')!;
    m.channels.set('vcc', { ...c, v: c.v.map((_, i) => 4.36 + 0.12 * Math.sin(i * 2.1)) });
    expect(outcomes(m)['ap-board-voltage']).toMatchObject({ status: 'fired', severity: 'warning', confidence: 'medium', why: 'ripple' });
  });
  it('літак не отримує діагнозів про мотори коптера', () => {
    const o = outcomes({ ...ap({ imbalance: { motor: 2, add: 0.3 } }), vehicle: 'plane' });
    for (const r of ['motor-imbalance', 'motor-saturation', 'hover-throttle', 'esc-desync', 'ap-thrust-loss']) expect(o[r], r).toMatchObject({ status: 'nodata', missing: ['multirotor'] });
  });
});
