import { describe, expect, it } from 'vitest';
import { alignManoeuvres, changeCount, compare, type Side } from '../src/compare/compare.ts';
import { analyze } from '../src/dsp/analyze.ts';
import { makeI18n } from '../src/i18n/index.ts';
import { en } from '../src/i18n/en.ts';
import { uk } from '../src/i18n/uk.ts';
import { envelope } from '../src/model/envelope.ts';
import { gapsOf, missingBits } from '../src/model/gaps.ts';
import { diffParams, expandBetaflight, parseParamText } from '../src/model/paramFile.ts';
import type { Channel, FlightModel } from '../src/model/types.ts';
import { RULES } from '../src/rules/index.ts';
import { readBackup } from '../src/storage/db.ts';
import { ticks, timeTicks } from '../src/ui/plot/types.ts';
import { ap, bf } from './helpers.ts';

const side = (m: FlightModel): Side => ({ stack: m.stack, craft: m.craft, analysis: analyze(m, null, null), vibe: null });

describe('порівняння', () => {
  it('той самий борт із тією самою настройкою: немає помітної різниці', () => {
    expect(compare(side(bf()), side(bf({ seed: 5 }))).verdict).toBe('same');
  });
  it('менше перерегулювання — краще, навпаки — гірше', () => {
    const a = side(bf({ zeta: 0.4 })), b = side(bf());
    expect(compare(a, b).metrics.find((m) => m.id === 'overshoot')!.verdict).toBe('better');
    expect(compare(b, a).metrics.find((m) => m.id === 'overshoot')!.verdict).toBe('worse');
  });
  it('різні прошивки порівняти не можна', () => {
    expect(compare(side(bf()), side(ap()))).toMatchObject({ verdict: 'incomparable', reasons: expect.arrayContaining(['stack']) });
  });
  it('маневри зі зсувом 3 с знайдено', () => {
    const f = (t: number): number => Math.sin(t) + Math.sin(2.3 * t + 1);
    const a = Float32Array.from({ length: 400 }, (_, i) => f(i / 10)), b = Float32Array.from({ length: 400 }, (_, i) => f(i / 10 + 3));
    const r = alignManoeuvres(a, b, 0.1)!;
    expect(Math.abs(r.shift)).toBeCloseTo(3, 1);
    expect(r.r).toBeGreaterThan(0.99);
  });
  it('D на двох осях — одна зміна, P і D однієї осі — дві', () => {
    const d = (...names: string[]) => names.map((name) => ({ name, a: 1, b: 2 }));
    expect(changeCount(d('d_roll', 'd_pitch', 'd_max_roll', 'd_max_pitch'))).toBe(1);
    expect(changeCount(d('p_roll', 'd_roll'))).toBe(2);
    expect(changeCount(d('ATC_RAT_RLL_D', 'ATC_RAT_PIT_D'))).toBe(1);
    expect(changeCount(d('ATC_RAT_RLL_P', 'ATC_RAT_RLL_D', 'INS_GYRO_FILTER'))).toBe(3);
  });
});

describe('файли параметрів', () => {
  it('Mission Planner, MAVProxy, QGC', () => {
    expect(parseParamText('ATC_RAT_RLL_P,0.12\r\n#x\nMOT_SPIN_ARM,0.1')!.values.get('ATC_RAT_RLL_P')).toMatchObject({ value: 0.12 });
    expect(parseParamText('ATC_RAT_RLL_P    0.12')!.stack).toBe('ardupilot');
    expect(parseParamText('1\t1\tATC_RAT_RLL_P\t0.12\t9')!.values.get('ATC_RAT_RLL_P')).toMatchObject({ value: 0.12 });
  });
  it('diff all і чужий текст', () => {
    const f = parseParamText('# version\nset p_roll = 50\nset dshot_bidir = ON\n')!;
    expect(f.stack).toBe('betaflight');
    expect(f.values.get('dshot_bidir')).toMatchObject({ value: 1 });
    expect(parseParamText('просто текст без параметрів')).toBeNull();
  });
  it('списки з журналу розгорнуто в назви CLI', () => {
    const m = expandBetaflight(new Map([['rollPID', { value: '45,80,30' }]]));
    expect([m.get('p_roll')?.value, m.get('i_roll')?.value, m.get('d_roll')?.value]).toEqual([45, 80, 30]);
    expect(diffParams(m, new Map([...m, ['d_roll', { value: 34 }]]))).toHaveLength(1);
  });
});

describe('чого немає в лозі', () => {
  it('повний лог без прогалин, без batch — прогалина з назвою', () => {
    expect(gapsOf(ap())).not.toContain('apFastImu');
    expect(gapsOf(ap({ batch: false, seconds: 25 })).some((g) => g === 'apFastImu' || g === 'apLowGyroOnly')).toBe(true);
    expect(gapsOf(bf({ erpm: false, seconds: 25 }))).toContain('bfRpm');
  });
  it('LOG_BITMASK: пропонує додати біти, не забираючи наявні', () => {
    const r = missingBits(ap({ params: { LOG_BITMASK: 2 }, seconds: 22 }));
    expect(r).not.toBeNull();
    expect(r!.suggested & 2).toBe(2);
    expect(r!.suggested).toBeGreaterThan(2);
  });
});

describe('спектр і частота Найквіста', () => {
  it('жодна точка спектра, пік чи джерело шуму не вище за половину частоти запису', () => {
    for (const m of [bf(), bf({ logDiv: 8 }), ap(), ap({ batch: false })]) {
      const a = analyze(m, null, null);
      for (const s of a.spectra) {
        for (const p of [s.pre, s.post]) if (p) expect((p.p.length - 1) * p.df).toBeLessThanOrEqual(s.rate / 2 + 1e-6);
        for (const x of s.noise?.sources ?? []) expect(x.hz).toBeLessThanOrEqual(s.rate / 2);
        if (s.heat) for (const row of s.heat.rows) if (row) expect((row.length - 1) * s.heat.df).toBeLessThanOrEqual(s.rate / 2 + 1e-6);
      }
    }
  });
});

describe('графіки', () => {
  const c = (n: number): Channel => ({ id: 'x', unit: '', t: Float64Array.from({ length: n }, (_, i) => i / 1000), v: Float32Array.from({ length: n }, (_, i) => (i === 777_777 % n ? 99 : Math.sin(i / 50))) }) as Channel;
  it('викид в один відлік видно на огляді мільйона точок', () => {
    const e = envelope(c(1_000_000), 0, 1000, 800);
    expect(e.t.length).toBeLessThanOrEqual(800);
    expect(Math.max(...e.max)).toBe(99);
  });
  it('у вузькому вікні віддає самі відліки', () => {
    expect(envelope(c(10_000), 1, 1.2, 800).exact).toBe(true);
  });
  it('на осі щонайменше дві поділки за будь-якого розмаху', () => {
    for (const [a, b] of [[20.99, 24.8], [471, 495], [0, 0.02], [-37, 42], [16, 18], [0.1, 1234]] as const) {
      const t = ticks(a, b, 3);
      expect(t.length, `${a}..${b}`).toBeGreaterThanOrEqual(2);
      expect(t.length).toBeLessThanOrEqual(8);
    }
    expect(timeTicks(0, 3600, 8).length).toBeLessThanOrEqual(9);
  });
});

describe('тексти', () => {
  it('60 секунд — це 1:00,0', () => {
    const t = makeI18n('uk', uk).time;
    expect([t(59.97), t(59.94), t(0), t(125.5)]).toEqual(['1:00,0', '0:59,9', '0:00,0', '2:05,5']);
  });
  const shape = (x: unknown): unknown => (Array.isArray(x) ? 'list' : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, shape(v)])) : typeof x);
  it('переклади мають однакову будову', () => {
    expect(shape(en)).toEqual(shape(uk));
  });
  it('змінні в шаблонах збігаються', () => {
    const walk = (a: unknown, b: unknown, path: string): void => {
      if (typeof a === 'string') expect([...(b as string).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), path).toEqual([...a.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort());
      else if (a && typeof a === 'object' && !Array.isArray(a)) for (const k of Object.keys(a)) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    };
    walk(uk, en, '');
  });
  it('в англійських текстах немає кирилиці', () => {
    expect(JSON.stringify(en).match(/[а-яіїєґ]{3,}/gi)).toBeNull();
  });
  it('несправність у вправі й журналі названа проблемою і без порожніх змінних', () => {
    for (const r of RULES) for (const d of [uk, en]) {
      const name = d.faults[r.id] ?? (d.rules as Record<string, { title: string }>)[r.id]!.title;
      expect(name, r.id).not.toMatch(/[{}]/);
      if (r.id !== 'gps-jump') expect(name, r.id).not.toBe(d.checks[r.id]); // «Стрибки позиції» — і перевірка, і несправність
    }
  });
  it('кожне правило має текст, перевірку й джерело або позначку евристики', () => {
    expect(RULES.length).toBeGreaterThanOrEqual(30);
    for (const r of RULES) for (const d of [uk, en]) {
      const t = (d.rules as Record<string, { title: string; means: string; checks: string[]; causes: string[] }>)[r.id]!;
      expect((d.checks as Record<string, string>)[r.id], r.id).toBeTruthy();
      expect(d.checks[r.id], r.id).not.toMatch(/[{}]/);
      expect(r.sources.length, `джерело ${r.id}`).toBeGreaterThan(0);
      for (const x of r.sources) if (x.kind !== 'heuristic') expect(x.url, r.id).toMatch(/^https:\/\//);
      expect(t.title.length && t.means.length && t.checks.length && t.causes.length, r.id).toBeGreaterThan(0);
    }
  });
});

describe('поради з налаштування', () => {
  const PID = ['pid-oscillation', 'step-overshoot', 'step-sluggish', 'bf-gyro-noise', 'bf-dterm-noise', 'bf-rpm-filter', 'ap-notch-missing'];
  it('одна зміна з ризиком, критерієм, відкатом і температурою моторів', () => {
    for (const d of [uk, en]) {
      const all = d.rules as Record<string, { change?: Record<'what' | 'risk' | 'success' | 'rollback', string> }>;
      for (const r of PID) expect(all[r]!.change, r).toBeDefined();
      for (const [id, t] of Object.entries(all)) if (t.change) for (const k of ['what', 'risk', 'success', 'rollback'] as const) expect(t.change[k].length, `${id}.${k}`).toBeGreaterThan(10);
    }
    expect(uk.finding.changeNote).toMatch(/одне.*температуру моторів.*зі знятими пропелерами/s);
    expect(en.finding.changeNote).toMatch(/one.*motor temperature.*props removed/is);
  });
});

describe('копія бази', () => {
  const good = { format: 'uav-log-lab', version: 1, flights: [], profiles: [], drafts: [] };
  it('приймає свою, відхиляє чужу', () => {
    expect(readBackup(JSON.stringify(good))).not.toBeNull();
    for (const bad of ['', '{}', '[]', 'null', JSON.stringify({ ...good, version: 9 }), JSON.stringify({ ...good, flights: [{ id: 1 }] }), JSON.stringify({ ...good, profiles: 'x' })]) expect(readBackup(bad), bad).toBeNull();
  });
});
