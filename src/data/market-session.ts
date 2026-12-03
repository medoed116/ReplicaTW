import { getMoscowDate, moscowTimeToUnixSeconds, moscowTimeZone } from './moscow-time';

const moscowClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: moscowTimeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const snapshotLifetime = 90 * 60 * 1000;
const workingDay = { open: '06:50', close: '23:50' };
const weekend = { open: '09:50', close: '19:00' };

function tradingHours(day: string) {
  // Общее окно торгов акциями и фьючерсами MOEX, см. https://www.moex.com/n101980.
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
  return weekday === 0 || weekday === 6 ? weekend : workingDay;
}

export function moexScheduledClose(day: string): number {
  return moscowTimeToUnixSeconds(`${day} ${tradingHours(day).close}:00`);
}

function outsideMoexHours(time: number): boolean {
  const clock = moscowClock.format(time);
  const { open, close } = tradingHours(getMoscowDate(new Date(time)));
  return clock < open || clock >= close;
}

export function moexClosure(updatedAt: string, closed?: boolean, now = Date.now()): 'hours' | 'snapshot' | undefined {
  if (outsideMoexHours(now)) return 'hours';
  const time = Date.parse(updatedAt);
  if (closed && time <= now && now - time < snapshotLifetime && !outsideMoexHours(time)) return 'snapshot';
}
