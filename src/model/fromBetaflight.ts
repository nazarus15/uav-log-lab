import { dropDeadBattery } from './series.ts';
import type { BbSession, BbTable } from '../parsers/betaflight/blackbox.ts';
import type { Channel, FlightEvent, FlightModel, ModeSpan, ParamValue } from './types.ts';

/** boxId_e з fc/rc_modes.h Betaflight 2025.12.5. У старіших версіях (4.3–4.5) немає ALTHOLD, CHIRP і POSHOLD, тож біти зсунуті. */
const FLIGHT_BOXES: [number, string][] = [[1, 'ANGLE'], [2, 'HORIZON'], [4, 'ALTHOLD'], [8, 'FAILSAFE'], [9, 'POSHOLD'], [10, 'GPS RESCUE']];
const FLIGHT_BOXES_OLD: [number, string][] = [[1, 'ANGLE'], [2, 'HORIZON'], [6, 'FAILSAFE'], [7, 'GPS RESCUE']];

export function parseVersion(s: string): [number, number, number] | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(s);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function modelFromBetaflight(s: BbSession, fileName: string): FlightModel {
  const h = s.headers;
  const num = (k: string, i = 0): number | null => {
    const x = Number(h.get(k)?.split(',')[i]);
    return h.has(k) && Number.isFinite(x) ? x : null;
  };
  const revision = h.get('Firmware revision') ?? h.get('Firmware type') ?? 'Blackbox';
  const version = parseVersion(revision);
  const t0 = s.main.time[0] ?? 0;
  const time = (tab: BbTable): Float64Array => Float64Array.from(tab.time, (x) => (x - t0) / 1e6);
  const tMain = time(s.main);
  const tGps = time(s.gps);
  const duration = tMain.length ? tMain[tMain.length - 1]! : 0;
  const channels = new Map<string, Channel>();
  const add = (id: string, unit: string, src: string, tab: BbTable, t: Float64Array, map: (x: number) => number): void => {
    const c = tab.columns.get(src);
    if (!c || c.length === 0) return;
    const v = new Float32Array(c.length);
    for (let i = 0; i < c.length; i++) v[i] = map(c[i]!);
    channels.set(id, { id, unit, t, v, source: src });
  };
  const main = (id: string, unit: string, src: string, k = 1): void => add(id, unit, src, s.main, tMain, (x) => x * k);

  const hi = num('blackbox_high_resolution') ? 0.1 : 1;
  // gyro_scale — float, записаний як шістнадцяткові біти; для Betaflight це 1.0 (значення вже в °/с).
  ['roll', 'pitch', 'yaw'].forEach((axis, k) => {
    main(`gyro.${axis}`, '°/s', `gyroADC[${k}]`, hi);
    main(`gyroRaw.${axis}`, '°/s', `gyroUnfilt[${k}]`, hi);
    main(`setpoint.${axis}`, '°/s', `setpoint[${k}]`, hi);
    // Внески PID у тисячних частках діапазону змішувача: 1000 = 100 %.
    for (const term of ['P', 'I', 'D', 'F']) main(`pid${term}.${axis}`, '%', `axis${term}[${k}]`, 0.1);
  });
  const debugMode = num('debug_mode');
  // До 4.5 нефільтрований гіроскоп писали лише через debug_mode = GYRO_SCALED (6).
  if (!channels.has('gyroRaw.roll') && debugMode === 6 && version && version[0] === 4 && version[1] < 5)
    ['roll', 'pitch', 'yaw'].forEach((a, k) => main(`gyroRaw.${a}`, '°/s', `debug[${k}]`));

  const low = num('motorOutput', 0) ?? num('minthrottle') ?? 1000;
  const high = num('motorOutput', 1) ?? num('maxthrottle') ?? 2000;
  const poles = num('motor_poles');
  let motorCount = 0;
  while (s.main.columns.has(`motor[${motorCount}]`)) motorCount++;
  for (let k = 0; k < motorCount; k++) {
    add(`motor.${k}`, '%', `motor[${k}]`, s.main, tMain, (x) => ((x - low) / (high - low)) * 100);
    // eRPM записано в сотнях; механічні оберти = eRPM / (полюси / 2).
    if (poles) add(`rpm.${k}`, 'rpm', `eRPM[${k}]`, s.main, tMain, (x) => (x * 100) / (poles / 2));
  }
  if (s.main.columns.has('setpoint[3]')) main('throttle', '', 'setpoint[3]', 0.001);
  else add('throttle', '', 'rcCommand[3]', s.main, tMain, (x) => (x * hi - 1000) / 1000);
  // До 4.0 напругу писали в десятих вольта, до 3.1 — сирим кодом АЦП (flightlog_fields_presenter.js, vbatADCToMillivolts)
  const old = !!version && version[0] < 4, adc = !!version && (version[0] < 3 || (version[0] === 3 && version[1] < 1));
  main('vbat', 'V', 'vbatLatest', adc ? (33 * 10 * (num('vbatscale') ?? 110)) / 4095 / 1000 : old ? 0.1 : 0.01);
  if (!adc) main('current', 'A', 'amperageLatest', 0.01);
  dropDeadBattery(channels);
  main('alt', 'm', 'baroAlt', 0.01);
  main('rssi', '%', 'rssi', 100 / 1023);
  const g = num('acc_1G') ?? 2048;
  ['x', 'y', 'z'].forEach((a, k) => main(`acc.${a}`, 'm/s²', `accSmooth[${k}]`, 9.80665 / g));

  const amps = channels.get('current');
  if (amps) {
    const v = new Float32Array(amps.v.length);
    let q = 0;
    for (let i = 1; i < v.length; i++) {
      q += (amps.v[i]! * Math.min(0.5, amps.t[i]! - amps.t[i - 1]!)) / 3.6;
      v[i] = q;
    }
    channels.set('mah', { id: 'mah', unit: 'mAh', t: amps.t, v, source: '∫ amperageLatest' });
  }

  add('gps.sats', '', 'GPS_numSat', s.gps, tGps, (x) => x);
  const gpsAlt = version && version[0] < 4 ? 1 : 0.1;
  add('gps.alt', 'm', 'GPS_altitude', s.gps, tGps, (x) => x * gpsAlt);
  add('gps.speed', 'm/s', 'GPS_speed', s.gps, tGps, (x) => x * 0.01);
  localPosition(channels, s.gps.columns.get('GPS_coord[0]'), s.gps.columns.get('GPS_coord[1]'), tGps, 1e-7);

  // Режими й події
  const events: FlightEvent[] = [];
  const at = (us: number): number => (us - t0) / 1e6;
  const boxes = version && version[0] >= 2025 ? FLIGHT_BOXES : FLIGHT_BOXES_OLD;
  const flagName = (f: number): string => boxes.filter(([b]) => f & (1 << b)).map(([, n]) => n).join(' + ') || 'ACRO';
  const modes: ModeSpan[] = [];
  const setMode = (t: number, name: string): void => {
    const last = modes[modes.length - 1];
    if (last?.name === name) return;
    if (last) last.t1 = t;
    modes.push({ t0: t, t1: duration, name });
  };
  const first = s.slow.columns.get('flightModeFlags')?.[0];
  // flightModeFlags у S-кадрі вже містить rcModeActivationMask, де біт 0 — ARM.
  setMode(0, first === undefined ? 'ACRO' : flagName(first));
  events.push({ t: 0, kind: 'arm', code: 'bf.start' });
  for (const e of s.events) {
    const t = at(e.time);
    if (e.type === 'flightMode') {
      setMode(t, flagName(e.value));
      events.push({ t, kind: 'mode', code: 'mode', text: flagName(e.value) });
    } else if (e.type === 'disarm') events.push({ t, kind: e.value === 1 || e.value === 5 || e.value === 6 ? 'error' : 'disarm', code: `bf.disarm.${e.value}` });
    else if (e.type === 'loggingResume') events.push({ t, kind: 'info', code: 'bf.resume' });
    else if (e.type === 'inflightAdjustment') events.push({ t, kind: 'info', code: 'bf.adjust', text: String(e.value) });
  }
  const phase = s.slow.columns.get('failsafePhase');
  const rx = s.slow.columns.get('rxSignalReceived');
  if (phase) {
    const tSlow = time(s.slow);
    const v = Float32Array.from(phase, (p, i) => (p > 0 || rx?.[i] === 0 ? Math.max(1, p) : 0));
    channels.set('failsafe', { id: 'failsafe', unit: '', t: tSlow, v, source: 'failsafePhase' });
    for (let i = 0; i < v.length; i++) {
      if (v[i]! > 0 && (i === 0 || v[i - 1] === 0)) events.push({ t: tSlow[i]!, kind: 'failsafe', code: `bf.failsafe.${v[i]}` });
      if (v[i] === 0 && i > 0 && v[i - 1]! > 0) events.push({ t: tSlow[i]!, kind: 'info', code: 'bf.failsafe.end' });
    }
  }
  events.sort((a, b) => a.t - b.t);

  const params = new Map<string, ParamValue>();
  // DeviceUID (mcu_id) і координати — приватні: до моделі вони не потрапляють.
  for (const [k, v] of h) {
    if (/^(Field |Product|Data version|DeviceUID|Log start datetime|Firmware|Board|Craft name|I interval|P interval|P ratio|gyro_scale|acc_1G|vbatref|vbat_scale)/.test(k)) continue;
    const x = Number(v);
    params.set(k, { value: v !== '' && Number.isFinite(x) ? x : v });
  }
  const f = s.integrity.frames;
  const kept = f.I + f.P;
  const lost = s.integrity.droppedIterations;
  return {
    stack: 'betaflight', fileName, sessionIndex: s.index, firmware: revision.replace(/\s*\([0-9a-f]{7,}\)/, ''), version,
    board: h.get('Board information') ?? '', craft: h.get('Craft name') ?? '', vehicle: 'copter', frame: motorCount ? `${motorCount} motors` : '',
    duration, armed: duration > 0 ? [{ t0: 0, t1: duration }] : [], modes, events, channels, highRate: [], params,
    integrity: { bytes: s.integrity.bytes, records: kept + f.S + f.G + f.H + f.E, corrupt: s.integrity.corruptFrames, lossFraction: kept ? lost / (kept + lost) : null, truncated: !s.integrity.cleanEnd, cleanEnd: s.integrity.cleanEnd },
    motorCount, poles, cells: guessCells(channels.get('vbat'), num('vbatcellvoltage', 2)), hasPosition: channels.has('pos.e'),
  };
}

/** Та сама формула, що в sensors/battery.c: напруга / vbatmaxcellvoltage + 1. */
export function guessCells(vbat: Channel | undefined, maxCellRaw: number | null): number | null {
  if (!vbat || vbat.v.length === 0) return null;
  const start = vbat.v.subarray(0, Math.max(1, Math.min(200, vbat.v.length)));
  const v = Math.max(...start);
  if (!(v > 2)) return null;
  const max = maxCellRaw ? (maxCellRaw > 100 ? maxCellRaw / 100 : maxCellRaw / 10) : 4.3;
  return Math.floor(v / max) + 1;
}

/** Координати одразу перетворюються на метри від старту: абсолютні широта й довгота далі не йдуть. */
export function localPosition(channels: Map<string, Channel>, lat: ArrayLike<number> | undefined, lon: ArrayLike<number> | undefined, t: Float64Array, k: number, fix?: ArrayLike<number>): void {
  if (!lat || !lon || lat.length < 2) return;
  // До тривимірного фіксу приймач пише нулі або випадкову точку
  const none = (i: number): boolean => (lat[i] === 0 && lon[i] === 0) || (fix !== undefined && fix[i]! < 3);
  let i0 = 0;
  while (i0 < lat.length && none(i0)) i0++;
  if (i0 >= lat.length) return;
  const la = lat[i0]! * k;
  const lo = lon[i0]! * k;
  const n = new Float32Array(lat.length);
  const e = new Float32Array(lat.length);
  const m = 111320;
  const c = Math.cos((la * Math.PI) / 180);
  for (let i = 0; i < n.length; i++) {
    const skip = none(i);
    n[i] = skip ? NaN : (lat[i]! * k - la) * m;
    e[i] = skip ? NaN : (lon[i]! * k - lo) * m * c;
  }
  channels.set('pos.n', { id: 'pos.n', unit: 'm', t, v: n, source: 'GPS' });
  channels.set('pos.e', { id: 'pos.e', unit: 'm', t, v: e, source: 'GPS' });
}
