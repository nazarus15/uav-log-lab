import type { CraftProfile, FlightModel } from './types.ts';

export const BUILTIN_PROFILES: CraftProfile[] = [
  {
    id: 'meteor75', name: 'Meteor75 Pro', stack: 'betaflight', controller: 'BETAFPVG473_V2', motors: '1S whoop', poles: 12, props: 'stock', blades: 3,
    esc: 'built-in', chemistry: 'lihv', cells: 1, capacityMah: 550, notes: '',
  },
  {
    id: 'mark4', name: 'fpv10-mark4', stack: 'betaflight', controller: 'SpeedyBee F405 V4 (SPEEDYBEEF405V4)', motors: 'BrotherHobby Avenger 2810 900KV', poles: 14,
    props: 'Gemfan 1050-3', blades: 3, esc: 'SpeedyBee BLS 55A, BLHeli_S', chemistry: 'liion', cells: 6, capacityMah: 14700, notes: 'Samsung 50E 6S3P; HGLRC M100-5883; Foxeer Reaper Extreme 2.5 W; ELRS 2.4',
  },
];

/** Профіль, який найімовірніше відповідає логу: за назвою борту, платою, далі за кількістю банок. */
export function matchProfile(m: Pick<FlightModel, 'craft' | 'board' | 'cells' | 'firmware'>, list: CraftProfile[]): CraftProfile | null {
  const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const craft = norm(m.craft);
  const board = norm(`${m.board} ${m.firmware}`);
  const byName = list.find((p) => craft && norm(p.name) && (craft.includes(norm(p.name)) || norm(p.name).includes(craft)));
  if (byName) return byName;
  const word = (p: CraftProfile): string[] => p.controller.toLowerCase().split(/[^a-z0-9_]+/).map(norm).filter((w) => w.length > 9);
  return list.find((p) => word(p).some((w) => board.includes(w))) ?? null;
}
