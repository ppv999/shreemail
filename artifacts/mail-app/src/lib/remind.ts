import {
  addDays,
  addHours,
  addMinutes,
  addMonths,
  addWeeks,
  addYears,
  nextDay,
  nextMonday,
  nextSaturday,
  set,
  startOfMonth,
  type Day,
} from 'date-fns';

export interface Reminder {
  label: string;
  date: Date;
}

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const NAMED_HOURS: Record<string, number> = {
  morning: 8,
  noon: 12,
  midday: 12,
  afternoon: 13,
  evening: 18,
  night: 20,
};

const DEFAULTS = [
  '3 hours',
  'this evening',
  'tomorrow',
  'this weekend',
  'next week',
  'next month',
];
const PHRASES = [...DEFAULTS, 'today', 'tonight', 'weekend', ...WEEKDAYS];

const at = (date: Date, hours: number, minutes = 0) =>
  set(date, { hours, minutes, seconds: 0, milliseconds: 0 });

interface Clock {
  hours: number;
  minutes: number;
  /** True for a lone number such as "9", which only means a time after a day. */
  bare: boolean;
}

function parseClock(text: string): Clock | null {
  const s = text.replace(/^(at|in the) /, '');
  if (Object.hasOwn(NAMED_HOURS, s))
    return { hours: NAMED_HOURS[s], minutes: 0, bare: false };
  const m = /^(\d{1,2})(?::(\d{2}))? ?(am|pm|a|p)?$/.exec(s);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  const half = m[3]?.[0];
  if (minutes > 59 || hours > 23) return null;
  if (half) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (half === 'p' ? 12 : 0);
  } else if (!m[2] && hours >= 1 && hours <= 6) {
    hours += 12;
  }
  return { hours, minutes, bare: !half && !m[2] };
}

function parseDay(s: string, now: Date): Date | null {
  if (s === 'today') return now;
  if (/^(tomorrow|tomo|tom|tmrw|tmr)$/.test(s)) return addDays(now, 1);
  if (/^(this )?weekend$/.test(s)) return nextSaturday(now);
  if (s === 'next weekend') return addWeeks(nextSaturday(now), 1);
  if (s === 'next week') return nextMonday(now);
  if (s === 'next month') return startOfMonth(addMonths(now, 1));

  const name = s.replace(/^(next|this) /, '');
  if (name.length >= 3) {
    const weekday = WEEKDAYS.findIndex((d) => d.startsWith(name));
    if (weekday >= 0) return nextDay(now, weekday as Day);
  }

  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,})$/.exec(s);
  const monthFirst = /^([a-z]{3,}) (\d{1,2})(?:st|nd|rd|th)?$/.exec(s);
  const day = Number(dayFirst?.[1] ?? monthFirst?.[2]);
  const monthName = dayFirst?.[2] ?? monthFirst?.[1];
  if (!day || !monthName) return null;
  const month = MONTHS.findIndex((x) => x.startsWith(monthName));
  if (month < 0) return null;
  const date = new Date(now.getFullYear(), month, day);
  if (date.getMonth() !== month) return null;
  return date < at(now, 0) ? addYears(date, 1) : date;
}

/** Reads times such as "3d", "tomorrow", "fri 9am" or "12 jan at noon". */
export function parseReminder(input: string, now = new Date()): Date | null {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^(in|on|at) /, '')
    .replace(/^this (morning|afternoon|evening)$/, 'today $1')
    .replace(/^tonight$/, 'today 19:00');

  const span =
    /^(\d{1,3}|an?|one) ?(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?|mo|mos|months?|y|yrs?|years?)(?: (.+))?$/.exec(
      s,
    );
  if (span) {
    const n = /^\d/.test(span[1]) ? Number(span[1]) : 1;
    const unit = span[2];
    const clock = span[3] ? parseClock(span[3]) : null;
    if (n === 0 || (span[3] && !clock)) return null;
    if (unit.startsWith('h')) return clock ? null : addHours(now, n);
    if (/^m(in|$)/.test(unit)) return clock ? null : addMinutes(now, n);
    const add = unit.startsWith('d')
      ? addDays
      : unit.startsWith('w')
        ? addWeeks
        : unit.startsWith('mo')
          ? addMonths
          : addYears;
    return at(add(now, n), clock?.hours ?? 8, clock?.minutes);
  }

  const alone = parseClock(s);
  if (alone) {
    if (alone.bare) return null;
    const today = at(now, alone.hours, alone.minutes);
    return today > now ? today : addDays(today, 1);
  }

  if (s === 'today') return addHours(now, 3);
  const words = s.split(' ');
  for (let i = words.length; i > 0; i--) {
    const day = parseDay(words.slice(0, i).join(' '), now);
    if (!day) continue;
    if (i === words.length) return at(day, 8);
    const clock = parseClock(words.slice(i).join(' '));
    if (clock) return at(day, clock.hours, clock.minutes);
  }
  return null;
}

export function suggestReminders(input: string, now = new Date()): Reminder[] {
  const s = input.trim().toLowerCase().replace(/\s+/g, ' ');
  let phrases: string[];
  if (!s) phrases = DEFAULTS;
  else if (/^(in )?\d{1,3}$/.test(s))
    phrases = ['hours', 'days', 'weeks', 'months'].map((u) =>
      s.endsWith(' 1') || s === '1' ? `${s} ${u.slice(0, -1)}` : `${s} ${u}`,
    );
  else {
    const starts = PHRASES.filter((p) => p.startsWith(s));
    const best = parseReminder(s, now) ? s : starts[0];
    phrases = [
      ...(best ? [best, `${best} at 1pm`, `${best} at 6pm`] : []),
      ...starts,
    ];
  }

  const seen = new Set<number>();
  const found: Reminder[] = [];
  for (const phrase of phrases) {
    const date = parseReminder(phrase, now);
    if (!date || date <= now || seen.has(date.getTime())) continue;
    seen.add(date.getTime());
    found.push({ label: phrase[0].toUpperCase() + phrase.slice(1), date });
  }
  return found.slice(0, 7);
}
