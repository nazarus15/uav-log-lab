import { modelFromArduPilot } from '../model/fromArdupilot.ts';
import { modelFromBetaflight } from '../model/fromBetaflight.ts';
import type { FlightModel } from '../model/types.ts';
import { DataFlashLog } from '../parsers/ardupilot/dataflash.ts';
import { listSessions, parseSession, type BbSessionInfo } from '../parsers/betaflight/blackbox.ts';
import { ParseError, type Progress } from '../parsers/growable.ts';

export type Kind = 'dataflash' | 'blackbox';

/** Формат визначаємо за вмістом, а не за розширенням: журнали часто перейменовують. */
export function detect(buffer: ArrayBuffer): Kind {
  const b = new Uint8Array(buffer);
  if (b.length === 0) throw new ParseError('empty');
  for (let i = 0; i + 2 < Math.min(b.length, 4096); i++) if (b[i] === 0xa3 && b[i + 1] === 0x95 && b[i + 2] === 128) return 'dataflash';
  const head = new TextDecoder('latin1').decode(b.subarray(0, Math.min(b.length, 1 << 20)));
  if (head.includes('H Product:Blackbox')) return 'blackbox';
  if (head.includes('H Field I name:')) return 'blackbox';
  throw new ParseError('unknown-format');
}

export interface SessionBrief {
  index: number;
  bytes: number;
  firmware: string;
  craft: string;
}

export function sessionsOf(buffer: ArrayBuffer): { list: SessionBrief[]; infos: BbSessionInfo[] } {
  const infos = listSessions(buffer);
  return {
    infos,
    list: infos.map((s) => ({ index: s.index, bytes: s.end - s.start, firmware: s.headers.get('Firmware revision') ?? '', craft: s.headers.get('Craft name') ?? '' })),
  };
}

export function openModel(buffer: ArrayBuffer, name: string, session = 0, onProgress?: Progress, shouldStop?: () => boolean): FlightModel {
  const opts = { ...(onProgress ? { onProgress } : {}), ...(shouldStop ? { shouldStop } : {}) };
  if (detect(buffer) === 'dataflash') return modelFromArduPilot(new DataFlashLog(buffer, opts), name);
  const infos = listSessions(buffer);
  const info = infos[session];
  if (!info) throw new ParseError('no-session');
  return modelFromBetaflight(parseSession(buffer, info, opts), name);
}
