import type { Analysis } from '../dsp/analyze.ts';
import type { GapId } from '../model/gaps.ts';
import type { Range, Stats } from '../model/series.ts';
import type { CraftProfile, FlightModel, ParamValue } from '../model/types.ts';
import type { Finding } from '../rules/types.ts';
import type { ScenarioId } from '../synth/catalog.ts';
import type { SessionBrief } from './open.ts';

export interface ChannelInfo {
  id: string;
  unit: string;
  source: string;
  count: number;
  rate: number;
}

export type Meta = Omit<FlightModel, 'channels' | 'highRate' | 'params'> & {
  params: [string, ParamValue][];
  channels: ChannelInfo[];
  gaps: GapId[];
  /** ArduPilot до 4.2: частини порад там ще немає. */
  oldFirmware: boolean;
  bits: { list: string[]; value: number; suggested: number } | null;
  air: Range[];
};

export type OpenResult = { kind: 'choose'; sessions: SessionBrief[] } | { kind: 'log'; meta: Meta };

/** Мінімум і максимум у кожному стовпчику пікселів: піки не губляться під час стискання. */
export interface Envelope {
  id: string;
  unit: string;
  t: Float64Array;
  min: Float32Array;
  max: Float32Array;
  /** Точок у вікні мало: t — справжні моменти, min = max. */
  exact: boolean;
  gap: number;
}

export interface Report {
  analysis: Analysis;
  findings: Finding[];
  stats: Record<string, Stats>;
}

export interface Api {
  open: { in: { file: Blob; name: string }; out: OpenResult };
  session: { in: { index: number }; out: OpenResult };
  synth: { in: { scenario: ScenarioId; name: string }; out: OpenResult };
  analyze: { in: { range: Range | null; profile: CraftProfile | null }; out: Report };
  series: { in: { ids: string[]; t0: number; t1: number; bins: number }; out: Envelope[] };
  file: { in: { scenario: ScenarioId }; out: ArrayBuffer };
  resampled: { in: { id: string; t0: number; t1: number; dt: number }; out: Float32Array | null };
}

export type Request = { [K in keyof Api]: { id: number; call: K; args: Api[K]['in'] } }[keyof Api];
export type Reply = { id: number; ok: true; value: unknown } | { id: number; ok: false; code: string; detail: string } | { id: number; progress: number };
