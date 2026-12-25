import { rng } from './bytes.ts';
import { BlackboxWriter } from './blackboxWriter.ts';
import { CRAFTS, Pilot, Pt1, RateLoop, Resonator, currentAt, motorHz, restVoltage, throttleAt } from './physics.ts';

export interface BfScenario {
  seed: number;
  seconds: number;
  craft: keyof typeof CRAFTS;
  loopHz: number;
  zeta: number;
  delayMs: number;
  resonance: { hz: number; amp: number } | null;
  /** Амплітуда шуму моторів на гіро, °/с. */
  motorNoise: number;
  rpmFilter: boolean;
  /** Чи пишеться eRPM. */
  erpm: boolean;
  sticks: number;
  throttle: 'mixed' | 'hover';
  startSoc: number;
  resistance?: number;
  /** Постійна прибавка до команди мотора: зміщений центр мас або слабкий мотор. */
  imbalance: { motor: number; add: number } | null;
  desync: { motor: number; at: number } | null;
  failsafe: { at: number; seconds: number } | null;
  /** Момент, коли супутники зникають, і рівень газу не має значення. */
  gps: { sats: number; dropAt: number | null; dropAmps?: number } | null;
  rssiFloor: number;
  oscillation: { hz: number; amp: number } | null;
  pid: { roll: [number, number, number]; pitch: [number, number, number]; yaw: [number, number, number] };
  overrides: Record<string, string>;
  logDiv: number;
  highRes: boolean;
  /** Обірвати запис без «End of log». */
  cut: boolean;
}

export const BF_BASE: BfScenario = {
  seed: 1, seconds: 45, craft: 'mark4', loopHz: 9, zeta: 0.75, delayMs: 7, resonance: null, motorNoise: 7,
  rpmFilter: true, erpm: true, sticks: 260, throttle: 'mixed', startSoc: 0.95, imbalance: null, desync: null, failsafe: null,
  gps: { sats: 19, dropAt: null }, rssiFloor: 0.75, oscillation: null,
  pid: { roll: [45, 80, 30], pitch: [47, 84, 34], yaw: [45, 80, 0] }, overrides: {}, logDiv: 2, highRes: false, cut: false,
};

export interface SynthLog<S> {
  buffer: ArrayBuffer;
  scenario: S;
  rows: number;
}

const HOME = [500000000, 300000000]; // вигадані координати 50.0, 30.0

export function makeBetaflight(partial: Partial<BfScenario> = {}): SynthLog<BfScenario> {
  const s: BfScenario = { ...BF_BASE, ...partial };
  const craft = CRAFTS[s.craft];
  const R = s.resistance ?? craft.resistance;
  const r = rng(s.seed);
  const pidLoopUs = 250; // PID 4 кГц
  const dtUs = pidLoopUs * s.logDiv;
  const dt = dtUs / 1e6;
  const rate = 1 / dt;
  const hi = s.highRes ? 10 : 1;
  const [low, high] = [158, 2047];
  const cellsV = (soc: number): number => craft.cells * restVoltage(craft.chemistry, soc);
  const vbatref = Math.round(cellsV(s.startSoc) * 100);
  const mark4 = s.craft === 'mark4';

  const headers: [string, string][] = [
    ['Firmware type', 'Betaflight'],
    ['Firmware revision', `Betaflight 2025.12.5 (synthetic) ${mark4 ? 'SPEEDYBEEF405V4' : 'BETAFPVG473_V2'}`],
    ['Firmware date', 'Jan  1 2026 00:00:00'],
    ['Board information', mark4 ? 'SPBE SPEEDYBEEF405V4' : 'BEFH BETAFPVG473_V2'],
    ['Log start datetime', '0000-01-01T00:00:00.000'],
    ['Craft name', mark4 ? 'fpv10-mark4 (synthetic)' : 'Meteor75 Pro (synthetic)'],
    ['I interval', String(32000 / pidLoopUs)],
    ['P interval', String(s.logDiv)],
    ['P ratio', String(32000 / pidLoopUs / s.logDiv)],
    ['minthrottle', '1070'], ['maxthrottle', '2000'],
    ['gyro_scale', '0x3f800000'],
    ['motorOutput', `${low},${high}`],
    ['motor_kv', mark4 ? '900' : '22000'],
    ['acc_1G', '2048'],
    ['vbat_scale', '110'],
    ['vbatcellvoltage', craft.chemistry === 'liion' ? '300,330,420' : craft.chemistry === 'lihv' ? '330,350,435' : '330,350,430'],
    ['vbatref', String(vbatref)],
    ['currentSensor', '0,400'],
    ['looptime', '125'], ['gyro_sync_denom', '1'], ['pid_process_denom', '2'],
    ['tpa_rate', '65'], ['tpa_breakpoint', '1350'],
    ['rc_rates', '7,7,7'], ['rc_expo', '0,0,0'], ['rates', '67,67,67'],
    ['rollPID', s.pid.roll.join(',')], ['pitchPID', s.pid.pitch.join(',')], ['yawPID', s.pid.yaw.join(',')],
    ['levelPID', '50,75,75'], ['d_max', `${s.pid.roll[2]},${s.pid.pitch[2]},0`],
    ['dterm_lpf1_type', '0'], ['dterm_lpf1_static_hz', '75'], ['dterm_lpf1_dyn_hz', '75,150'],
    ['dterm_lpf2_type', '0'], ['dterm_lpf2_static_hz', '150'],
    ['iterm_relax', '1'], ['iterm_relax_cutoff', '15'], ['anti_gravity_gain', '80'],
    ['ff_weight', '120,125,120'],
    ['gyro_lpf1_type', '0'], ['gyro_lpf1_static_hz', '250'], ['gyro_lpf1_dyn_hz', '0,0'],
    ['gyro_lpf2_type', '0'], ['gyro_lpf2_static_hz', '500'],
    ['dyn_notch_max_hz', '600'], ['dyn_notch_count', s.rpmFilter ? '3' : '0'], ['dyn_notch_q', '300'], ['dyn_notch_min_hz', '100'],
    ['dshot_bidir', s.erpm ? '1' : '0'], ['motor_poles', String(craft.poles)],
    ['rpm_filter_harmonics', s.rpmFilter ? '3' : '0'], ['rpm_filter_weights', '100,100,100'], ['rpm_filter_q', '500'], ['rpm_filter_min_hz', '100'],
    ['motor_pwm_protocol', '6'], ['motor_idle', '550'],
    ['debug_mode', '0'], ['features', '541130760'],
    ['blackbox_high_resolution', s.highRes ? '1' : '0'],
    ['fields_disabled_mask', '0'], ['vbat_sag_compensation', '0'], ['dyn_idle_min_rpm', '0'],
  ];
  for (const [k, v] of Object.entries(s.overrides)) {
    const at = headers.findIndex((h) => h[0] === k);
    if (at >= 0) headers[at] = [k, v];
    else headers.push([k, v]);
  }

  const w = new BlackboxWriter({
    headers, motors: 4, rpm: s.erpm, gps: !!s.gps, baro: mark4, rssi: true, debug: false,
    dTerm: [s.pid.roll[2] > 0, s.pid.pitch[2] > 0, s.pid.yaw[2] > 0], vbatref, motorLow: low, intervalI: 32000 / pidLoopUs, intervalP: s.logDiv,
  });

  const pids = [s.pid.roll, s.pid.pitch, s.pid.yaw];
  const loops = [0, 1, 2].map((a) => new RateLoop(s.loopHz * (a === 2 ? 0.6 : 1), a === 2 ? 0.9 : s.zeta, s.delayMs, dt));
  const pilot = new Pilot(s.seed, s.sticks, s.seconds - 3, dt);
  // sensors/gyro.c: LPF2 працює на частоті гіроскопа (looptime, 8 кГц), решта — на частоті PID (4 кГц), а не на частоті запису
  const SUB = Math.max(2, Math.round(8000 / rate)), fdt = dt / SUB, pdt = fdt * 2;
  const rawPrev = [0, 0, 0];
  const noiseLpf = [0, 1, 2].map(() => [new Pt1(250, pdt), new Pt1(500, fdt)]);
  const dLpf = [0, 1, 2].map(() => [new Pt1(75, dt), new Pt1(150, dt)]);
  const wind = [0, 1, 2].map(() => new Pt1(3, dt));
  const res = s.resonance ? [0, 1, 2].map(() => new Resonator(s.resonance!.hz, 30, dt)) : null;
  const phase = [r.uniform(), r.uniform(), r.uniform(), r.uniform()].map((x) => x * 2 * Math.PI);
  const mixR = [-1, -1, 1, 1], mixP = [1, -1, 1, -1], mixY = [-1, 1, 1, -1];
  const iTerm = [0, 0, 0], prevGyro = [0, 0, 0], prevSp = [0, 0, 0];
  const angle = [0, 0, 0];
  let oscPhase = 0;
  let mah = (1 - s.startSoc) * craft.capacity;
  let volts = cellsV(s.startSoc);
  const amps = new Pt1(12, dt);
  let ampsNow = 0.4;
  let alt = 0;
  let gpsBack = 0;
  let lat = HOME[0]!, lon = HOME[1]!, gpsNext = 0.3, sats = s.gps?.sats ?? 0;
  const rows = Math.floor(s.seconds * rate);
  const t0 = 12_000_000;
  let motorPrev = [0, 0, 0, 0];
  let modes = 1;
  let phaseFs = 0;
  // RPM-фільтр: notch на кожен мотор і гармоніку, коефіцієнти за common/filter.c, вага згасає біля rpm_filter_min_hz
  const notch = [0, 1, 2].map(() => Array.from({ length: 12 }, () => [0, 0, 0, 0]));
  const notchCo = Array.from({ length: 12 }, () => [1, 0, 1, 0, 0, 0]);
  const motorBase = [0.012, -0.008, 0.006, -0.01];

  for (let n = 0; n < rows; n++) {
    const t = n * dt;
    const thr = throttleAt(t, s.seconds, craft.hover, s.throttle);
    const inFs = !!s.failsafe && t >= s.failsafe.at && t < s.failsafe.at + s.failsafe.seconds;
    const cmd = pilot.step(t);
    const sp = inFs ? [0, 0, 0] : [...cmd];
    const air = thr > 0.1;
    const desync = s.desync && t >= s.desync.at && t < s.desync.at + 0.35 ? s.desync.motor : -1;

    // Шум датчика до фільтрів
    const hz = motorPrev.map((m, k) => (k === desync ? 0.35 : 1) * motorHz(craft, m) * (1 + 0.004 * (k - 1.5)));
    for (let k = 0; k < 4; k++) phase[k] = phase[k]! + 2 * Math.PI * hz[k]! * dt;
    const motorSum = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const rel = (hz[k]! / craft.maxHz) ** 2;
      const harmonics = [1, 0.35, 0.5];
      for (let h = 1; h <= 3; h++) {
        const f = hz[k]! * h;
        if (f <= 0 || f > rate * 0.48) continue;
        const x = s.motorNoise * rel * harmonics[h - 1]! * Math.sin(phase[k]! * h + k);
        for (let a = 0; a < 3; a++) {
          const axis = (a === 2 ? 0.4 : 1) * (a === 0 ? mixR[k]! : a === 1 ? mixP[k]! : 1);
          motorSum[a] = motorSum[a]! + x * axis;
        }
      }
    }
    if (s.rpmFilter) for (let k = 0; k < 12; k++) {
      const f = Math.min(4000 * 0.48, Math.max(100, hz[k & 3]! * ((k >> 2) + 1)));
      const om = 2 * Math.PI * f * pdt, al = Math.sin(om) / 10, a0 = 1 + al;
      notchCo[k] = [1 / a0, (-2 * Math.cos(om)) / a0, 1 / a0, (-2 * Math.cos(om)) / a0, (1 - al) / a0, Math.min(1, Math.max(0, (f - 100) / 50))];
    }
    if (s.oscillation) oscPhase += 2 * Math.PI * s.oscillation.hz * dt;
    const gyro = [0, 0, 0], raw = [0, 0, 0], pT = [0, 0, 0], dT = [0, 0, 0], fT = [0, 0, 0], sum = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const kick = desync >= 0 ? (a === 0 ? mixR[desync]! : a === 1 ? mixP[desync]! : 0) * -40000 : 0;
      const body = loops[a]!.step(air ? sp[a]! : 0, kick) + (air ? wind[a]!.step(r.normal() * 60) : 0);
      const osc = s.oscillation && air ? s.oscillation.amp * Math.sin(oscPhase + a) * (a === 2 ? 0.2 : 1) : 0;
      const resonant = res && air ? res[a]!.step(r.normal()) * s.resonance!.amp * (0.4 + thr) * (a === 2 ? 0.3 : 1) : 0;
      const white = r.normal() * 1.6;
      raw[a] = body + osc + motorSum[a]! + resonant + white;
      for (let q = 1; q <= SUB; q++) {
        let x = noiseLpf[a]![1]!.step(rawPrev[a]! + ((raw[a]! - rawPrev[a]!) * q) / SUB);
        if (q % 2) continue;
        if (s.rpmFilter) for (let k = 0; k < 12; k++) {
          const c = notchCo[k]!, z = notch[a]![k]!;
          const y = c[0]! * x + c[1]! * z[0]! + c[2]! * z[1]! - c[3]! * z[2]! - c[4]! * z[3]!;
          z[1] = z[0]!; z[0] = x; z[3] = z[2]!; z[2] = y;
          x += (y - x) * c[5]!;
        }
        gyro[a] = noiseLpf[a]![0]!.step(x);
      }
      rawPrev[a] = raw[a]!;
      const err = sp[a]! - gyro[a]!;
      const [kp, ki, kd] = pids[a]!;
      if (air) iTerm[a] = Math.max(-300, Math.min(300, iTerm[a]! * (1 - 2 * dt) + ki * 0.244381 * err * dt * 0.25));
      pT[a] = kp * 0.032029 * err;
      dT[a] = dLpf[a]![1]!.step(dLpf[a]![0]!.step(-kd * 0.000529 * ((gyro[a]! - prevGyro[a]!) / dt)));
      fT[a] = 120 * 0.013754 * 0.00125 * ((sp[a]! - prevSp[a]!) / dt);
      prevGyro[a] = gyro[a]!;
      prevSp[a] = sp[a]!;
      sum[a] = Math.max(-500, Math.min(500, pT[a]! + iTerm[a]! + dT[a]! + fT[a]!));
      angle[a] = angle[a]! + body * dt;
      angle[a]! *= 1 - 0.8 * dt; // пілот поволі вирівнює борт
    }
    const motor = [0, 1, 2, 3].map((k) => {
      if (!air) return 0.055;
      const c = thr + motorBase[k]! + (s.imbalance?.motor === k ? s.imbalance.add : 0) + (k === desync ? 0.5 : 0) + (mixR[k]! * sum[0]! + mixP[k]! * sum[1]! + mixY[k]! * sum[2]!) / 1000;
      return Math.max(0.055, Math.min(1, c));
    });
    motorPrev = motor.map((m, k) => motorPrev[k]! + (m - motorPrev[k]!) * Math.min(1, dt / 0.025));

    // Живлення: E(SoC) − I·R
    ampsNow = amps.step(currentAt(craft, motorPrev.reduce((x, y) => x + y, 0) / 4));
    mah += (ampsNow * dt) / 3.6;
    volts = cellsV(1 - mah / craft.capacity) - ampsNow * R + r.normal() * 0.004 * craft.cells;
    if (air) alt += (thr - craft.hover) * 14 * dt;
    alt = Math.max(0, alt - alt * 0.12 * dt);

    const time = t0 + n * dtUs + (n % 7 === 3 ? 1 : 0);
    if (n === 0) w.slow(modes, 0, 0, 1, 1);
    if (inFs && phaseFs === 0) {
      phaseFs = 1;
      w.slow(modes, 0, 1, 0, 0);
    } else if (!inFs && phaseFs === 1) {
      phaseFs = 2;
      w.slow(modes, 0, 0, 1, 1);
    }
    const q = [angle[0]!, angle[1]!, angle[2]! * 0.2].map((x) => Math.sin((Math.max(-170, Math.min(170, x)) * Math.PI) / 360));
    const norm = Math.max(1, Math.hypot(q[0]!, q[1]!, q[2]!));
    const rcThr = Math.round(1000 + thr * 1000);
    w.main({
      time,
      p: pT.map(Math.round), i: iTerm.map(Math.round), d: dT.map(Math.round), f: fT.map(Math.round),
      rc: [...cmd.map((x) => Math.round((x / 670) * 500) * hi), rcThr * hi],
      setpoint: [...sp.map((x) => Math.round(x * hi)), Math.round(thr * 1000)],
      vbat: Math.round(volts * 100), amps: Math.round(ampsNow * 100), baro: Math.round(alt * 100 + r.normal() * 8),
      rssi: Math.round(1023 * (inFs ? 0.05 : 0.96 - (0.96 - s.rssiFloor) * Math.sin((Math.PI * t) / s.seconds) ** 4)),
      gyro: gyro.map((x) => Math.round(x * hi)), gyroRaw: raw.map((x) => Math.round(x * hi)),
      acc: [r.normal() * 40, r.normal() * 40, 2048 * (1 + (air ? thr - craft.hover : 0)) + r.normal() * 60].map(Math.round),
      quat: q.map((x) => Math.round((x / norm) * 32767)), debug: [],
      motor: motor.map((m) => Math.round(low + m * (high - low))),
      erpm: hz.map((f) => Math.round((f * 60 * (craft.poles / 2)) / 100)),
    });
    if (n === Math.round(rate * 0.5)) {
      w.event(0, t0);
      w.event(30, modes, 0);
    }
    if (s.gps && n === Math.round(rate * 0.2)) w.gpsHome(HOME[0]!, HOME[1]!, 1800);
    if (s.gps && t >= gpsNext) {
      gpsNext += 0.1;
      if (s.gps.dropAt !== null && t >= s.gps.dropAt) sats = 0;
      // Модуль гасне на піку струму, а після повернення живлення стартує «гарячим» за 3,5 с
      if (s.gps.dropAmps !== undefined) {
        if (ampsNow > s.gps.dropAmps) gpsBack = t + 3.5;
        sats = t < gpsBack ? 0 : s.gps.sats;
      }
      const speed = air ? 4 + 5 * Math.abs(Math.sin(t / 5)) : 0;
      if (sats > 0) {
        lat += Math.round(speed * 0.1 * 90 * Math.cos(t / 9));
        lon += Math.round(speed * 0.1 * 140 * Math.sin(t / 9));
      }
      const vis = sats > 0 ? sats + Math.round(Math.sin(t / 3)) : 0;
      w.gps(time + 40, vis, lat, lon, 1800 + Math.round(alt * 10), Math.round(speed * 100), 900, [Math.round(speed * 100 * Math.cos(t / 9)), Math.round(speed * 100 * Math.sin(t / 9)), 0]);
    }
    if (s.failsafe && n === Math.round((s.failsafe.at + s.failsafe.seconds * 0.5) * rate)) {
      modes |= 1 << 8;
      w.event(30, modes, modes & ~(1 << 8));
    }
  }
  if (!s.cut) {
    w.event(15, 4);
    w.end();
  }
  return { buffer: w.out.finish(), scenario: s, rows };
}
