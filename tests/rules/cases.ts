import { describe, expect, it } from 'vitest';
import type { CraftProfile, FlightModel } from '../../src/model/types.ts';
import { ap, bf, mark4, outcomes, without } from '../helpers.ts';

type Make = () => FlightModel;
interface Case {
  bad: Make;
  good: Make;
  missing: Make;
  profile?: CraftProfile | null;
  /** Профіль для перевірки «недостатньо даних», якщо він інший. */
  missingProfile?: CraftProfile | null;
}
const noEvents = (m: FlightModel): FlightModel => ({ ...m, events: [] });
const noFast = (m: FlightModel): FlightModel => ({ ...m, highRate: [] });
const noParams = (m: FlightModel): FlightModel => ({ ...m, params: new Map() });
const err = (s: number, c: number): Make => () => ap({ errors: [[30, s, c]] });

export const CASES: Record<string, Case> = {
  'ap-vibration': { bad: () => ap({ vibe: [14, 12, 68] }), good: ap, missing: () => without(ap(), 'vibe') },
  'ap-clipping': { bad: () => ap({ clipPerSecond: 5 }), good: ap, missing: () => without(ap(), 'clip') },
  'ap-vibe-failsafe': { bad: err(29, 1), good: ap, missing: () => noEvents(ap()) },
  'ap-ekf-variance': { bad: () => ap({ ekfVariance: 1.1 }), good: ap, missing: () => without(ap(), 'ekf') },
  'ap-ekf-failsafe': { bad: err(17, 1), good: ap, missing: () => noEvents(ap()) },
  'ap-lane-switch': { bad: () => ap({ laneSwitchAt: 30 }), good: ap, missing: () => without(ap(), 'ekf') },
  'ap-estimator-split': {
    bad: () => {
      const m = ap();
      const c = m.channels.get('ekfRoll.1')!;
      m.channels.set('ekfRoll.1', { ...c, v: c.v.map((v, i) => (c.t[i]! > 30 && c.t[i]! < 36 ? v + 14 : v)) });
      return m;
    }, good: ap, missing: () => without(ap(), 'ekfRoll.1'),
  },
  'ap-mag-interference': { bad: () => ap({ magInterference: 0.9 }), good: ap, missing: () => without(ap(), 'mag') },
  'ap-compass-health': { bad: err(3, 4), good: ap, missing: () => noEvents(ap()) },
  'ap-board-voltage': { bad: () => ap({ vccSag: 0.45 }), good: ap, missing: () => without(ap(), 'vcc') },
  'ap-attitude-divergence': { bad: () => ap({ motorFailAt: 50 }), good: ap, missing: () => without(ap(), 'attDes') },
  'ap-thrust-loss': { bad: err(25, 1), good: ap, missing: () => noEvents(ap()) },
  'ap-crash': { bad: err(12, 1), good: ap, missing: () => noEvents(ap()) },
  'ap-cpu-load': { bad: () => ap({ cpuLoad: 93 }), good: ap, missing: () => without(ap(), 'cpu') },
  'ap-power-cut': { bad: () => ap({ brownout: true }), good: ap, missing: () => without(ap(), 'alt') },
  'ap-notch-missing': { bad: () => ap({ notch: false, motorNoise: 0.3 }), good: ap, missing: () => noParams(ap()) },
  'ap-notch-tracking': { bad: () => ap({ params: { INS_HNTCH_MODE: 1, INS_HNTCH_REF: 1 } }), good: () => ap({ params: { INS_HNTCH_MODE: 1, INS_HNTCH_REF: 0.3 } }), missing: () => noParams(ap()) },
  'log-loss': { bad: () => ap({ logDrops: 900 }), good: ap, missing: () => ((m) => ({ ...m, integrity: { ...m.integrity, lossFraction: null } }))(ap()) },
  'bf-gyro-noise': { bad: () => bf({ motorNoise: 25, rpmFilter: false }), good: bf, missing: () => without(bf(), 'gyro') },
  'bf-dterm-noise': { bad: () => bf({ motorNoise: 30, rpmFilter: false, pid: { roll: [45, 80, 60], pitch: [47, 84, 64], yaw: [45, 80, 0] } }), good: bf, missing: () => without(bf(), 'pidD') },
  'bf-rpm-filter': { bad: () => bf({ rpmFilter: false, erpm: false }), good: bf, missing: () => noParams(bf()) },
  'bf-disarm': {
    bad: () => ((m) => ({ ...m, events: m.events.map((e) => (e.code.startsWith('bf.disarm') ? { ...e, code: 'bf.disarm.6' } : e)) }))(bf()), good: bf, missing: () => bf({ cut: true }),
  },
  'bf-gyro-saturation': {
    bad: () => {
      const m = without(bf(), 'gyroRaw');
      const c = m.channels.get('gyro.roll')!;
      m.channels.set('gyro.roll', { ...c, v: c.v.map((v, i) => (i > 40000 && i < 40100 ? 2000 : v)) });
      return m;
    }, good: bf, missing: () => without(bf(), 'gyro'),
  },
  'frame-resonance': { bad: () => bf({ resonance: { hz: 148, amp: 9 } }), good: bf, missing: () => noFast(without(ap())) },
  'motor-noise': { bad: () => bf({ motorNoise: 40 }), good: bf, missing: () => noFast(ap()) },
  'pid-oscillation': { bad: () => bf({ oscillation: { hz: 22, amp: 25 } }), good: bf, missing: () => without(bf(), 'setpoint') },
  'step-overshoot': { bad: () => bf({ zeta: 0.35 }), good: bf, missing: () => bf({ sticks: 4 }) },
  'step-sluggish': { bad: () => bf({ loopHz: 2.6, zeta: 1 }), good: bf, missing: () => bf({ sticks: 4 }) },
  'motor-saturation': {
    bad: () => {
      const m = bf();
      const c = m.channels.get('motor.2')!;
      m.channels.set('motor.2', { ...c, v: c.v.map((v, i) => (c.t[i]! > 20 && c.t[i]! < 21.5 ? 100 : v)) });
      return m;
    }, good: bf, missing: () => without(bf(), 'motor'),
  },
  'motor-imbalance': { bad: () => bf({ imbalance: { motor: 2, add: 0.16 } }), good: bf, missing: () => without(bf(), 'motor') },
  'esc-desync': { bad: () => bf({ desync: { motor: 1, at: 25 } }), good: bf, missing: () => bf({ erpm: false, rpmFilter: false }) },
  'battery-low': { bad: () => bf({ startSoc: 0.04 }), good: bf, missing: () => without(bf(), 'vbat'), profile: mark4 },
  'battery-resistance': { bad: () => bf({ resistance: 0.12 }), good: bf, missing: () => without(bf(), 'current') },
  'battery-capacity': {
    bad: () => {
      const m = bf();
      const c = m.channels.get('mah')!;
      m.channels.set('mah', { ...c, v: c.v.map((v) => v + 13000) });
      return m;
    }, good: bf, missing: bf, profile: mark4, missingProfile: null,
  },
  'battery-cells': { bad: bf, good: bf, missing: bf, profile: mark4, missingProfile: null },
  'gps-lost': { bad: () => bf({ gps: { sats: 19, dropAt: 12 } }), good: bf, missing: () => bf({ gps: null }) },
  'gps-quality': { bad: () => ap({ gps: { sats: 8, hdop: 2.6, dropAt: null, jumpAt: null } }), good: ap, missing: () => without(ap(), 'gps') },
  'gps-jump': { bad: () => ap({ gps: { sats: 17, hdop: 0.8, dropAt: null, jumpAt: 30 } }), good: ap, missing: () => without(ap(), 'pos') },
  'radio-link': { bad: () => bf({ rssiFloor: 0.1 }), good: bf, missing: () => without(bf(), 'rssi', 'lq') },
  'radio-failsafe': { bad: () => bf({ failsafe: { at: 20, seconds: 2 } }), good: bf, missing: () => without(bf(), 'failsafe') },
  'battery-failsafe': { bad: err(6, 1), good: ap, missing: () => noEvents(ap()) },
  'hover-throttle': {
    bad: () => {
      const m = bf();
      const c = m.channels.get('throttle')!;
      m.channels.set('throttle', { ...c, v: c.v.map((v) => (v > 0.1 ? Math.min(1, v + 0.4) : v)) });
      return m;
    }, good: bf, missing: () => without(bf(), 'throttle'),
  },
};

/** Норма однакова для більшості правил: рахуємо її один раз на файл. */
const seen = new Map<Make, Map<unknown, ReturnType<typeof outcomes>>>();
function healthy(make: Make, profile: CraftProfile | null | undefined): ReturnType<typeof outcomes> {
  const by = seen.get(make) ?? new Map<unknown, ReturnType<typeof outcomes>>();
  seen.set(make, by);
  let o = by.get(profile);
  if (!o) by.set(profile, (o = outcomes(make(), profile)));
  return o;
}

/** Файли-частини виконуються паралельно. */
export function runShard(part: number, parts: number): void {
  for (const [id, c] of Object.entries(CASES).filter((_, i) => i % parts === part)) {
    describe(id, () => {
      it('спрацьовує на проблемі', () => {
        // Неправильна кількість банок — це помилка профілю, а не лога
        const o = outcomes(c.bad(), id === 'battery-cells' ? { ...mark4, cells: 3 } : c.profile)[id]!;
        expect(o, JSON.stringify(o)).toMatchObject({ status: 'fired' });
        if (o.status === 'fired') expect(o.evidence.length).toBeGreaterThan(0);
      });
      it('мовчить на нормі', () => {
        const o = healthy(c.good, c.profile)[id]!;
        expect(o, JSON.stringify(o)).toMatchObject({ status: 'ok' });
      });
      it('чесно каже «недостатньо даних»', () => {
        const o = outcomes(c.missing(), c.missingProfile === undefined ? c.profile : c.missingProfile)[id]!;
        expect(o, JSON.stringify(o)).toMatchObject({ status: 'nodata' });
        if (o.status === 'nodata') expect(o.missing.length).toBeGreaterThan(0);
      });
    });
  }
}
