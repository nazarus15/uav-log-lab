import { useSyncExternalStore } from 'react';
import type { Lang } from '../i18n/index.ts';
import { BUILTIN_PROFILES, matchProfile } from '../model/profiles.ts';
import type { Range } from '../model/series.ts';
import type { CraftProfile } from '../model/types.ts';
import { all, put, remove } from '../storage/db.ts';
import type { ScenarioId } from '../synth/catalog.ts';
import { LogClient, LogError } from '../workers/client.ts';
import type { SessionBrief } from '../workers/open.ts';
import type { Meta, OpenResult, Report } from '../workers/protocol.ts';

export interface OpenLog {
  id: string;
  name: string;
  client: LogClient;
  meta: Meta;
  profileId: string | null;
  /** Вікно, яке видно зараз; аналіз наздоганяє його після паузи. */
  view: Range;
  report: Report | null;
  busy: boolean;
  synthetic: boolean;
  /** Сценарій демо: його назва перекладається разом з інтерфейсом. */
  scenario?: ScenarioId;
}

export interface Loading {
  key: string;
  name: string;
  progress: number;
  client: LogClient;
}

export interface Pick {
  key: string;
  name: string;
  client: LogClient;
  sessions: SessionBrief[];
}

export interface Failure {
  key: string;
  name: string;
  code: string;
  detail: string;
}

export type Theme = 'system' | 'light' | 'dark';

export interface State {
  logs: OpenLog[];
  active: string | null;
  loading: Loading[];
  picks: Pick[];
  failures: Failure[];
  profiles: CraftProfile[];
  lang: Lang;
  theme: Theme;
}

const read = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string): void => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // Приватне вікно: налаштування просто не збережуться
  }
};

let state: State = {
  logs: [], active: null, loading: [], picks: [], failures: [], profiles: BUILTIN_PROFILES,
  lang: read('lang') === 'en' ? 'en' : 'uk',
  theme: (['light', 'dark'].includes(read('theme') ?? '') ? read('theme') : 'system') as Theme,
};
const listeners = new Set<() => void>();
export const getState = (): State => state;
function set(p: Partial<State>): void {
  state = { ...state, ...p };
  for (const l of listeners) l();
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => pick(state));
}
export const useActive = (): OpenLog | null => useStore((s) => s.logs.find((l) => l.id === s.active) ?? null);

export function setLang(lang: Lang): void {
  write('lang', lang);
  set({ lang });
}
export function setTheme(theme: Theme): void {
  write('theme', theme);
  set({ theme });
}

let seq = 0;
const patch = (id: string, p: Partial<OpenLog>): void => set({ logs: state.logs.map((l) => (l.id === id ? { ...l, ...p } : l)) });
const drop = <T extends { key: string }>(list: T[], key: string): T[] => list.filter((x) => x.key !== key);

async function run(key: string, name: string, client: LogClient, start: (p: (f: number) => void) => Promise<OpenResult>, synthetic: boolean, scenario?: ScenarioId): Promise<string | null> {
  set({ loading: [...state.loading, { key, name, progress: 0, client }], failures: drop(state.failures, key) });
  try {
    const r = await start((progress) => set({ loading: state.loading.map((l) => (l.key === key ? { ...l, progress } : l)) }));
    if (r.kind === 'choose') {
      set({ loading: drop(state.loading, key), picks: [...state.picks, { key, name, client, sessions: r.sessions }] });
      return null;
    }
    const profile = matchProfile(r.meta, state.profiles);
    const log: OpenLog = { id: key, name, client, meta: r.meta, profileId: profile?.id ?? null, view: { t0: 0, t1: r.meta.duration }, report: null, busy: true, synthetic, ...(scenario ? { scenario } : {}) };
    set({ loading: drop(state.loading, key), logs: [...state.logs, log], active: key });
    void recompute(key);
    return key;
  } catch (e) {
    client.stop();
    const code = e instanceof LogError ? e.code : 'internal';
    set({ loading: drop(state.loading, key), failures: code === 'cancelled' ? state.failures : [...state.failures, { key, name, code, detail: e instanceof Error ? e.message : String(e) }] });
    return null;
  }
}

export async function openFiles(files: Iterable<File>): Promise<string[]> {
  const jobs = [...files].map((f) => {
    const client = new LogClient();
    return run(`log${++seq}`, f.name, client, (p) => client.call('open', { file: f, name: f.name }, p), false);
  });
  return (await Promise.all(jobs)).filter((x) => x !== null);
}

export async function openSession(pick: Pick, index: number): Promise<string | null> {
  set({ picks: drop(state.picks, pick.key) });
  return run(pick.key, `${pick.name} · ${index + 1}`, pick.client, (p) => pick.client.call('session', { index }, p), false);
}
export function closePick(pick: Pick): void {
  pick.client.stop();
  set({ picks: drop(state.picks, pick.key) });
}
export const dismissFailure = (key: string): void => set({ failures: drop(state.failures, key) });
export const cancelLoading = (l: Loading): void => l.client.stop();

export async function openScenario(scenario: ScenarioId, name: string): Promise<string | null> {
  const old = state.logs.find((l) => l.scenario === scenario);
  if (old) {
    set({ active: old.id });
    return old.id;
  }
  const client = new LogClient();
  return run(`log${++seq}`, name, client, (p) => client.call('synth', { scenario, name }, p), true, scenario);
}

export function renameDemos(name: (s: ScenarioId) => string | undefined): void {
  set({ logs: state.logs.map((l) => ({ ...l, name: (l.scenario && name(l.scenario)) ?? l.name })) });
}

export function closeLog(id: string): void {
  const log = state.logs.find((l) => l.id === id);
  if (!log) return;
  log.client.stop();
  const logs = state.logs.filter((l) => l.id !== id);
  set({ logs, active: state.active === id ? (logs[logs.length - 1]?.id ?? null) : state.active });
}
export const activate = (id: string): void => set({ active: id });

const isWhole = (l: OpenLog): boolean => l.view.t0 <= 0 && l.view.t1 >= l.meta.duration;
const waiting = new Map<string, { running: boolean; again: boolean; timer: number | undefined }>();

/** Один аналіз за раз: якщо відрізок змінився під час рахунку, рахуємо ще раз для останнього. */
async function recompute(id: string): Promise<void> {
  const w = waiting.get(id) ?? { running: false, again: false, timer: undefined };
  waiting.set(id, w);
  if (w.running) {
    w.again = true;
    return;
  }
  w.running = true;
  patch(id, { busy: true });
  try {
    for (;;) {
      w.again = false;
      const log = state.logs.find((l) => l.id === id);
      if (!log) break;
      const profile = state.profiles.find((p) => p.id === log.profileId) ?? null;
      const report = await log.client.call('analyze', { range: isWhole(log) ? null : log.view, profile });
      if (!w.again) {
        patch(id, { report, busy: false });
        break;
      }
    }
  } catch (e) {
    if (e instanceof LogError && e.code !== 'cancelled') set({ failures: [...state.failures, { key: `${id}-a${++seq}`, name: state.logs.find((l) => l.id === id)?.name ?? id, code: e.code, detail: e.message }] });
    patch(id, { busy: false });
  } finally {
    w.running = false;
  }
}

export const MIN_VIEW = 0.05;
export function setView(id: string, r: Range): void {
  const log = state.logs.find((l) => l.id === id);
  if (!log) return;
  const width = Math.min(log.meta.duration, Math.max(MIN_VIEW, r.t1 - r.t0));
  const t0 = Math.max(0, Math.min(log.meta.duration - width, r.t0));
  if (Math.abs(t0 - log.view.t0) < 1e-6 && Math.abs(t0 + width - log.view.t1) < 1e-6) return;
  patch(id, { view: { t0, t1: t0 + width }, busy: true });
  const w = waiting.get(id) ?? { running: false, again: false, timer: undefined };
  waiting.set(id, w);
  clearTimeout(w.timer);
  w.timer = window.setTimeout(() => void recompute(id), 350);
}
export function setProfile(id: string, profileId: string | null): void {
  patch(id, { profileId });
  void recompute(id);
}

export async function loadProfiles(): Promise<void> {
  try {
    const saved = await all('profiles');
    const hidden = new Set((read('hiddenProfiles') ?? '').split(',').filter(Boolean));
    const ids = new Set(saved.map((p) => p.id));
    set({ profiles: [...BUILTIN_PROFILES.filter((p) => !ids.has(p.id) && !hidden.has(p.id)), ...saved] });
  } catch {
    // Без сховища лишаються вбудовані профілі
  }
}
export async function saveProfile(p: CraftProfile): Promise<void> {
  const exists = state.profiles.some((x) => x.id === p.id);
  set({ profiles: exists ? state.profiles.map((x) => (x.id === p.id ? p : x)) : [...state.profiles, p] });
  for (const l of state.logs) if (l.profileId === p.id) void recompute(l.id);
  await put('profiles', p);
}
export async function deleteProfile(id: string): Promise<void> {
  if (BUILTIN_PROFILES.some((p) => p.id === id)) write('hiddenProfiles', [...new Set([...(read('hiddenProfiles') ?? '').split(','), id])].filter(Boolean).join(','));
  set({ profiles: state.profiles.filter((p) => p.id !== id), logs: state.logs.map((l) => (l.profileId === id ? { ...l, profileId: null } : l)) });
  await remove('profiles', id);
}
