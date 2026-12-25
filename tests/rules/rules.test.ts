import { describe, expect, it } from 'vitest';
import { RULES } from '../../src/rules/index.ts';
import { ap, bf, mark4, outcomes } from '../helpers.ts';
import { CASES } from './cases.ts';

describe('правила діагностики', () => {
  it('кожне правило має три перевірки', () => {
    expect(Object.keys(CASES).sort()).toEqual(RULES.map((r) => r.id).sort());
    expect(RULES.length).toBeGreaterThanOrEqual(30);
  });

  it('справний борт не дає жодної хибної тривоги', () => {
    for (const m of [bf(), ap(), bf({ seed: 7 }), ap({ seed: 7 }), bf({ craft: 'meteor75' })]) {
      const o = outcomes(m, m.craft.includes('mark4') ? mark4 : null);
      expect(Object.entries(o).filter(([, x]) => x.status === 'fired').map(([k, x]) => `${k} ${JSON.stringify(x)}`)).toEqual([]);
    }
  });
});
