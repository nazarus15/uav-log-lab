import { analyze } from '../dsp/analyze.ts';
import { envelope } from '../model/envelope.ts';
import { older } from '../model/types.ts';
import { gapsOf, missingBits } from '../model/gaps.ts';
import { airborne, resample, sampleRate, stats, slice, within } from '../model/series.ts';
import type { FlightModel } from '../model/types.ts';
import { ParseError } from '../parsers/growable.ts';
import { runRules } from '../rules/index.ts';
import { generate } from '../synth/catalog.ts';
import { detect, openModel, sessionsOf } from './open.ts';
import type { Api, Meta, OpenResult, Reply, Request } from './protocol.ts';

/** Один воркер на один лог: скасування — це зупинка воркера, інші логи не страждають. */
let buffer: ArrayBuffer | null = null;
let name = '';
let model: FlightModel | null = null;

const post = (r: Reply): void => self.postMessage(r);

function meta(m: FlightModel): Meta {
  const { channels, highRate, params, ...rest } = m;
  void highRate; // швидкі відліки лишаються у воркері
  return {
    ...rest, params: [...params], gaps: gapsOf(m), oldFirmware: m.stack === 'ardupilot' && older(m, 4, 2), bits: missingBits(m), air: airborne(m),
    channels: [...channels.values()].map((c) => ({ id: c.id, unit: c.unit, source: c.source, count: c.t.length, rate: sampleRate(c) })),
  };
}

function load(session: number, progress: (f: number) => void): OpenResult {
  model = openModel(buffer!, name, session, progress);
  buffer = detect(buffer!) === 'dataflash' ? null : buffer; // DataFlash далі не потрібен: модель уже має власні масиви
  return { kind: 'log', meta: meta(model) };
}

function start(progress: (f: number) => void): OpenResult {
  if (detect(buffer!) === 'blackbox') {
    const { list } = sessionsOf(buffer!);
    if (list.length > 1) return { kind: 'choose', sessions: list };
  }
  return load(0, progress);
}

const need = (): FlightModel => {
  if (!model) throw new Error('no model');
  return model;
};

const handlers: { [K in keyof Api]: (a: Api[K]['in'], progress: (f: number) => void) => Api[K]['out'] | Promise<Api[K]['out']> } = {
  async open(a, progress) {
    buffer = await a.file.arrayBuffer();
    name = a.name;
    return start(progress);
  },
  session: (a, progress) => load(a.index, progress),
  synth(a, progress) {
    buffer = generate(a.scenario).buffer;
    name = a.name;
    return start(progress);
  },
  file: (a) => generate(a.scenario).buffer,
  analyze({ range, profile }, progress) {
    const m = need();
    const analysis = analyze(m, range, profile, progress);
    const st: Record<string, ReturnType<typeof stats>> = {};
    for (const c of m.channels.values()) {
      const s = slice(c, analysis.range);
      if (s.v.length) st[c.id] = stats(c.id.startsWith('vibe') && analysis.air.length ? within(s, analysis.air).v : s.v);
    }
    return { analysis, findings: runRules({ m, a: analysis, profile }), stats: st };
  },
  series({ ids, t0, t1, bins }) {
    const m = need();
    return ids.flatMap((id) => {
      const c = m.channels.get(id);
      return c && c.t.length ? [envelope(c, t0, t1, bins)] : [];
    });
  },
  resampled({ id, t0, t1, dt }) {
    const c = need().channels.get(id);
    if (!c || t1 - t0 < dt) return null;
    return resample(c, Float64Array.from({ length: Math.floor((t1 - t0) / dt) }, (_, i) => t0 + i * dt));
  },
};

self.onmessage = async (e: MessageEvent<Request>) => {
  const { id, call, args } = e.data;
  let last = 0;
  const progress = (f: number): void => {
    const now = performance.now();
    if (now - last > 60) {
      last = now;
      post({ id, progress: f });
    }
  };
  try {
    const run = handlers[call] as (a: unknown, p: typeof progress) => unknown;
    post({ id, ok: true, value: await run(args, progress) });
  } catch (err) {
    post(err instanceof ParseError ? { id, ok: false, code: err.code, detail: err.message } : { id, ok: false, code: err instanceof RangeError ? 'memory' : 'internal', detail: String(err) });
  }
};
