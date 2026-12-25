import { channelGroup, sampleRate } from './series.ts';
import { MIN_STEP_RATE } from '../dsp/step.ts';
import { param, type FlightModel } from './types.ts';

/** Чого бракує в журналі та що це закриває. Текст і порада — у перекладах (`gaps`). */
export type GapId =
  | 'apSlowRate' | 'apFastImu' | 'apPid' | 'apRpm' | 'apLowGyroOnly' | 'bfRate' | 'bfRpm' | 'bfRaw' | 'battery' | 'current' | 'gps' | 'radio' | 'motors' | 'noFlight' | 'mag' | 'apLegacy';

export function gapsOf(m: FlightModel): GapId[] {
  // Поради щодо параметрів старій прошивці не підходять: пояснюємо одним рядком
  if (m.legacy) return ['apLegacy'];
  const out: GapId[] = [];
  const has = (id: string): boolean => m.channels.has(id);
  const some = (p: string): boolean => channelGroup(m, p).length > 0;
  if (m.stack === 'ardupilot') {
    if (!m.highRate.some((h) => h.sensor === 'gyro')) out.push(has('gyro.roll') ? 'apLowGyroOnly' : 'apFastImu');
    const sp = m.channels.get('setpoint.roll');
    if (sp && sampleRate(sp) < MIN_STEP_RATE) out.push('apSlowRate');
    if (!has('setpoint.roll') || !has('pidP.roll')) out.push('apPid');
    if (!some('rpm')) out.push('apRpm');
    if (!has('mag.field')) out.push('mag');
  } else {
    const g = m.channels.get('gyro.roll');
    if (!g || sampleRate(g) < 900) out.push('bfRate');
    if (!has('gyroRaw.roll')) out.push('bfRaw');
    if (!some('rpm')) out.push('bfRpm');
  }
  if (!some('motor')) out.push('motors');
  if (!has('vbat')) out.push('battery');
  if (!has('current')) out.push('current');
  if (!has('gps.sats')) out.push('gps');
  if (!has('rssi') && !has('lq')) out.push('radio');
  if (!m.armed.length) out.push('noFlight');
  return out;
}

/** Біти LOG_BITMASK, яких не вистачає для повного аналізу (ArduCopter defines.h). */
export const WANTED_BITS: { bit: number; name: string }[] = [
  { bit: 0, name: 'ATTITUDE_FAST' }, { bit: 2, name: 'GPS' }, { bit: 3, name: 'PM' }, { bit: 7, name: 'IMU' },
  { bit: 9, name: 'CURRENT' }, { bit: 10, name: 'RCOUT' }, { bit: 12, name: 'PID' }, { bit: 13, name: 'COMPASS' },
];

export function missingBits(m: FlightModel): { list: string[]; value: number; suggested: number } | null {
  const v = param(m, 'LOG_BITMASK');
  if (v === null) return null;
  const list = WANTED_BITS.filter((b) => (v & (1 << b.bit)) === 0);
  return { list: list.map((b) => b.name), value: v, suggested: list.reduce((s, b) => s | (1 << b.bit), v) };
}
