import { TickMarkType } from 'lightweight-charts';
import type { Time } from 'lightweight-charts';
import { moscowTimeZone } from '../data/moscow-time';

const tickFormats: Record<TickMarkType, Intl.DateTimeFormatOptions> = {
  [TickMarkType.Year]: { year: 'numeric' },
  [TickMarkType.Month]: { month: 'short' },
  [TickMarkType.DayOfMonth]: { day: 'numeric' },
  [TickMarkType.Time]: { hour: '2-digit', minute: '2-digit' },
  [TickMarkType.TimeWithSeconds]: { hour: '2-digit', minute: '2-digit', second: '2-digit' },
};
const tickFormatters = new Map<TickMarkType, Intl.DateTimeFormat>();
const crosshairFormatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: moscowTimeZone,
  dateStyle: 'short',
  timeStyle: 'short',
});

function dateForTime(time: Time): number {
  if (typeof time === 'number') return time * 1000;
  if (typeof time === 'string') return Date.parse(time + 'T00:00:00Z');
  return Date.UTC(time.year, time.month - 1, time.day);
}

export function formatMoscowTick(time: Time, type: TickMarkType): string {
  let formatter = tickFormatters.get(type);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('ru-RU', { timeZone: moscowTimeZone, ...tickFormats[type] });
    tickFormatters.set(type, formatter);
  }
  return formatter.format(dateForTime(time));
}

export function formatMoscowCrosshair(time: Time): string {
  return crosshairFormatter.format(dateForTime(time));
}
