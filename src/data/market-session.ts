import { moscowTimeZone } from './moscow-time';

const moscowClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: moscowTimeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const snapshotLifetime = 90 * 60 * 1000;

function outsideMoexHours(time: number): boolean {
  const clock = moscowClock.format(time);
  // Вне общего окна торгов акциями и фьючерсами MOEX, см. https://www.moex.com/n101980.
  return clock < '06:50' || clock >= '23:50';
}

export function moexClosure(updatedAt: string, closed?: boolean, now = Date.now()): 'hours' | 'snapshot' | undefined {
  if (outsideMoexHours(now)) return 'hours';
  const time = Date.parse(updatedAt);
  if (closed && time <= now && now - time < snapshotLifetime && !outsideMoexHours(time)) return 'snapshot';
}
