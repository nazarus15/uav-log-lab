/**
 * Запис справжнього .bbl. Кодування перенесено з blackbox_encoding.c, порядок полів —
 * з blackboxMainFields[] і writeIntraframe()/writeInterframe() Betaflight 2025.12.5 (GPL-3.0).
 */
import { ByteWriter } from './bytes.ts';

export interface BbWriterConfig {
  headers: [string, string][];
  motors: number;
  rpm: boolean;
  gps: boolean;
  baro: boolean;
  rssi: boolean;
  debug: boolean;
  /** Чи ненульовий D для кожної осі: прошивка не пише нульовий D. */
  dTerm: [boolean, boolean, boolean];
  vbatref: number;
  motorLow: number;
  intervalI: number;
  intervalP: number;
}

export interface MainRow {
  time: number;
  p: number[]; i: number[]; d: number[]; f: number[];
  rc: number[]; setpoint: number[];
  vbat: number; amps: number; baro: number; rssi: number;
  gyro: number[]; gyroRaw: number[]; acc: number[]; quat: number[]; debug: number[];
  motor: number[]; erpm: number[];
}

const zig = (v: number): number => ((v << 1) ^ (v >> 31)) >>> 0;

export class BlackboxWriter {
  readonly out = new ByteWriter();
  private hist: MainRow[] = [];
  private iteration = 0;
  private home = [0, 0];
  private readonly cfg: BbWriterConfig;

  constructor(cfg: BbWriterConfig) {
    this.cfg = cfg;
    this.header();
  }

  private vb(value: number): void {
    let v = value >>> 0;
    while (v > 127) {
      this.out.u8(v | 0x80);
      v >>>= 7;
    }
    this.out.u8(v);
  }
  private sv(value: number): void {
    this.vb(zig(value | 0));
  }

  private tag2_3s32(v: number[]): void {
    const fits = (lim: number): boolean => v.every((x) => x >= -lim && x < lim);
    if (fits(2)) this.out.u8(((v[0]! & 3) << 4) | ((v[1]! & 3) << 2) | (v[2]! & 3));
    else if (fits(8)) {
      this.out.u8((1 << 6) | (v[0]! & 15));
      this.out.u8((v[1]! << 4) | (v[2]! & 15));
    } else if (fits(32)) {
      this.out.u8((2 << 6) | (v[0]! & 63));
      this.out.u8(v[1]!);
      this.out.u8(v[2]!);
    } else {
      const width = v.map((x) => (x >= -128 && x < 128 ? 0 : x >= -32768 && x < 32768 ? 1 : x >= -8388608 && x < 8388608 ? 2 : 3));
      this.out.u8((3 << 6) | (width[2]! << 4) | (width[1]! << 2) | width[0]!);
      v.forEach((x, k) => {
        for (let b = 0; b <= width[k]!; b++) this.out.u8(x >> (8 * b));
      });
    }
  }

  private tag8_4s16(v: number[]): void {
    const kind = v.map((x) => (x === 0 ? 0 : x >= -8 && x < 8 ? 1 : x >= -128 && x < 128 ? 2 : 3));
    this.out.u8((kind[3]! << 6) | (kind[2]! << 4) | (kind[1]! << 2) | kind[0]!);
    // Потік напівбайтів, старші першими — те саме, що робить прошивка зі змінною nibbleIndex.
    const nib: number[] = [];
    v.forEach((x, k) => {
      for (let q = [0, 1, 2, 4][kind[k]!]! - 1; q >= 0; q--) nib.push((x >> (4 * q)) & 15);
    });
    if (nib.length & 1) nib.push(0);
    for (let q = 0; q < nib.length; q += 2) this.out.u8((nib[q]! << 4) | nib[q + 1]!);
  }

  private tag8_8svb(v: number[]): void {
    if (v.length === 0) return;
    if (v.length === 1) return this.sv(v[0]!);
    this.out.u8(v.reduce((m, x, k) => m | (x !== 0 ? 1 << k : 0), 0));
    for (const x of v) if (x !== 0) this.sv(x);
  }

  private header(): void {
    const c = this.cfg;
    const line = (s: string): void => this.out.text(`H ${s}\n`);
    line('Product:Blackbox flight data recorder by Nicholas Sherlock');
    line('Data version:2');
    // [назва, signed, предиктор I, кодування I, предиктор P, кодування P]
    const f: [string, number, number, number, number, number][] = [
      ['loopIteration', 0, 0, 1, 6, 9],
      ['time', 0, 0, 1, 2, 0],
    ];
    const xyz = (name: string, pp: number, pe: number, n = 3): void => {
      for (let k = 0; k < n; k++) f.push([`${name}[${k}]`, 1, 0, 0, pp, pe]);
    };
    xyz('axisP', 1, 0);
    xyz('axisI', 1, 7);
    for (let k = 0; k < 3; k++) if (c.dTerm[k]) f.push([`axisD[${k}]`, 1, 0, 0, 1, 0]);
    xyz('axisF', 1, 0);
    xyz('rcCommand', 1, 8);
    f.push(['rcCommand[3]', 0, 0, 1, 1, 8]);
    xyz('setpoint', 1, 8, 4);
    f.push(['vbatLatest', 0, 9, 3, 1, 6], ['amperageLatest', 1, 0, 0, 1, 6]);
    if (c.baro) f.push(['baroAlt', 1, 0, 0, 1, 6]);
    if (c.rssi) f.push(['rssi', 0, 0, 1, 1, 6]);
    xyz('gyroADC', 3, 0);
    xyz('gyroUnfilt', 3, 0);
    xyz('accSmooth', 3, 0);
    xyz('imuQuaternion', 3, 0);
    if (c.debug) xyz('debug', 3, 0, 8);
    f.push(['motor[0]', 0, 11, 1, 3, 0]);
    for (let k = 1; k < c.motors; k++) f.push([`motor[${k}]`, 0, 5, 0, 3, 0]);
    if (c.rpm) for (let k = 0; k < c.motors; k++) f.push([`eRPM[${k}]`, 0, 0, 1, 1, 0]);
    const col = (k: number): string => f.map((x) => x[k]).join(',');
    line(`Field I name:${col(0)}`);
    line(`Field I signed:${col(1)}`);
    line(`Field I predictor:${col(2)}`);
    line(`Field I encoding:${col(3)}`);
    line(`Field P predictor:${col(4)}`);
    line(`Field P encoding:${col(5)}`);
    if (c.gps) {
      line('Field H name:GPS_home[0],GPS_home[1],GPS_home[2]');
      line('Field H signed:1,1,1');
      line('Field H predictor:0,0,0');
      line('Field H encoding:0,0,0');
      line('Field G name:time,GPS_numSat,GPS_coord[0],GPS_coord[1],GPS_altitude,GPS_speed,GPS_ground_course,GPS_velned[0],GPS_velned[1],GPS_velned[2]');
      line('Field G signed:0,0,1,1,1,0,0,1,1,1');
      line('Field G predictor:10,0,7,7,0,0,0,0,0,0');
      line('Field G encoding:1,1,0,0,0,1,1,0,0,0');
    }
    line('Field S name:flightModeFlags,stateFlags,failsafePhase,rxSignalReceived,rxFlightChannelsValid');
    line('Field S signed:0,0,0,0,0');
    line('Field S predictor:0,0,0,0,0');
    line('Field S encoding:1,1,7,7,7');
    for (const [k, v] of c.headers) line(`${k}:${v}`);
  }

  /** Записати основний кадр; тип (I чи P) визначає номер ітерації, як у прошивці. */
  main(row: MainRow): void {
    const c = this.cfg;
    const intra = this.iteration % c.intervalI === 0;
    const a = this.hist[0];
    const b = this.hist[1];
    if (intra || !a || !b) {
      this.out.u8(0x49);
      this.vb(this.iteration);
      this.vb(row.time);
      row.p.forEach((x) => this.sv(x));
      row.i.forEach((x) => this.sv(x));
      row.d.forEach((x, k) => c.dTerm[k] && this.sv(x));
      row.f.forEach((x) => this.sv(x));
      row.rc.slice(0, 3).forEach((x) => this.sv(x));
      this.vb(row.rc[3]!);
      row.setpoint.forEach((x) => this.sv(x));
      this.vb((c.vbatref - row.vbat) & 0x3fff);
      this.sv(row.amps);
      if (c.baro) this.sv(row.baro);
      if (c.rssi) this.vb(row.rssi);
      [row.gyro, row.gyroRaw, row.acc, row.quat].forEach((v) => v.forEach((x) => this.sv(x)));
      if (c.debug) row.debug.forEach((x) => this.sv(x));
      this.vb(row.motor[0]! - c.motorLow);
      for (let k = 1; k < c.motors; k++) this.sv(row.motor[k]! - row.motor[0]!);
      if (c.rpm) row.erpm.forEach((x) => this.vb(x));
      this.hist = [row, row];
    } else {
      const d = (x: number[], y: number[]): number[] => x.map((q, k) => q - y[k]!);
      const avg = (get: (r: MainRow) => number[]): void =>
        get(row).forEach((q, k) => this.sv(q - Math.trunc((get(a)[k]! + get(b)[k]!) / 2)));
      this.out.u8(0x50);
      this.sv(row.time - 2 * a.time + b.time);
      d(row.p, a.p).forEach((x) => this.sv(x));
      this.tag2_3s32(d(row.i, a.i));
      d(row.d, a.d).forEach((x, k) => c.dTerm[k] && this.sv(x));
      d(row.f, a.f).forEach((x) => this.sv(x));
      this.tag8_4s16(d(row.rc, a.rc));
      this.tag8_4s16(d(row.setpoint, a.setpoint));
      const slow = [row.vbat - a.vbat, row.amps - a.amps];
      if (c.baro) slow.push(row.baro - a.baro);
      if (c.rssi) slow.push(row.rssi - a.rssi);
      this.tag8_8svb(slow);
      avg((r) => r.gyro);
      avg((r) => r.gyroRaw);
      avg((r) => r.acc);
      avg((r) => r.quat);
      if (c.debug) avg((r) => r.debug);
      avg((r) => r.motor);
      if (c.rpm) d(row.erpm, a.erpm).forEach((x) => this.sv(x));
      this.hist = [row, a];
    }
    this.iteration += c.intervalP;
  }

  slow(modeFlags: number, stateFlags: number, failsafePhase: number, rxSignal: number, rxValid: number): void {
    this.out.u8(0x53);
    this.vb(modeFlags);
    this.vb(stateFlags);
    this.tag2_3s32([failsafePhase, rxSignal, rxValid]);
  }

  gpsHome(lat: number, lon: number, alt: number): void {
    this.home = [lat, lon];
    this.out.u8(0x48);
    [lat, lon, alt].forEach((x) => this.sv(x));
  }

  gps(time: number, sats: number, lat: number, lon: number, alt: number, speed: number, course: number, vel: number[]): void {
    this.out.u8(0x47);
    this.vb(time - (this.hist[0]?.time ?? 0));
    this.vb(sats);
    this.sv(lat - this.home[0]!);
    this.sv(lon - this.home[1]!);
    this.sv(alt);
    this.vb(speed);
    this.vb(course);
    vel.forEach((x) => this.sv(x));
  }

  event(type: 0 | 14 | 15 | 30, ...values: number[]): void {
    this.out.u8(0x45);
    this.out.u8(type);
    values.forEach((v) => this.vb(v));
  }

  end(): void {
    this.out.u8(0x45);
    this.out.u8(255);
    this.out.text('End of log\0');
  }
}
