import type { Profile } from '../types.ts';

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export const DEFAULT_HOURS = 24;
export const DEFAULT_TIMES = ['18:00'];

type Slots = Profile['instagram']['slots'];

export interface SlotForm {
  mode: 'every' | 'at';
  hours: number;
  times: string[];
  days: string[];
}

function hoursOf(every: string): number {
  const n = Number(every.slice(0, -1));
  return every.endsWith('m') ? Math.max(1, Math.round(n / 60)) : n;
}

export function slotForm(slots: Slots): SlotForm {
  const at = slots !== null && 'at' in slots;
  return {
    mode: slots !== null && 'every' in slots ? 'every' : 'at',
    hours: slots !== null && 'every' in slots ? hoursOf(slots.every) : DEFAULT_HOURS,
    times: at ? [...slots.at] : [...DEFAULT_TIMES],
    days: at ? [...slots.days] : [...DAYS],
  };
}

// The body the server writes to profile.yaml (DESIGN §8).
export function slotsBody(f: SlotForm): { every: string } | { at: string[]; days: string[] } {
  if (f.mode === 'every') return { every: `${f.hours}h` };
  return { at: f.times.filter((t) => t !== ''), days: f.days };
}
