import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../../i18n/index.ts';
import type { Envelope } from '../../workers/protocol.ts';
import { setView, type OpenLog } from '../store.ts';
import { Plot } from './Plot.tsx';
import type { Band, Line, Mark } from './types.ts';

const STEPPED = /^(clip|gps\.sats|gps\.fix|ekf\.primary|failsafe|longLoops|logDrops)/;

/** Дані каналів для поточного вікна; під час завантаження лишаються попередні. */
export function useSeries(log: OpenLog, ids: string[], view: { t0: number; t1: number }, bins = 900): Envelope[] {
  const [data, setData] = useState<Envelope[]>([]);
  const key = ids.join(' ');
  const { client } = log;
  const { t0, t1 } = view;
  useEffect(() => {
    let live = true;
    if (!key) {
      setData([]);
      return undefined;
    }
    client.call('series', { ids: key.split(' '), t0, t1, bins }).then((r) => live && setData(r), () => undefined);
    return () => {
      live = false;
    };
  }, [client, key, t0, t1, bins]);
  return data;
}

export const toLines = (data: Envelope[], label: (id: string) => string, color: (id: string, i: number) => number, scale = 1): Line[] =>
  data.map((e, i) => {
    const mul = (v: Float32Array): Float32Array => (scale === 1 ? v : v.map((x) => x * scale));
    const y = mul(e.min);
    return { id: e.id, label: label(e.id), color: color(e.id, i), x: e.t, y, gap: e.gap, ...(e.exact ? {} : { y2: mul(e.max) }), ...(STEPPED.test(e.id) ? { step: true } : {}) };
  });

export interface TimePlotProps {
  log: OpenLog;
  ids: string[];
  title: string;
  unit: string;
  colors?: Record<string, number>;
  digits?: number;
  height?: number;
  marks?: Mark[];
  bands?: Band[];
  limits?: { y: number; label: string }[];
  scale?: number;
  note?: string;
  names?: Record<string, string>;
}

export function TimePlot({ log, ids, title, unit, colors, digits, height, marks, bands, limits, scale, note, names }: TimePlotProps) {
  const { channel } = useI18n();
  const data = useSeries(log, ids, log.view);
  const lines = useMemo(() => toLines(data, (id) => names?.[id] ?? channel(id), (id, i) => colors?.[id] ?? (i % 8) + 1, scale), [data, channel, colors, scale, names]);
  return (
    <Plot
      title={title} unit={unit} lines={lines} x={[log.view.t0, log.view.t1]} time onZoom={(t0, t1) => setView(log.id, { t0, t1 })}
      {...(digits !== undefined ? { digits } : {})} {...(height ? { height } : {})} {...(marks ? { marks } : {})} {...(bands ? { bands } : {})} {...(limits ? { limits } : {})} {...(note ? { note } : {})}
    />
  );
}
