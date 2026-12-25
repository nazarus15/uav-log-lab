import type { Range } from '../model/series.ts';
import type { CraftProfile, Stack } from '../model/types.ts';

/** Запис журналу польотів: лише підсумки. Сирі дані й координати сюди не потрапляють. */
export interface FlightRecord {
  id: string;
  /** Дата польоту YYYY-MM-DD: у логах без GPS справжнього часу немає, тому її можна виправити. */
  date: string;
  file: string;
  craftId: string | null;
  craft: string;
  stack: Stack;
  firmware: string;
  duration: number;
  critical: number;
  warnings: number;
  rules: string[];
  metrics: Partial<Record<'noise' | 'vibe' | 'resistance' | 'minCell' | 'usedMah' | 'hoverAmps' | 'overshoot' | 'delay', number>>;
  note: string;
}

export interface Draft {
  id: string;
  title: string;
  fields: { conclusion: string; done: string; next: string };
  range: Range | null;
  updated: string;
}

interface Tables {
  flights: FlightRecord;
  profiles: CraftProfile;
  drafts: Draft;
}
export type Backup = { format: 'uav-log-lab'; version: 1 } & { [K in keyof Tables]: Tables[K][] };

const NAMES: (keyof Tables)[] = ['flights', 'profiles', 'drafts'];
let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('uav-log-lab', 1);
    r.onupgradeneeded = () => {
      for (const n of NAMES) r.result.createObjectStore(n, { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => {
      opening = null;
      reject(r.error ?? new Error('indexedDB'));
    };
  });
  return opening;
}

const done = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('indexedDB'));
  });

export async function all<K extends keyof Tables>(table: K): Promise<Tables[K][]> {
  return done((await open()).transaction(table).objectStore(table).getAll() as IDBRequest<Tables[K][]>);
}
export async function get<K extends keyof Tables>(table: K, id: string): Promise<Tables[K] | undefined> {
  return done((await open()).transaction(table).objectStore(table).get(id) as IDBRequest<Tables[K] | undefined>);
}
export async function put<K extends keyof Tables>(table: K, ...rows: Tables[K][]): Promise<void> {
  const tx = (await open()).transaction(table, 'readwrite');
  for (const row of rows) tx.objectStore(table).put(row);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('indexedDB'));
  });
}
export async function remove(table: keyof Tables, id: string): Promise<void> {
  await done((await open()).transaction(table, 'readwrite').objectStore(table).delete(id));
}

export async function backup(): Promise<Backup> {
  const [flights, profiles, drafts] = await Promise.all([all('flights'), all('profiles'), all('drafts')]);
  return { format: 'uav-log-lab', version: 1, flights, profiles, drafts };
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function isProfile(x: unknown): x is CraftProfile {
  return isObject(x) && typeof x.id === 'string' && typeof x.name === 'string' && (x.stack === 'betaflight' || x.stack === 'ardupilot')
    && ['liion', 'lipo', 'lihv'].includes(String(x.chemistry)) && ['cells', 'capacityMah', 'poles', 'blades'].every((k) => Number.isFinite(x[k]))
    && ['controller', 'motors', 'props', 'esc', 'notes'].every((k) => typeof x[k] === 'string');
}
const isFlight = (x: unknown): x is FlightRecord =>
  isObject(x) && ['id', 'date', 'file', 'craft', 'firmware', 'note'].every((k) => typeof x[k] === 'string') && (x.stack === 'betaflight' || x.stack === 'ardupilot')
  && ['duration', 'critical', 'warnings'].every((k) => Number.isFinite(x[k])) && Array.isArray(x.rules) && x.rules.every((r) => typeof r === 'string')
  && isObject(x.metrics) && Object.values(x.metrics).every((v) => Number.isFinite(v)) && (x.craftId === null || typeof x.craftId === 'string');
const isDraft = (x: unknown): x is Draft =>
  isObject(x) && typeof x.id === 'string' && typeof x.title === 'string' && typeof x.updated === 'string' && isObject(x.fields) && ['conclusion', 'done', 'next'].every((k) => typeof (x.fields as Record<string, unknown>)[k] === 'string');

/** Перевіряє чужий файл повністю, перш ніж щось записати. */
export function readBackup(text: string): Backup | null {
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(x) || x.format !== 'uav-log-lab' || x.version !== 1) return null;
  const { flights, profiles, drafts } = x;
  if (!Array.isArray(flights) || !Array.isArray(profiles) || !Array.isArray(drafts)) return null;
  return flights.every(isFlight) && profiles.every(isProfile) && drafts.every(isDraft) ? { format: 'uav-log-lab', version: 1, flights, profiles, drafts } : null;
}

export async function restore(b: Backup): Promise<void> {
  await put('flights', ...b.flights);
  await put('profiles', ...b.profiles);
  await put('drafts', ...b.drafts);
}
