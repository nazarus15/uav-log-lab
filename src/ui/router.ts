import { useSyncExternalStore } from 'react';

export type LogTab = 'overview' | 'timeline' | 'vibration' | 'pid' | 'power' | 'nav' | 'findings' | 'params' | 'report';
export const LOG_TABS: LogTab[] = ['overview', 'timeline', 'vibration', 'pid', 'power', 'nav', 'findings', 'params', 'report'];

export interface Route {
  page: 'home' | 'log' | 'compare' | 'journal' | 'crafts' | 'learn';
  sub: string;
  focus: string;
}

export function parseHash(hash: string): Route {
  const [page = '', sub = '', focus = ''] = hash.replace(/^#\/?/, '').split('/').map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return '';
    }
  });
  const known = ['log', 'compare', 'journal', 'crafts', 'learn'] as const;
  const p = known.find((k) => k === page) ?? 'home';
  return { page: p, sub: p === 'log' && !LOG_TABS.includes(sub as LogTab) ? 'overview' : sub, focus };
}

const sub = (l: () => void): (() => void) => {
  window.addEventListener('hashchange', l);
  return () => window.removeEventListener('hashchange', l);
};
let cached = { hash: '\0', route: parseHash('') };
const snapshot = (): Route => {
  if (cached.hash !== location.hash) cached = { hash: location.hash, route: parseHash(location.hash) };
  return cached.route;
};
export const useRoute = (): Route => useSyncExternalStore(sub, snapshot);
export const href = (...p: string[]): string => `#/${p.map(encodeURIComponent).join('/')}`;
export const go = (...p: string[]): void => {
  location.hash = href(...p);
};
