import { describe, expect, it } from 'vitest';
import { localPosition } from '../src/model/fromBetaflight.ts';
import type { Channel } from '../src/model/types.ts';
import { parseParamText } from '../src/model/paramFile.ts';
import { withoutIds } from '../src/model/private.ts';
import { analyze } from '../src/dsp/analyze.ts';
import { runRules } from '../src/rules/index.ts';
import { makeBetaflight } from '../src/synth/betaflight.ts';
import { openModel } from '../src/workers/open.ts';
import { beyond } from '../src/rules/types.ts';
import { ap, bf, outcomes } from './helpers.ts';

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
  it('відрізок без супутників посеред логу, де вони були, — втрата, а не холодний старт', () => {
    const m = bf({ gps: { sats: 19, dropAt: null, dropAmps: 45 } });
    const all = outcomes(m)['gps-lost']!;
    expect(all.status === 'fired' && all.times!.length).toBeGreaterThan(3);
    const [first] = all.status === 'fired' ? all.times! : [];
    const a = analyze(m, { t0: first!.t0 + 0.4, t1: first!.t1 - 0.6 }, null);
    expect(runRules({ m, a, profile: null }).find((f) => f.rule === 'gps-lost')!.outcome).toMatchObject({ severity: 'critical', why: 'gone' });
  });
  it('обірваний .bbl під газом дає знахідку, повний — ні', () => {
    const b = makeBetaflight({ seconds: 22 }).buffer;
    expect(outcomes(openModel(b.slice(0, b.byteLength * 0.6), 'x.bbl'))['ap-power-cut']).toMatchObject({ status: 'fired', severity: 'warning', why: 'cutThrottle' });
    expect(outcomes(openModel(b, 'x.bbl'))['ap-power-cut']!.status).toBe('ok');
  });
  it('ARM і EV про ту саму подію не подвоюють озброєння', () => {
    const m = ap();
    expect(m.armed).toHaveLength(1);
    expect(m.events.filter((e) => e.kind === 'arm')).toHaveLength(1);
  });
  it('серійний номер плати й координати не доходять до моделі', () => {
    const m = ap({ params: { AHRS_ORIGIN_LAT: 12.34567, BRD_SERIAL_NUM: 77, SIM_OPOS_LNG: 1.5 } });
    expect(JSON.stringify([m.events, m.board, [...m.params]])).not.toMatch(/0BADC0DE|ORIGIN_LAT|SERIAL_NUM|OPOS/);
    expect(m.board).toBe('SpeedyBeeF405v4');
    expect(withoutIds('Home set 12.3456789, -101.1234567')).toBe('Home set …, …');
    expect(withoutIds('EKF3 IMU0 forced reset, 2.35 m/s')).toBe('EKF3 IMU0 forced reset, 2.35 m/s');
    expect([...parseParamText('BRD_SERIAL_NUM,5\nATC_RAT_RLL_P,0.1')!.values.keys()]).toEqual(['ATC_RAT_RLL_P']);
  });
  it('шумне, але рівне живлення плати не критичне', () => {
    const m = ap();
    const c = m.channels.get('vcc')!;
    m.channels.set('vcc', { ...c, v: c.v.map((_, i) => 4.36 + 0.12 * Math.sin(i * 2.1)) });
    expect(outcomes(m)['ap-board-voltage']).toMatchObject({ status: 'fired', severity: 'warning', confidence: 'medium', why: 'ripple' });
  });
  it('повторні втрати GPS на піках струму, названо закономірністю, а не доказом', () => {
    const o = outcomes(bf({ gps: { sats: 19, dropAt: null, dropAmps: 45 } }));
    expect(o['gps-lost']).toMatchObject({ status: 'fired', why: 'current' });
    // Після втрати якість оцінюємо лише там, де супутники були
    expect(o['gps-quality']!.status).toBe('ok');
    expect(outcomes(bf({ gps: { sats: 19, dropAt: 12 } }))['gps-lost']).toMatchObject({ status: 'fired', why: 'sudden' });
  });
  it('демо ArduCopter сідає на землю до роззброєння', () => {
    expect(ap().channels.get('alt')!.v.at(-1)!).toBeLessThan(1);
    expect(outcomes(ap())['ap-power-cut']!.status).toBe('ok');
  });
  it('норма з числом за межею завжди пояснена', () => {
    for (const m of [bf(), ap(), ap({ seed: 7 }), ap({ params: { INS_HNTCH_REF: 0 } })]) for (const [id, o] of Object.entries(outcomes(m))) {
      if (o.status === 'ok' && o.evidence?.some(beyond)) expect(o.note, id).toBeTruthy();
    }
    expect(outcomes(ap({ params: { INS_HNTCH_REF: 0 } }))['ap-notch-tracking']).toMatchObject({ status: 'fired', why: 'zeroRef' });
  });
  it('літак не отримує діагнозів про мотори коптера', () => {
    const o = outcomes({ ...ap({ imbalance: { motor: 2, add: 0.3 } }), vehicle: 'plane' });
    for (const r of ['motor-imbalance', 'motor-saturation', 'hover-throttle', 'esc-desync', 'ap-thrust-loss']) expect(o[r], r).toMatchObject({ status: 'nodata', missing: ['multirotor'] });
  });
});
