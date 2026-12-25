import { isPrivateParam, withoutIds } from './private.ts';
import type { DataFlashLog } from '../parsers/ardupilot/dataflash.ts';
import { dropDeadBattery, lowerBound } from './series.ts';
import { guessCells, localPosition, parseVersion } from './fromBetaflight.ts';
import type { Burst, Channel, FlightEvent, FlightModel, HighRate, ModeSpan, ParamValue } from './types.ts';

/** Mode::Number з ArduCopter/mode.h (Copter-4.6.3). */
const COPTER_MODES: Record<number, string> = {
  0: 'STABILIZE', 1: 'ACRO', 2: 'ALT_HOLD', 3: 'AUTO', 4: 'GUIDED', 5: 'LOITER', 6: 'RTL', 7: 'CIRCLE', 9: 'LAND', 11: 'DRIFT', 13: 'SPORT',
  14: 'FLIP', 15: 'AUTOTUNE', 16: 'POSHOLD', 17: 'BRAKE', 18: 'THROW', 19: 'AVOID_ADSB', 20: 'GUIDED_NOGPS', 21: 'SMART_RTL', 22: 'FLOWHOLD',
  23: 'FOLLOW', 24: 'ZIGZAG', 25: 'SYSTEMID', 26: 'AUTOROTATE', 27: 'AUTO_RTL', 28: 'TURTLE',
};
const DEG = 180 / Math.PI;

/** Mode::Number з ArduPlane/mode.h. */
const PLANE_MODES: Record<number, string> = {
  0: 'MANUAL', 1: 'CIRCLE', 2: 'STABILIZE', 3: 'TRAINING', 4: 'ACRO', 5: 'FBWA', 6: 'FBWB', 7: 'CRUISE', 8: 'AUTOTUNE', 10: 'AUTO', 11: 'RTL', 12: 'LOITER',
  13: 'TAKEOFF', 14: 'AVOID_ADSB', 15: 'GUIDED', 16: 'INITIALISING', 17: 'QSTABILIZE', 18: 'QHOVER', 19: 'QLOITER', 20: 'QLAND', 21: 'QRTL', 22: 'QAUTOTUNE',
  23: 'QACRO', 24: 'THERMAL', 25: 'LOITER_ALT_QLAND', 26: 'AUTOLAND',
};

export function modelFromArduPilot(log: DataFlashLog, fileName: string): FlightModel {
  const msgs = texts(log);
  const fw = msgs.find((x) => /^(Ardu|APM|Blimp)/.test(x)) ?? log.text('VER', 'FWS', 0) ?? '';
  const params = readParams(log);
  // Без рядка прошивки апарат упізнаємо за параметрами: моторна група MOT_ є лише в коптера
  const vehicle = /plane/i.test(fw) ? 'plane' : /copter/i.test(fw) || (!fw && (params.size === 0 || [...params.keys()].some((k) => k.startsWith('MOT_')))) ? 'copter' : 'other';
  // Початок відліку — перше повідомлення з часом серед швидких потоків.
  let first = Infinity;
  let last = 0;
  for (const f of log.formats.values()) {
    const n = f.offsets.length;
    if (!n || f.columns[0] !== 'TimeUS' || ['FMTU', 'UNIT', 'MULT', 'PARM', 'ISBD'].includes(f.name)) continue;
    const a = log.num(f.name, 'TimeUS', 0);
    const b = log.num(f.name, 'TimeUS', n - 1);
    if (a > 0 && a < first) first = a;
    if (b > last && b < 1e13) last = b;
  }
  if (!Number.isFinite(first)) first = 0;
  const t0 = first;
  const sec = (us: Float64Array): Float64Array => {
    const out = new Float64Array(us.length);
    for (let i = 0; i < us.length; i++) out[i] = (us[i]! - t0) / 1e6;
    return out;
  };
  const duration = Math.max(0, (last - t0) / 1e6);
  const channels = new Map<string, Channel>();
  const times = new Map<string, Float64Array>();
  const put = (id: string, unit: string, msg: string, col: string, k = 1, rows?: Int32Array, tag = ''): void => {
    if (!log.has(msg, col)) return;
    const key = `${msg}:${tag}`;
    let t = times.get(key);
    if (!t) {
      t = sec(log.column(msg, 'TimeUS', rows));
      times.set(key, t);
    }
    if (!t.length) return;
    const raw = log.column(msg, col, rows);
    const v = new Float32Array(raw.length);
    for (let i = 0; i < v.length; i++) v[i] = raw[i]! * k;
    channels.set(id, { id, unit, t, v, source: tag ? `${msg}[${tag}].${col}` : `${msg}.${col}` });
  };
  const inst = (msg: string, col: string, fn: (i: number, rows: Int32Array) => void): void => {
    if (!log.has(msg)) return;
    const c = [col, 'I', 'IMU', 'Inst', 'Instance', 'C'].find((x) => log.has(msg, x));
    if (!c) fn(0, Int32Array.from({ length: log.count(msg) }, (_, i) => i));
    else for (const [i, rows] of log.instances(msg, c)) fn(i, rows);
  };

  put('gyro.roll', '°/s', 'RATE', 'R');
  put('gyro.pitch', '°/s', 'RATE', 'P');
  put('gyro.yaw', '°/s', 'RATE', 'Y');
  // Без RATE (старі логи, літак) беремо перший IMU: у ньому рад/с
  if (!channels.has('gyro.roll')) inst('IMU', 'I', (i, rows) => {
    if (i === 0) (['roll', 'pitch', 'yaw'] as const).forEach((axis, k) => put(`gyro.${axis}`, '°/s', 'IMU', `Gyr${'XYZ'[k]!}`, 180 / Math.PI, rows));
  });
  put('setpoint.roll', '°/s', 'RATE', 'RDes');
  put('setpoint.pitch', '°/s', 'RATE', 'PDes');
  put('setpoint.yaw', '°/s', 'RATE', 'YDes');
  for (const [msg, axis] of [['PIDR', 'roll'], ['PIDP', 'pitch'], ['PIDY', 'yaw']] as const)
    for (const [col, id] of [['P', 'P'], ['I', 'I'], ['D', 'D'], ['FF', 'F']] as const) put(`pid${id}.${axis}`, '%', msg, col, 100);
  put('att.roll', '°', 'ATT', 'Roll');
  put('att.pitch', '°', 'ATT', 'Pitch');
  put('attDes.roll', '°', 'ATT', 'DesRoll');
  put('attDes.pitch', '°', 'ATT', 'DesPitch');
  if (vehicle === 'plane') {
    // У Plane CTUN.ThO — відсотки, а газ підйомних моторів квадроплана — у QTUN.ThO, частка одиниці
    put('throttle', '', 'CTUN', 'ThO', 0.01);
    put('liftThrottle', '', 'QTUN', 'ThO');
    const fwd = channels.get('throttle'), lift = channels.get('liftThrottle');
    if (fwd && lift) channels.set('throttle', { ...fwd, v: fwd.v.map((x, i) => {
      const k = Math.min(lift.t.length - 1, lowerBound(lift.t, fwd.t[i]!));
      return Math.abs(lift.t[k]! - fwd.t[i]!) < 0.5 ? Math.max(x, lift.v[k]!) : x;
    }) });
    channels.delete('liftThrottle');
  } else put('throttle', '', 'CTUN', 'ThO');
  put('alt', 'm', 'CTUN', 'Alt');
  put('vcc', 'V', 'POWR', 'Vcc');
  put('rssi', '%', 'RSSI', 'RXRSSI', 100);
  put('lq', '%', 'RSSI', 'RXLQ');
  put('cpu', '%', 'PM', 'Load', 0.1);
  put('longLoops', '', 'PM', 'NLon');
  put('logDrops', '', 'DSF', 'Dp');

  inst('VIBE', 'IMU', (i, rows) => {
    const tag = String(i);
    if (i === 0) for (const a of ['x', 'y', 'z']) put(`vibe.${a}`, 'm/s²', 'VIBE', `Vibe${a.toUpperCase()}`, 1, rows, tag);
    put(`clip.${i}`, '', 'VIBE', 'Clip', 1, rows, tag);
  });
  // До 4.1 лічильники обмеження йшли трьома стовпцями.
  for (let i = 0; i < 3; i++) if (log.has('VIBE', `Clip${i}`)) put(`clip.${i}`, '', 'VIBE', `Clip${i}`);
  inst('BAT', 'Inst', (i, rows) => {
    if (channels.has('vbat')) return;
    put('vbat', 'V', 'BAT', 'Volt', 1, rows, String(i));
    put('current', 'A', 'BAT', 'Curr', 1, rows, String(i));
    put('mah', 'mAh', 'BAT', 'CurrTot', 1, rows, String(i));
  });
  dropDeadBattery(channels);
  // Без датчика струму ArduPilot пише постійний нуль: це не вимір.
  const cur = channels.get('current');
  if (cur && cur.v.every((x) => x === 0 || Number.isNaN(x))) {
    channels.delete('current');
    channels.delete('mah');
  }
  inst('GPS', 'I', (i, rows) => {
    if (channels.has('gps.sats')) return;
    put('gps.sats', '', 'GPS', 'NSats', 1, rows, String(i));
    put('gps.hdop', '', 'GPS', 'HDop', 1, rows, String(i));
    put('gps.fix', '', 'GPS', 'Status', 1, rows, String(i));
    put('gps.speed', 'm/s', 'GPS', 'Spd', 1, rows, String(i));
    const c = channels.get('gps.sats');
    if (c) localPosition(channels, log.column('GPS', 'Lat', rows), log.column('GPS', 'Lng', rows), c.t, 1, channels.get('gps.fix')?.v);
  });
  inst('XKF4', 'C', (i, rows) => {
    if (i !== 0) return;
    for (const [col, id] of [['SV', 'vel'], ['SP', 'pos'], ['SH', 'hgt'], ['SM', 'mag']] as const) put(`ekf.${id}`, '', 'XKF4', col, 1, rows, '0');
    put('ekf.primary', '', 'XKF4', 'PI', 1, rows, '0');
  });
  inst('XKF3', 'C', (i, rows) => {
    if (i !== 0) return;
    put('innov.velD', 'm/s', 'XKF3', 'IVD', 1, rows, '0');
    put('innov.posN', 'm', 'XKF3', 'IPN', 1, rows, '0');
    put('innov.posE', 'm', 'XKF3', 'IPE', 1, rows, '0');
  });
  inst('XKF1', 'C', (i, rows) => {
    if (i > 2) return;
    put(`ekfRoll.${i}`, '°', 'XKF1', 'Roll', 1, rows, String(i));
    put(`ekfPitch.${i}`, '°', 'XKF1', 'Pitch', 1, rows, String(i));
  });
  inst('MAG', 'I', (i, rows) => {
    if (i !== 0) return;
    const [x, y, z] = ['MagX', 'MagY', 'MagZ'].map((c) => log.column('MAG', c, rows));
    if (!x!.length) return;
    const t = sec(log.column('MAG', 'TimeUS', rows));
    channels.set('mag.field', { id: 'mag.field', unit: 'mGauss', t, v: Float32Array.from(x!, (q, k) => Math.hypot(q, y![k]!, z![k]!)), source: '|MAG[0]|' });
  });

  const pnum = (n: string): number | null => {
    const v = params.get(n)?.value;
    return typeof v === 'number' ? v : null;
  };
  const frame = log.has('MSG') ? texts(log).find((x) => x.startsWith('Frame:'))?.slice(6).trim() ?? '' : '';
  const byFrame: Record<number, number> = { 1: 4, 2: 6, 3: 8, 4: 8, 5: 6, 7: 3, 12: 12 };
  const motorCount = byFrame[pnum('FRAME_CLASS') ?? 1] ?? 4;
  // Вихід мотора шукаємо за SERVOx_FUNCTION (33 = Motor1 …), а не за номером каналу.
  const fnToOut = new Map<number, number>();
  for (let i = 1; i <= 14; i++) {
    const fn = pnum(`SERVO${i}_FUNCTION`);
    if (fn !== null) fnToOut.set(fn, i);
  }
  const lo = pnum('MOT_PWM_MIN') || 1000;
  const hi = pnum('MOT_PWM_MAX') || 2000;
  for (let k = 0; k < motorCount; k++) {
    const out = fnToOut.get(k < 8 ? 33 + k : 82 + k - 8) ?? (fnToOut.size ? null : k + 1);
    if (out === null || !log.has('RCOU', `C${out}`)) continue;
    put(`motor.${k}`, '%', 'RCOU', `C${out}`);
    const c = channels.get(`motor.${k}`);
    if (c) c.v = c.v.map((x) => (x > 0 ? ((x - lo) / (hi - lo)) * 100 : 0));
  }
  inst('ESC', 'Instance', (i, rows) => put(`rpm.${i}`, 'rpm', 'ESC', 'RPM', 1, rows, String(i)));

  // Події та режими
  const events: FlightEvent[] = [];
  const modes: ModeSpan[] = [];
  const armed: { t0: number; t1: number }[] = [];
  const each = (msg: string, fn: (t: number, i: number) => void): void => {
    for (let i = 0; i < log.count(msg); i++) fn((log.num(msg, 'TimeUS', i) - t0) / 1e6, i);
  };
  const names = vehicle === 'copter' ? COPTER_MODES : vehicle === 'plane' ? PLANE_MODES : {};
  each('MODE', (t, i) => {
    const n = log.num('MODE', 'ModeNum', i);
    const name = names[n] ?? `MODE ${n}`;
    const prev = modes[modes.length - 1];
    if (prev) prev.t1 = t;
    modes.push({ t0: Math.max(0, t), t1: duration, name });
    events.push({ t: Math.max(0, t), kind: 'mode', code: 'mode', text: name });
  });
  const arm = (t: number, on: boolean): void => {
    const cur = armed[armed.length - 1];
    if (on && (!cur || Number.isFinite(cur.t1))) {
      armed.push({ t0: t, t1: Infinity });
      events.push({ t, kind: 'arm', code: 'arm' });
    } else if (!on && cur && !Number.isFinite(cur.t1)) {
      cur.t1 = t;
      events.push({ t, kind: 'disarm', code: 'disarm' });
    }
  };
  // ARM і EV 10/11 повідомляють про ту саму подію: беремо одне джерело, інакше озброєння подвоюється
  const byArm = log.has('ARM', 'ArmState');
  if (byArm) each('ARM', (t, i) => arm(t, log.num('ARM', 'ArmState', i) === 1));
  each('EV', (t, i) => {
    const id = log.num('EV', 'Id', i);
    if (id === 10 || id === 11 || id === 15) {
      if (id !== 15 && !byArm) arm(t, id === 10);
    } else events.push({ t, kind: id === 19 ? 'gps' : id === 60 || id === 62 ? 'ekf' : 'info', code: `ap.ev.${id}` });
  });
  const openEnd = armed.length > 0 && !Number.isFinite(armed[armed.length - 1]!.t1);
  for (const a of armed) if (!Number.isFinite(a.t1)) a.t1 = duration;
  if (!armed.length && channels.has('throttle')) armed.push({ t0: 0, t1: duration });
  each('ERR', (t, i) => {
    const sub = log.num('ERR', 'Subsys', i);
    const code = log.num('ERR', 'ECode', i);
    const fs = [5, 6, 7, 8, 9, 17, 23, 29, 31].includes(sub);
    events.push({ t, kind: code === 0 ? 'info' : fs ? 'failsafe' : 'error', code: `ap.err.${sub}.${code}` });
  });
  each('MSG', (t, i) => events.push({ t: Math.max(0, t), kind: 'message', code: 'msg', text: withoutIds(log.text('MSG', 'Message', i)) }));
  events.sort((a, b) => a.t - b.t);

  const known = log.integrity;
  return {
    stack: 'ardupilot', ...(log.legacyTime ? { legacy: true } : {}), fileName, sessionIndex: 0, firmware: fw.replace(/\s*\([0-9a-f]{7,}\)/, ''), version: parseVersion(fw), board: boardName(msgs), craft: '', frame, vehicle,
    duration, armed, modes, events, channels, highRate: highRate(log, t0, pnum), params,
    integrity: { bytes: known.size, records: known.messages, corrupt: known.resyncs, lossFraction: dropFraction(log, channels.get('logDrops')), truncated: known.truncated || openEnd, cleanEnd: !openEnd },
    motorCount, poles: pnum('SERVO_BLH_POLES'), cells: guessCells(channels.get('vbat'), null), hasPosition: channels.has('pos.e'),
  };
}

function texts(log: DataFlashLog): string[] {
  const out: string[] = [];
  for (let i = 0; i < Math.min(60, log.count('MSG')); i++) out.push(log.text('MSG', 'Message', i));
  return out;
}

/** Рядок плати містить серійний номер після назви («fmuv3 0025 003E…»): його відкидаємо. */
function boardName(msgs: string[]): string {
  const i = msgs.findIndex((x) => /^(Ardu|APM)/.test(x));
  if (i < 0) return '';
  for (const x of msgs.slice(Math.max(0, i + 1), i + 6)) if (!/^(ChibiOS|NuttX|Param|RC|IMU|Frame|GPS|EKF|Arm)/i.test(x) && /^[A-Za-z][\w+-]*(\s+[0-9A-F]{8}\b.*)?$/i.test(x)) return x.split(' ')[0] ?? '';
  return '';
}

function readParams(log: DataFlashLog): Map<string, ParamValue> {
  const out = new Map<string, ParamValue>();
  const withDefault = log.has('PARM', 'Default');
  for (let i = 0; i < log.count('PARM'); i++) {
    const name = log.text('PARM', 'Name', i);
    if (isPrivateParam(name)) continue;
    const def = withDefault ? log.num('PARM', 'Default', i) : NaN;
    const prev = out.get(name);
    // Зміна параметра в польоті пишеться без типового значення, тож зберігаємо відоме раніше.
    out.set(name, { value: tidy(log.num('PARM', 'Value', i)), ...(Number.isFinite(def) ? { def: tidy(def) } : prev?.def !== undefined ? { def: prev.def } : {}) });
  }
  return out;
}

/** float32 0.135 читається як 0.13500000536…; округлюємо до точності самого float32. */
const tidy = (x: number): number => (Number.isInteger(x) ? x : Number(x.toPrecision(7)));

function dropFraction(log: DataFlashLog, dp: Channel | undefined): number | null {
  if (!dp || !dp.v.length) return null;
  const lost = Math.max(0, dp.v[dp.v.length - 1]! - dp.v[0]!);
  return lost / (lost + log.integrity.messages);
}

/** Пакети ISBH/ISBD або сирі GYR: лише вони придатні для спектра моторів. */
function highRate(log: DataFlashLog, t0: number, pnum: (n: string) => number | null): HighRate[] {
  const out: HighRate[] = [];
  const isb = new Map<string, { sensor: 'gyro' | 'accel'; inst: number; bursts: Burst[] }>();
  const nH = log.count('ISBH');
  const nD = log.count('ISBD');
  if (nH && nD) {
    const dataN = log.column('ISBD', 'N');
    const dataSeq = log.column('ISBD', 'seqno');
    let d = 0;
    for (let i = 0; i < nH; i++) {
      const n = log.num('ISBH', 'N', i);
      const count = log.num('ISBH', 'smp_cnt', i);
      const parts = Math.floor(count / 32);
      while (d < nD && dataN[d] !== n) d++;
      if (d + parts > nD) break;
      let ok = true;
      for (let q = 0; q < parts; q++) if (dataN[d + q] !== n || dataSeq[d + q] !== q) { ok = false; break; }
      if (!ok) continue; // неповний пакет зіпсував би спектр
      const gyro = log.num('ISBH', 'type', i) === 1;
      const inst = log.num('ISBH', 'instance', i);
      const k = (gyro ? DEG : 1) / log.num('ISBH', 'mul', i);
      const len = parts * 32;
      const axes: Burst['axes'] = [new Float32Array(len), new Float32Array(len), new Float32Array(len)];
      for (let q = 0; q < parts; q++) {
        log.int16Array('ISBD', 'x', d + q, axes[0], q * 32, k);
        log.int16Array('ISBD', 'y', d + q, axes[1], q * 32, k);
        log.int16Array('ISBD', 'z', d + q, axes[2], q * 32, k);
      }
      d += parts;
      const key = `${gyro ? 'g' : 'a'}${inst}`;
      const entry = isb.get(key) ?? { sensor: gyro ? 'gyro' as const : 'accel' as const, inst, bursts: [] };
      entry.bursts.push({ t: (log.num('ISBH', 'SampleUS', i) - t0) / 1e6, rate: log.num('ISBH', 'smp_rate', i), axes });
      isb.set(key, entry);
    }
    // Правило з ArduPilot WebTools FilterReview: за INS_LOG_BAT_OPT біт 2 друга половина екземплярів — після фільтрів.
    const opt = pnum('INS_LOG_BAT_OPT') ?? 0;
    const both = (opt & 4) !== 0 || ((opt & 2) !== 0 && (opt & 1) !== 0);
    for (const sensor of ['gyro', 'accel'] as const) {
      const list = [...isb.values()].filter((e) => e.sensor === sensor).sort((a, b) => a.inst - b.inst);
      const half = both && list.length > 1 ? list.length / 2 : list.length;
      list.forEach((e, k) => {
        const post = both ? k >= half : (opt & 2) !== 0;
        const stage = post ? 'post' : 'pre';
        if (!out.some((o) => o.sensor === sensor && o.stage === stage)) out.push({ sensor, stage, unit: sensor === 'gyro' ? '°/s' : 'm/s²', source: `ISBD[${e.inst}]`, bursts: e.bursts });
      });
    }
  }
  if (!out.some((o) => o.sensor === 'gyro') && log.has('GYR', 'GyrX')) {
    const opt = pnum('INS_RAW_LOG_OPT') ?? 0;
    const list = [...log.instances('GYR', 'I')];
    const both = (opt & 8) !== 0 && list.length > 1;
    list.forEach(([i, rows], k) => {
      const stage = both ? (k >= list.length / 2 ? 'post' : 'pre') : (opt & 4) !== 0 ? 'post' : 'pre';
      if (out.some((o) => o.sensor === 'gyro' && o.stage === stage)) return;
      const t = log.column('GYR', log.has('GYR', 'SampleUS') ? 'SampleUS' : 'TimeUS', rows);
      const cols = ['GyrX', 'GyrY', 'GyrZ'].map((c) => log.column('GYR', c, rows));
      const bursts = splitRaw(t, cols, t0);
      if (bursts.length) out.push({ sensor: 'gyro', stage, unit: '°/s', source: `GYR[${i}]`, bursts });
    });
  }
  return out;
}

/** Сирий потік ріжемо на шматки без пропусків: дірка всередині вікна FFT дає хибні частоти. */
function splitRaw(t: Float64Array, cols: Float64Array[], t0: number): Burst[] {
  const n = t.length;
  if (n < 1024) return [];
  const diffs = Float64Array.from({ length: Math.min(5000, n - 1) }, (_, i) => t[i + 1]! - t[i]!).sort();
  const dt = diffs[diffs.length >> 1]!;
  const bursts: Burst[] = [];
  let a = 0;
  for (let i = 1; i <= n; i++) {
    if (i < n && t[i]! - t[i - 1]! < dt * 1.8 && i - a < 4096) continue;
    if (i - a >= 512) {
      const span = (t[i - 1]! - t[a]!) / (i - a - 1);
      const axes = cols.map((c) => Float32Array.from(c.subarray(a, i), (x) => x * DEG)) as unknown as Burst['axes'];
      bursts.push({ t: (t[a]! - t0) / 1e6, rate: 1e6 / span, axes });
    }
    a = i;
  }
  return bursts;
}
