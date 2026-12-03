import { intradaySeconds } from './instruments';
import type { Timeframe } from './instruments';
import type { MarketPage } from './market';
import { moexClosure, moexScheduledClose } from './market-session';
import { getMoscowDate, moscowTimeToUnixSeconds } from './moscow-time';

export type CandleSession = Pick<MarketPage, 'closed' | 'updatedAt' | 'lastMinute'>;

export function candleCloseTime(begin: number, frame: Timeframe): number {
  const day = getMoscowDate(new Date(begin * 1000));
  const duration = intradaySeconds[frame];
  if (duration) return Math.min(begin + duration, moexScheduledClose(day));
  if (frame === 'D') return moexScheduledClose(day);

  const next = new Date(day + 'T00:00:00Z');
  if (frame === 'M') next.setUTCMonth(next.getUTCMonth() + 1, 1);
  else next.setUTCDate(next.getUTCDate() + (7 - (next.getUTCDay() + 6) % 7));
  return moscowTimeToUnixSeconds(next.toISOString().slice(0, 10) + ' 00:00:00');
}

export function remainingCandleSeconds(begin: number, end: number, session: CandleSession, now: number): number {
  if (now < begin * 1000 || now >= end * 1000 || moexClosure(session.updatedAt, session.closed, now)) return 0;
  if (session.lastMinute !== undefined && getMoscowDate(new Date(session.lastMinute * 1000)) !== getMoscowDate(new Date(now))) return 0;
  return Math.ceil((end * 1000 - now) / 1000);
}

export function formatCandleCountdown(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  const part = (value: number) => String(value).padStart(2, '0');
  const clock = `${part(hours)}:${part(minutes)}:${part(seconds % 60)}`;
  return days ? `${days}д ${clock}` : clock;
}
