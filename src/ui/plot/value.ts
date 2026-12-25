import type { Evidence } from '../../rules/types.ts';

/** Число з доказів за ключем підпису. */
export const valueNear = (list: Evidence[]) => (label: string): number | null => {
  const v = list.find((e) => e.label === label)?.value;
  return typeof v === 'number' ? v : null;
};
