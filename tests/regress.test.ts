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
import { dropDeadBattery, sampleRate } from '../src/model/series.ts';
import { makeArduPilot } from '../src/synth/ardupilot.ts';
import { readdirSync, readFileSync } from 'node:fs';
import type { RuleText } from '../src/knowledge/types.ts';
import { rules as uk } from '../src/knowledge/uk/rules.ts';
import { rules as en } from '../src/knowledge/en/rules.ts';
import { ap, bf, mark4, outcomes } from './helpers.ts';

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
  it('повільний RATE: кривої відгуку й поради щодо PID немає', () => {
    const m = ap({ zeta: 0.35 });
    for (const [id, c] of m.channels) if (/^(gyro|setpoint)\./.test(id)) {
      const keep = (_: number, i: number): boolean => i % 40 === 0;
      m.channels.set(id, { ...c, t: c.t.filter(keep), v: c.v.filter(keep) });
    }
    expect(sampleRate(m.channels.get('gyro.roll')!)).toBeLessThan(20);
    expect(outcomes(m)['step-overshoot']).toEqual({ status: 'nodata', missing: ['fastRate'] });
  });
  it('порожній опис із TimeMS не робить лог «дуже старим»', () => {
    const b = new Uint8Array(makeArduPilot({ seconds: 20 }).buffer);
    // FMT: заголовок, тип 201, довжина 7, назва DMS, формат I, стовпець TimeMS
    const fmt = new Uint8Array(89);
    fmt.set([0xa3, 0x95, 0x80, 201, 7]);
    const put = (at: number, s: string): void => fmt.set([...s].map((c) => c.charCodeAt(0)), at);
    put(5, 'DMS'); put(9, 'I'); put(25, 'TimeMS');
    const all = new Uint8Array(b.length + 89);
    all.set(fmt); all.set(b, 89);
    expect(openModel(all.buffer, 'x.bin').legacy).toBeUndefined();
  });
  it('друга гармоніка й стара прошивка дістають власні поради', () => {
    const m = bf();
    const a = analyze(m, null, null);
    const s = a.spectra[0]!;
    s.noise!.sources = [{ origin: 'motor', hz: 222, order: 2, presence: 0.9, amplitude: 13, prominence: 20, span: [200, 240] }];
    const run = (blades: number) => runRules({ m, a: { ...a, spectra: [s] }, profile: { ...mark4, blades } }).find((f) => f.rule === 'motor-noise')!.outcome;
    expect(run(2)).toMatchObject({ alt: 'blades' });
    expect(run(3)).toMatchObject({ alt: 'higher' });
    expect(outcomes({ ...bf({ motorNoise: 60, rpmFilter: false }), version: [3, 1, 5] })['bf-gyro-noise']).toMatchObject({ status: 'fired', alt: 'old' });
  });
  it('EKF: перевірка починається з датчика, що розходиться найбільше', () => {
    const top = (id: string) => {
      const m = ap();
      const c = m.channels.get(id)!;
      m.channels.set(id, { ...c, v: c.v.map((x, i) => (i > 200 && i < 300 ? 1.6 : x)) });
      return outcomes(m)['ap-ekf-variance'];
    };
    expect(top('ekf.mag')).toMatchObject({ status: 'fired', alt: 'mag' });
    expect(top('ekf.pos')).toMatchObject({ status: 'fired', alt: 'gps' });
    expect(top('ekf.hgt')).toMatchObject({ status: 'fired', alt: 'height' });
  });
  it('кожен варіант тексту (alt), який ставить правило, існує обома мовами', () => {
    const dir = new URL('../src/rules/', import.meta.url);
    const texts = [uk, en] as Record<string, RuleText>[];
    const want: Record<string, string[]> = { 'ap-ekf-variance': ['gps', 'mag', 'height'], 'motor-noise': ['blades', 'higher'], 'ap-vibration': ['plane'], 'bf-gyro-noise': ['old'], 'ap-board-voltage': ['low'] };
    const uses = readdirSync(dir).filter((f) => f !== 'types.ts' && /\balt: /.test(readFileSync(new URL(f, dir), 'utf8'))).map((f) => f.slice(0, -3));
    expect(uses.sort()).toEqual(Object.keys(want).sort());
    for (const t of texts) for (const [id, keys] of Object.entries(want)) expect(Object.keys(t[id]!.alt!).sort()).toEqual([...keys].sort());
  });
  it('10 супутників із малим HDOP — норма з поясненням', () => {
    expect(outcomes(ap({ gps: { sats: 10, hdop: 1.1, dropAt: null, jumpAt: null } }))['gps-quality']).toMatchObject({ status: 'ok', note: 'goodHdop' });
  });
  it('без датчика напруги немає й «батареї 0,7 В»', () => {
    const ch = new Map<string, Channel>([['vbat', { id: 'vbat', unit: 'V', t: Float64Array.from([0, 1]), v: Float32Array.from([0.7, 0.8]), source: '' }]]);
    dropDeadBattery(ch);
    expect(ch.has('vbat')).toBe(false);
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
