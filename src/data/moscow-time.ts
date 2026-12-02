export const moscowTimeZone = 'Europe/Moscow';

const moscowOffset = new Intl.DateTimeFormat('en-US', {
  timeZone: moscowTimeZone,
  timeZoneName: 'shortOffset',
});
const moscowDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: moscowTimeZone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function offsetMilliseconds(timestamp: number): number {
  const offset = moscowOffset.formatToParts(timestamp).find((part) => part.type === 'timeZoneName');
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?$/.exec(offset?.value ?? '');
  if (!match) throw new Error('Не удалось определить смещение московского времени.');

  const [, sign, hours, minutes = '0', seconds = '0'] = match;
  const magnitude = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  return (sign === '+' ? magnitude : -magnitude) * 1000;
}

export function moscowTimeToUnixSeconds(value: string): number {
  const wallTime = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(value)
    ? Date.parse(value.replace(' ', 'T') + 'Z')
    : NaN;
  if (!Number.isFinite(wallTime)) throw new Error('MOEX ISS вернула некорректное время свечи.');

  const candidate = wallTime - offsetMilliseconds(wallTime);
  return (wallTime - offsetMilliseconds(candidate)) / 1000;
}

export function getMoscowDate(date: Date): string {
  const parts = Object.fromEntries(moscowDate.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
