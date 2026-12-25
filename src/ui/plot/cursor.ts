/** Спільний курсор часу для всіх шкал: оновлюється без перемальовування React. */
let at: number | null = null;
const listeners = new Set<(t: number | null) => void>();

export const cursor = {
  get: (): number | null => at,
  set(t: number | null): void {
    if (t === at) return;
    at = t;
    for (const l of listeners) l(t);
  },
  subscribe(l: (t: number | null) => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
