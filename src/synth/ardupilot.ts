import { rng } from './bytes.ts';
import { DataFlashWriter } from './dataflashWriter.ts';
import { Biquad, CRAFTS, Pilot, Pt1, RateLoop, Resonator, currentAt, motorHz, restVoltage, throttleAt } from './physics.ts';
import type { SynthLog } from './betaflight.ts';

export interface ApScenario {
  seed: number;
  seconds: number;
  loopHz: number;
  zeta: number;
  delayMs: number;
  /** Рівень VIBE по осях, м/с². */
  vibe: [number, number, number];
  /** Спрацювань обмеження акселерометра за секунду польоту. */
  clipPerSecond: number;
  resonance: { hz: number; amp: number } | null;
  motorNoise: number;
  notch: boolean;
  batch: boolean;
  escTelemetry: boolean;
  /** Частка зміни магнітного поля від повного струму. */
  magInterference: number;
  gps: { sats: number; hdop: number; dropAt: number | null; jumpAt: number | null };
  ekfVariance: number;
  laneSwitchAt: number | null;
  startSoc: number;
  resistance?: number;
  imbalance: { motor: number; add: number } | null;
  /** Відмова мотора: крен розходиться з командою. */
  motorFailAt: number | null;
  errors: [number, number, number][];
  vccSag: number;
  cpuLoad: number;
  logDrops: number;
  brownout: boolean;
  rssiFloor: number;
  sticks: number;
  params: Record<string, number>;
  throttle: 'mixed' | 'hover';
}

export const AP_BASE: ApScenario = {
  seed: 1, seconds: 70, loopHz: 5, zeta: 0.75, delayMs: 14, vibe: [9, 8, 13], clipPerSecond: 0, resonance: null, motorNoise: 0.12,
  notch: true, batch: true, escTelemetry: true, magInterference: 0.06, gps: { sats: 17, hdop: 0.8, dropAt: null, jumpAt: null },
  ekfVariance: 0.12, laneSwitchAt: null, startSoc: 0.95, imbalance: null, motorFailAt: null, errors: [], vccSag: 0.04, cpuLoad: 32, logDrops: 0,
  brownout: false, rssiFloor: 0.8, sticks: 90, params: {}, throttle: 'mixed',
};

const PID_COLS = 'TimeUS,Tar,Act,Err,P,I,D,FF,DFF,Dmod,SRate,Flags';

export function makeArduPilot(partial: Partial<ApScenario> = {}): SynthLog<ApScenario> {
  const s: ApScenario = { ...AP_BASE, ...partial };
  const craft = CRAFTS.mark4;
  const R = s.resistance ?? craft.resistance;
  const w = new DataFlashWriter();
  const r = rng(s.seed);

  const defs: [string, string, string, string, string][] = [
    ['PARM', 'QNff', 'TimeUS,Name,Value,Default', 's---', 'F---'],
    ['MSG', 'QZ', 'TimeUS,Message', 's-', 'F-'],
    ['VER', 'QBHBBBBIZHBB', 'TimeUS,BT,BST,Maj,Min,Pat,FWT,GH,FWS,APJ,BU,FV', 's-----------', 'F-----------'],
    ['MODE', 'QMBB', 'TimeUS,Mode,ModeNum,Rsn', 's---', 'F---'],
    ['EV', 'QB', 'TimeUS,Id', 's-', 'F-'],
    ['ERR', 'QBB', 'TimeUS,Subsys,ECode', 's--', 'F--'],
    ['ARM', 'QBIBB', 'TimeUS,ArmState,ArmChecks,Forced,Method', 's----', 'F----'],
    ['ATT', 'QffffffB', 'TimeUS,DesRoll,Roll,DesPitch,Pitch,DesYaw,Yaw,AEKF', 'sddddhh-', 'F000000-'],
    ['RATE', 'Qfffffffffffff', 'TimeUS,RDes,R,ROut,PDes,P,POut,YDes,Y,YOut,ADes,A,AOut,AOutSlew', 'skk-kk-kk-oo--', 'F?????????BB--'],
    ['PIDR', 'QffffffffffB', PID_COLS, 's-----------', 'F-----------'],
    ['PIDP', 'QffffffffffB', PID_COLS, 's-----------', 'F-----------'],
    ['IMU', 'QBffffffIIfBBHH', 'TimeUS,I,GyrX,GyrY,GyrZ,AccX,AccY,AccZ,EG,EA,T,GH,AH,GHz,AHz', 's#EEEooo--O--zz', 'F-000000-----00'],
    ['VIBE', 'QBfffI', 'TimeUS,IMU,VibeX,VibeY,VibeZ,Clip', 's#ooo-', 'F-000-'],
    ['ISBH', 'QHBBHHQf', 'TimeUS,N,type,instance,mul,smp_cnt,SampleUS,smp_rate', 's-----sz', 'F-----F-'],
    ['ISBD', 'QHHaaa', 'TimeUS,N,seqno,x,y,z', 's--ooo', 'F--???'],
    ['BAT', 'QBfffffcfBBB', 'TimeUS,Inst,Volt,VoltR,Curr,CurrTot,EnrgTot,Temp,Res,RemPct,H,SH', 's#vvAaXOw%-%', 'F-000C0?0000'],
    ['GPS', 'QBBIHBcLLeffffB', 'TimeUS,I,Status,GMS,GWk,NSats,HDop,Lat,Lng,Alt,Spd,GCrs,VZ,Yaw,U', 's#-s-S-DUmnhnh-', 'F--C-0BGGB000--'],
    ['XKF1', 'QBccCfffffffccce', 'TimeUS,C,Roll,Pitch,Yaw,VN,VE,VD,dPD,PN,PE,PD,GX,GY,GZ,OH', 's#ddhnnnnmmmkkkm', 'F-BBB0000000BBBB'],
    ['XKF3', 'QBcccccchhhccff', 'TimeUS,C,IVN,IVE,IVD,IPN,IPE,IPD,IMX,IMY,IMZ,IYAW,IVT,RErr,ErSc', 's#nnnmmmGGGd?--', 'F-BBBBBBCCCBB00'],
    ['XKF4', 'QBcccccfffHBIHb', 'TimeUS,C,SV,SP,SH,SM,SVT,errRP,OFN,OFE,FS,TS,SS,GPS,PI', 's#------mm-----', 'F-------??-----'],
    ['MAG', 'QBhhhhhhhhhBI', 'TimeUS,I,MagX,MagY,MagZ,OfsX,OfsY,OfsZ,MOX,MOY,MOZ,Health,S', 's#GGGGGGGGG-s', 'F-CCCCCCCCC-F'],
    ['RCOU', 'QHHHHHHHHHHHHHH', `TimeUS,${Array.from({ length: 14 }, (_, i) => `C${i + 1}`).join(',')}`, 'sYYYYYYYYYYYYYY', 'F--------------'],
    ['CTUN', 'Qffffffefffhh', 'TimeUS,ThI,ABst,ThO,ThH,DAlt,Alt,BAlt,DSAlt,SAlt,TAlt,DCRt,CRt', 's----mmmmmmnn', 'F----00B000BB'],
    ['ESC', 'QBffffcfcf', 'TimeUS,Instance,RPM,RawRPM,Volt,Curr,Temp,CTot,MotTemp,Err', 's#qqvAOaO%', 'F-00--BCB-'],
    ['POWR', 'QffHHB', 'TimeUS,Vcc,VServo,Flags,AccFlags,Safety', 'svv---', 'F00---'],
    ['PM', 'QHHHIIHHIIIIIIQ', 'TimeUS,LR,NLon,NL,MaxT,Mem,Load,ErrL,InE,ErC,SPIC,I2CC,I2CI,Ex,R', 'sz---b%------ss', 'F----0A------FF'],
    ['RSSI', 'Qff', 'TimeUS,RXRSSI,RXLQ', 's-%', 'F--'],
    ['DSF', 'QIHIIII', 'TimeUS,Dp,Blk,Bytes,FMn,FMx,FAv', 's--b---', 'F--0---'],
  ];
  for (const [n, f, c, u, m] of defs) w.define(n, f, c, u, m);

  const t0 = 30_000_000;
  const us = (t: number): number => t0 + Math.round(t * 1e6);
  const base: Record<string, [number, number]> = {
    SYSID_THISMAV: [1, 1], FRAME_CLASS: [1, 0], FRAME_TYPE: [1, 1], LOG_BITMASK: [180223, 176126], LOG_DISARMED: [0, 0],
    INS_GYRO_FILTER: [40, 20], INS_ACCEL_FILTER: [10, 20], INS_HNTCH_ENABLE: [s.notch ? 1 : 0, 0], INS_HNTCH_MODE: [s.notch ? 3 : 1, 1],
    INS_HNTCH_FREQ: [80, 80], INS_HNTCH_BW: [40, 40], INS_HNTCH_ATT: [40, 40], INS_HNTCH_REF: [s.notch ? 1 : 0, 0], INS_HNTCH_HMNCS: [3, 3], INS_HNTCH_OPTS: [2, 0],
    INS_LOG_BAT_MASK: [s.batch ? 1 : 0, 0], INS_LOG_BAT_OPT: [4, 0], INS_LOG_BAT_CNT: [1024, 1024],
    ATC_RAT_RLL_P: [0.12, 0.135], ATC_RAT_RLL_I: [0.12, 0.135], ATC_RAT_RLL_D: [0.004, 0.0036], ATC_RAT_RLL_FLTT: [20, 20], ATC_RAT_RLL_FLTD: [20, 20],
    ATC_RAT_PIT_P: [0.13, 0.135], ATC_RAT_PIT_I: [0.13, 0.135], ATC_RAT_PIT_D: [0.0045, 0.0036], ATC_ANG_RLL_P: [4.5, 4.5], ATC_ANG_PIT_P: [4.5, 4.5],
    MOT_SPIN_ARM: [0.1, 0.1], MOT_SPIN_MIN: [0.15, 0.15], MOT_SPIN_MAX: [0.95, 0.95], MOT_THST_EXPO: [0.7, 0.65], MOT_THST_HOVER: [craft.hover, 0.35],
    MOT_BAT_VOLT_MAX: [25.2, 0], MOT_BAT_VOLT_MIN: [18, 0], MOT_PWM_TYPE: [6, 0],
    BATT_MONITOR: [4, 0], BATT_CAPACITY: [craft.capacity, 3300], BATT_LOW_VOLT: [19.2, 10.5], BATT_CRT_VOLT: [18, 0], BATT_FS_LOW_ACT: [2, 0], BATT_FS_CRT_ACT: [1, 0],
    FS_EKF_THRESH: [0.8, 0.8], FS_EKF_ACTION: [1, 1], FS_THR_ENABLE: [1, 1], FS_VIBE_ENABLE: [1, 1], COMPASS_USE: [1, 1],
    SCHED_LOOP_RATE: [400, 400], EK3_ENABLE: [1, 1], RTL_ALT: [2500, 1500], GPS1_TYPE: [2, 1], SERVO_BLH_POLES: [14, 14],
  };
  w.write('VER', us(-4), 3, 1013, 4, 6, 3, 255, 0, 'ArduCopter V4.6.3 (synthetic)', 1032, 0, 0);
  w.write('MSG', us(-4), 'ArduCopter V4.6.3 (synthetic)');
  w.write('MSG', us(-4), 'SpeedyBeeF405v4 0BADC0DE 0BADC0DE 0BADC0DE');
  w.write('MSG', us(-4), 'Frame: QUAD/X');
  for (const [k, [v, d]] of Object.entries(base)) w.write('PARM', us(-3.9), k, s.params[k] ?? v, d);
  for (const [k, v] of Object.entries(s.params)) if (!(k in base)) w.write('PARM', us(-3.9), k, v, NaN);
  w.write('MODE', us(-1), 5, 5, 1);
  w.write('ARM', us(0), 1, 0, 0, 1);
  w.write('EV', us(0), 10);

  // Повна фізика крокує на 400 Гц, датчик для пакетів — на 2 кГц.
  const sensorHz = 2000;
  const div = 5;
  const dt = 1 / sensorHz;
  const loopDt = dt * div;
  const pilot = new Pilot(s.seed, s.sticks, s.seconds - 4, loopDt, 6);
  const loops = [0, 1, 2].map((a) => new RateLoop(s.loopHz * (a === 2 ? 0.5 : 1), s.zeta, s.delayMs, loopDt));
  const res = s.resonance ? [0, 1, 2].map(() => new Resonator(s.resonance!.hz, 30, dt)) : null;
  // Ті самі фільтри, що названо в параметрах: INS_GYRO_FILTER = 40 Гц і гармонічний notch 80/40 Гц, 40 дБ на кожен мотор
  const post = [0, 1, 2].map(() => new Biquad().lowpass(40, dt));
  const notches = [0, 1, 2].map(() => Array.from({ length: 8 }, () => new Biquad()));
  const octaves = 2 * Math.log2(80 / 60), notchQ = Math.sqrt(2 ** octaves) / (2 ** octaves - 1);
  const phase = [0.3, 1.7, 2.9, 4.4];
  const mixR = [-1, 1, 1, -1], mixP = [1, -1, 1, -1];
  const des = [0, 0], att = [0, 0];
  const rate = [0, 0, 0], rdes = [0, 0, 0];
  const iT = [0, 0];
  let mah = (1 - s.startSoc) * craft.capacity;
  let wh = 0;
  let volts = craft.cells * restVoltage(craft.chemistry, s.startSoc);
  const ampF = new Pt1(8, loopDt);
  let amps = 0.4, clip = 0, alt = 0, px = 0, py = 0, seq = 0, motor = [0, 0, 0, 0];
  let primary = 0, landed = false, mode = 5;
  const batch = { active: false, n: 0, kind: 1, inst: 0, start: 0, x: new Float64Array(1024), y: new Float64Array(1024), z: new Float64Array(1024), next: 0.5 };
  const steps = Math.floor(s.seconds * sensorHz);
  const endAt = s.brownout ? s.seconds * 0.72 : s.seconds;
  const every = (n: number, hz: number): boolean => n % Math.round(sensorHz / hz) === 0;

  for (let n = 0; n < steps; n++) {
    const t = n * dt;
    if (t > endAt) break;
    const thr = throttleAt(t, s.seconds, craft.hover, s.throttle);
    const air = thr > 0.1;
    const failed = s.motorFailAt !== null && t > s.motorFailAt;
    if (n % div === 0) {
      const cmd = pilot.step(t);
      for (let a = 0; a < 2; a++) {
        des[a] = air ? cmd[a]! * 0.28 : 0;
        rdes[a] = Math.max(-220, Math.min(220, (des[a]! - att[a]!) * 4.5));
        if (failed && a === 0) rate[a] = rate[a]! + (180 - rate[a]!) * loopDt * 4;
        else rate[a] = loops[a]!.step(air ? rdes[a]! : 0) + r.normal() * 0.25;
        att[a] = Math.max(-170, Math.min(170, att[a]! + rate[a]! * loopDt));
        iT[a] = Math.max(-0.2, Math.min(0.2, iT[a]! + (rdes[a]! - rate[a]!) * 0.002 * loopDt));
      }
      rdes[2] = air ? cmd[2]! * 0.4 : 0;
      rate[2] = loops[2]!.step(rdes[2]!) + r.normal() * 0.2;
      const out = [0, 1].map((a) => ((rdes[a]! - rate[a]!) * Math.PI) / 180 * 0.12 + iT[a]!);
      motor = [0, 1, 2, 3].map((k) => {
        if (!air) return 0.02;
        const x = thr + (s.imbalance?.motor === k ? s.imbalance.add : 0) + (failed && k === 1 ? 0.6 : 0) + mixR[k]! * out[0]! * 0.5 + mixP[k]! * out[1]! * 0.5;
        return Math.max(0, Math.min(1, x));
      });
      amps = ampF.step(currentAt(craft, motor.reduce((a, b) => a + b, 0) / 4));
      mah += (amps * loopDt) / 3.6;
      volts = craft.cells * restVoltage(craft.chemistry, 1 - mah / craft.capacity) - amps * R + r.normal() * 0.01;
      wh += (volts * amps * loopDt) / 3600;
      if (air) {
        // LAND: рівне зниження до землі за секунду до роззброєння
        if (!s.brownout && t > s.seconds - 9) alt = Math.max(0, alt - alt * (loopDt / Math.max(loopDt, s.seconds - 1 - t)));
        else alt = Math.max(0, alt + (thr - craft.hover + 0.03) * 4 * loopDt - alt * 0.05 * loopDt);
        px += Math.sin(t / 8) * 3 * loopDt;
        py += Math.cos(t / 11) * 3 * loopDt;
        if (s.clipPerSecond > 0 && r.uniform() < s.clipPerSecond * loopDt * (thr / craft.hover)) clip++;
      }
    }

    if (s.batch) {
      const hz = motor.map((m, k) => (failed && k === 1 ? 0.2 : 1) * motorHz(craft, m) * (1 + 0.004 * (k - 1.5)));
      const v = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        phase[k] = phase[k]! + 2 * Math.PI * hz[k]! * dt;
        const rel = (hz[k]! / craft.maxHz) ** 2;
        for (let h = 1; h <= 3; h++) {
          const x = s.motorNoise * rel * [1, 0.35, 0.5][h - 1]! * Math.sin(phase[k]! * h + k);
          v[0] = v[0]! + x * mixR[k]!;
          v[1] = v[1]! + x * mixP[k]!;
          v[2] = v[2]! + x * 0.4;
        }
      }
      const raw = [0, 1, 2].map((a) => (rate[a]! * Math.PI) / 180 + v[a]! + (res && air ? res[a]!.step(r.normal()) * s.resonance!.amp * (0.4 + thr) * (a === 2 ? 0.3 : 1) : 0) + r.normal() * 0.012);
      const filt = raw.map((x, a) => {
        let y = x;
        if (s.notch) notches[a]!.forEach((f, k) => {
          if (n % 10 === 0) f.notch(Math.max(80, hz[k & 3]! * (k < 4 ? 1 : 2)), notchQ, 40, dt);
          y = f.step(y);
        });
        return post[a]!.step(y);
      });
      if (!batch.active && t >= batch.next && air) {
        batch.active = true;
        batch.n = 0;
        batch.start = us(t);
      }
      if (batch.active) {
        const x = batch.inst === 0 ? raw : filt;
        batch.x[batch.n] = x[0]!;
        batch.y[batch.n] = x[1]!;
        batch.z[batch.n] = x[2]!;
        if (++batch.n === 1024) {
          const mul = 938; // INT16_MAX / radians(2000)
          w.write('ISBH', us(t), seq, 1, batch.inst, mul, 1024, batch.start, sensorHz);
          for (let q = 0; q < 32; q++) {
            const part = [batch.x, batch.y, batch.z].map((c) => Array.from(c.subarray(q * 32, q * 32 + 32), (y) => y * mul));
            w.write('ISBD', us(t) + q, seq, q, part[0]!, part[1]!, part[2]!);
          }
          seq = (seq + 1) & 0xffff;
          batch.active = false;
          batch.inst ^= 1;
          batch.next = t + 0.12;
        }
      }
    }

    const now = us(t);
    if (every(n, 100)) {
      w.write('RATE', now, rdes[0]!, rate[0]!, iT[0]!, rdes[1]!, rate[1]!, iT[1]!, rdes[2]!, rate[2]!, 0, 0, 0, thr, 0);
      const rad = Math.PI / 180;
      for (const [name, a] of [['PIDR', 0], ['PIDP', 1]] as const) {
        const e = (rdes[a]! - rate[a]!) * rad;
        w.write(name, now + 1, rdes[a]! * rad, rate[a]! * rad, e, e * 0.12, iT[a]!, -rate[a]! * rad * 0.01, 0, 0, 1, 0, 0);
      }
    }
    if (every(n, 25)) {
      w.write('ATT', now + 2, des[0]!, att[0]!, des[1]!, att[1]!, 90, 90 + rate[2]! * 0.05, 3);
      w.write('RCOU', now + 3, ...motor.map((m) => 1000 + m * 1000), ...new Array<number>(10).fill(0));
      w.write('IMU', now + 4, 0, (rate[0]! * Math.PI) / 180, (rate[1]! * Math.PI) / 180, (rate[2]! * Math.PI) / 180, r.normal() * s.vibe[0] * 0.3, r.normal() * s.vibe[1] * 0.3, -9.8 + r.normal() * s.vibe[2] * 0.3, 0, 0, 38, 1, 1, 1000, 1000);
    }
    if (every(n, 10)) {
      const load = 0.6 + 0.4 * (thr / craft.hover);
      const vib = (k: number): number => (air ? s.vibe[k]! * load * (1 + r.normal() * 0.08) : 0.2);
      w.write('VIBE', now + 5, 0, vib(0), vib(1), vib(2), clip);
      w.write('BAT', now + 6, 0, volts, volts + amps * R, amps, mah - (1 - s.startSoc) * craft.capacity, wh, 25, R, Math.round((1 - mah / craft.capacity) * 100), 1, 100);
      w.write('CTUN', now + 7, thr, 0, thr, craft.hover, alt, alt + r.normal() * 0.05, alt + r.normal() * 0.15, 0, 0, 0, 0, 0);
      const f = 1 + (s.magInterference * amps) / craft.maxCurrent;
      w.write('MAG', now + 8, 0, 220 * f + r.normal() * 2, 40 * f + r.normal() * 2, 410 * f + r.normal() * 2, 0, 0, 0, 0, 0, 0, 1, now);
      w.write('POWR', now + 9, 5.05 - s.vccSag * Math.min(1, amps / craft.maxCurrent * 1.4) + r.normal() * 0.004, 5, 3, 3, 1);
      w.write('RSSI', now + 10, 0.95 - (0.95 - s.rssiFloor) * Math.sin((Math.PI * t) / s.seconds) ** 4, 100 * Math.max(0, 0.99 - (0.97 - s.rssiFloor) * Math.sin((Math.PI * t) / s.seconds) ** 8 - 0.02 * r.uniform()));
      const bad = s.gps.jumpAt !== null && t > s.gps.jumpAt && t < s.gps.jumpAt + 4;
      if (s.laneSwitchAt !== null && t > s.laneSwitchAt) primary = 1;
      for (let c = 0; c < 2; c++) {
        const peak = c === 0 ? s.ekfVariance * (0.6 + 0.4 * Math.abs(Math.sin(t / 7))) + (bad ? 0.9 : 0) : 0.1;
        w.write('XKF1', now + 11 + c, c, att[0]!, att[1]!, 90, 0, 0, 0, 0, px, py, -alt, 0, 0, 0, 0);
        w.write('XKF3', now + 13 + c, c, peak * 0.3, peak * 0.2, peak * 0.4, peak, peak * 0.8, peak * 0.5, 5, 5, 5, 1, 0, 0, 0);
        w.write('XKF4', now + 15 + c, c, peak, peak * 0.9, 0.05, s.magInterference * 1.2, 0, 0.002, 0, 0, 0, 0, 831, 0, primary);
      }
      if (s.escTelemetry) {
        for (let k = 0; k < 4; k++) {
          const rpm = (failed && k === 1 ? 0.2 : 1) * motorHz(craft, motor[k]!) * 60 * (1 + 0.004 * (k - 1.5));
          w.write('ESC', now + 20 + k, k, rpm, rpm, volts, amps / 4, 42, mah / 4, 0, 0);
        }
      }
    }
    if (every(n, 5)) {
      const lost = s.gps.dropAt !== null && t > s.gps.dropAt;
      const jump = s.gps.jumpAt !== null && t > s.gps.jumpAt && t < s.gps.jumpAt + 4 ? 28 : 0;
      const sats = lost ? 0 : s.gps.sats + Math.round(Math.sin(t / 5)) - (jump ? 6 : 0);
      w.write('GPS', now + 30, 0, lost ? 1 : 3, (t * 1000) | 0, 2400, sats, lost ? 99.99 : s.gps.hdop + (jump ? 1.6 : 0) + 0.05 * r.uniform(),
        50 + (px + jump) / 111320, 30 + py / 71500, 180 + alt, air ? 3 : 0, 90, 0, 0, 1);
    }
    if (n % sensorHz === 0) {
      w.write('PM', now + 40, 400, s.cpuLoad > 80 ? 60 : 0, 400, s.cpuLoad > 80 ? 9000 : 2700, 60000, s.cpuLoad * 10, 0, 0, 0, 0, 0, 0, 0, 0);
      w.write('DSF', now + 41, Math.round((s.logDrops * t) / s.seconds), 1, 1e6, 30000, 60000, 50000);
    }
    if (s.throttle === 'mixed' && mode === 5 && n === 4 * sensorHz) {
      mode = 2;
      w.write('MODE', now + 50, 2, 2, 1);
    }
    if (mode === 2 && n === Math.floor((s.seconds - 9) * sensorHz)) {
      mode = 9;
      w.write('MODE', now + 50, 9, 9, 1);
    }
    for (const [at, sub, code] of s.errors) if (n === Math.round(at * sensorHz)) w.write('ERR', now + 60, sub, code);
    if (s.laneSwitchAt !== null && n === Math.round(s.laneSwitchAt * sensorHz)) w.write('ERR', now + 61, 24, 1);
    if (!landed && t > s.seconds - 0.8) {
      landed = true;
      w.write('EV', now + 62, 18);
    }
  }
  if (!s.brownout) {
    w.write('ARM', us(s.seconds), 0, 0, 0, 1);
    w.write('EV', us(s.seconds), 11);
  }
  return { buffer: w.out.finish(), scenario: s, rows: steps };
}
