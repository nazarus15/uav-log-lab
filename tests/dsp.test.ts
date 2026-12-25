import { describe, expect, it } from 'vitest';
import { estimateResistance } from '../src/dsp/analyze.ts';
import { fft } from '../src/dsp/fft.ts';
import { delayMs, respond, transfer } from '../src/dsp/filters.ts';
import { bandRms, findPeaks, toneAmplitude, welch } from '../src/dsp/spectrum.ts';
import { phaseDelay, stepResponse } from '../src/dsp/step.ts';

const sine = (n: number, rate: number, hz: number, amp: number, phase = 0): Float32Array => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate + phase));
const noise = (n: number, sd: number, seed = 1): Float32Array => {
  let s = seed;
  const u = (): number => ((s = (s * 1103515245 + 12345) % 2147483648) + 0.5) / 2147483648;
  return Float32Array.from({ length: n }, () => sd * Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()));
};

describe('спектр', () => {
  it('ШПФ збігається з прямим обчисленням ДПФ', () => {
    const n = 64, x = noise(n, 1), re = Float64Array.from(x), im = new Float64Array(n);
    fft(re, im);
    for (let k = 0; k < n; k++) {
      let a = 0, b = 0;
      for (let i = 0; i < n; i++) {
        a += x[i]! * Math.cos((2 * Math.PI * k * i) / n);
        b -= x[i]! * Math.sin((2 * Math.PI * k * i) / n);
      }
      expect(re[k]!).toBeCloseTo(a, 6);
      expect(im[k]!).toBeCloseTo(b, 6);
    }
  });
  it.each([[37.3, 4], [148.6, 2.5], [451.2, 0.8]])('синусоїда %f Гц: частота до 0,5 Гц, амплітуда до 3 %%', (hz, amp) => {
    const s = welch(sine(16000, 2000, hz, amp), 2000, 2048);
    const top = findPeaks(s.p, s.df, 10, 990, 10)[0]!;
    expect(Math.abs(top.hz - hz)).toBeLessThan(0.5);
    expect(Math.abs(toneAmplitude(s, hz) / amp - 1)).toBeLessThan(0.03);
  });
  it('СКЗ білого шуму зберігається (Парсеваль)', () => {
    const x = noise(64000, 3), rms = Math.sqrt(x.reduce((q, v) => q + v * v, 0) / x.length);
    expect(Math.abs(bandRms(welch(x, 2000, 1024), 0, 1000) / rms - 1)).toBeLessThan(0.02);
  });
  it('смуга не бачить тон поза нею', () => {
    const s = welch(sine(16000, 2000, 300, 5), 2000, 2048);
    expect(bandRms(s, 60, 200)).toBeLessThan(0.01);
    expect(bandRms(s, 250, 350)).toBeCloseTo(5 / Math.SQRT2, 1);
  });
});

describe('step response', () => {
  /** Дискретизація системи другого порядку дрібним кроком, незалежно від src/synth. */
  const second = (x: Float32Array, rate: number, wn: number, zeta: number): Float32Array => {
    let y = 0, v = 0;
    const sub = 20, h = 1 / rate / sub;
    return x.map((u) => {
      for (let k = 0; k < sub; k++) {
        v += h * (wn * wn * (u - y) - 2 * zeta * wn * v);
        y += h * v;
      }
      return y;
    });
  };
  const sticks = (n: number, rate: number): Float32Array => {
    const r = noise(Math.ceil(n / rate / 0.35) + 1, 150, 7);
    return Float32Array.from({ length: n }, (_, i) => r[Math.floor(i / rate / 0.35)]!);
  };
  it.each([[0.4, 50], [0.6, 60], [0.9, 40]])('відома система ζ=%f, ω=%f: перерегулювання до 3 п.п., наростання до 12 %%', (zeta, wn) => {
    const rate = 1000, x = sticks(60000, rate), y = second(x, rate, wn, zeta);
    const r = stepResponse(x, y, rate, 50);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const unit = second(new Float32Array(1000).fill(1), rate, wn, zeta);
    const peak = Math.max(...unit);
    const over = Math.max(0, peak - 1) * 100;
    const rise = unit.findIndex((q) => q >= 0.9) - unit.findIndex((q) => q >= 0.1);
    expect(Math.abs(r.step.overshoot * 100 - over)).toBeLessThan(3);
    expect(Math.abs(r.step.riseMs / rise - 1)).toBeLessThan(0.12);
    expect(r.step.quality).toBe('good');
  });
  it('швидкий борт і плавні рідкі стіки: крива є, а не «незрозуміло»', () => {
    // Фронт коротший за роздільність стіків, тож 10 % лежать трохи раніше нуля
    const rate = 1000, raw = sticks(30000, rate), x = new Float32Array(raw.length);
    let a = 0, b = 0;
    for (let i = 0; i < x.length; i++) {
      a += 0.03 * ((i % 4000 < 1200 ? raw[i]! : 0) - a);
      b += 0.03 * (a - b);
      x[i] = b;
    }
    const y = second(x, rate, 150, 0.7), hum = noise(x.length, 3, 5);
    const r = stepResponse(x, y.map((v, i) => v + hum[i]!), rate, 60);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.step.riseMs).toBeGreaterThan(5);
    expect(r.step.riseMs).toBeLessThan(30);
    expect(r.step.overshoot).toBeLessThan(0.12);
  });
  it('довгий лог: проріджені вікна дають той самий відгук', () => {
    const rate = 500, x = sticks(500 * 900, rate), y = second(x, rate, 50, 0.5);
    const long = stepResponse(x, y, rate, 60), short = stepResponse(x.subarray(0, 500 * 60), y.subarray(0, 500 * 60), rate, 60);
    expect(long.ok && short.ok).toBe(true);
    if (!long.ok || !short.ok) return;
    expect(long.step.windows).toBeLessThanOrEqual(601);
    expect(Math.abs(long.step.overshoot - short.step.overshoot)).toBeLessThan(0.03);
  });
  it('без руху стіків кривої немає, а є причина', () => {
    const r = stepResponse(noise(20000, 1), noise(20000, 1, 3), 1000, 50);
    expect(r).toMatchObject({ ok: false, reason: 'calm' });
  });
  it('незалежні вхід і вихід не дають кривої', () => {
    const r = stepResponse(sticks(30000, 1000), noise(30000, 100, 9), 1000, 50);
    expect(r).toMatchObject({ ok: false, reason: 'incoherent' });
  });
  it('відрізок, коротший за два вікна, відхилено', () => {
    expect(stepResponse(sticks(2000, 1000), sticks(2000, 1000), 1000, 50)).toMatchObject({ ok: false, reason: 'short' });
  });
  it('затримку в 4 відліки виміряно до 0,1 мс', () => {
    const x = noise(40000, 5), y = new Float32Array(40000);
    y.set(x.subarray(0, 39996), 4);
    expect(phaseDelay(x, y, 2000, 5, 60)).toBeCloseTo(2, 1);
  });
});

describe('фільтри', () => {
  it('на частоті зрізу всі LPF дають −3 дБ', () => {
    for (const kind of ['pt1', 'pt2', 'pt3', 'biquad'] as const) {
      const mag = transfer({ kind, hz: 100 }, 8000).reduce((m, t) => m * respond([t], 100, 8000).mag, 1);
      expect(20 * Math.log10(mag)).toBeGreaterThan(-3.6);
      expect(20 * Math.log10(mag)).toBeLessThan(-2.6);
    }
  });
  it('notch вирізає центр і не чіпає низьких частот', () => {
    const tf = transfer({ kind: 'notch', hz: 200, q: 5 }, 8000);
    expect(respond(tf, 200, 8000).mag).toBeLessThan(0.01);
    expect(respond(tf, 20, 8000).mag).toBeGreaterThan(0.99);
  });
  it('затримка PT1 на низькій частоті дорівнює 1/(2πf)', () => {
    expect(delayMs([{ kind: 'pt1', hz: 100 }], 8000, 5)).toBeCloseTo(1000 / (2 * Math.PI * 100), 1);
  });
});

it('внутрішній опір із прямої U(I) з розрядом і шумом', () => {
  const n = 3000, t = Float64Array.from({ length: n }, (_, i) => i / 50);
  const e = noise(n, 0.01);
  const i = Float32Array.from(t, (x) => 20 + 15 * Math.sin(x) + 10 * Math.sin(3.1 * x));
  const v = Float32Array.from(t, (x, k) => 24 - 0.01 * x - 0.06 * i[k]! + e[k]!);
  expect(estimateResistance(t, v, i)!.ohm).toBeCloseTo(0.06, 2);
});
