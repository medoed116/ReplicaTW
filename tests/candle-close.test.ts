import { expect, test } from 'bun:test';
import { candleCloseTime, formatCandleCountdown, remainingCandleSeconds } from '../src/data/candle-close';
import type { Timeframe } from '../src/data/instruments';

const msk = (date: string) => Date.parse(`${date}+03:00`) / 1000;
const at = (clock: string) => msk(`2026-12-03T${clock}:00`);

test('Внутридневные таймеры совпадают с границами свечей и концом торговой сессии', () => {
  const cases: [Timeframe, string, string][] = [
    ['1m', '18:23', '18:24'], ['5m', '18:20', '18:25'], ['10m', '18:20', '18:30'],
    ['15m', '18:15', '18:30'], ['30m', '18:30', '19:00'], ['1h', '18:00', '19:00'],
    ['3h', '18:00', '21:00'], ['4h', '16:00', '20:00'], ['4h', '20:00', '23:50'],
  ];
  for (const [frame, start, close] of cases) expect(candleCloseTime(at(start), frame)).toBe(at(close));
  expect(candleCloseTime(msk('2026-12-05T18:00:00'), '3h')).toBe(msk('2026-12-05T19:00:00'));
});

test('День заканчивается сессией, неделя и месяц используют календарь МСК', () => {
  expect(candleCloseTime(at('00:00'), 'D')).toBe(at('23:50'));
  expect(candleCloseTime(msk('2026-12-06T00:00:00'), 'D')).toBe(msk('2026-12-06T19:00:00'));
  expect(candleCloseTime(msk('2026-11-30T00:00:00'), 'W')).toBe(msk('2026-12-07T00:00:00'));
  expect(candleCloseTime(msk('2026-12-01T00:00:00'), 'M')).toBe(msk('2027-01-01T00:00:00'));
  expect(candleCloseTime(msk('2028-02-01T00:00:00'), 'M')).toBe(msk('2028-03-01T00:00:00'));
});

test('Таймер исчезает ровно на границе свечи и при закрытой сессии', () => {
  const begin = at('18:15'), close = candleCloseTime(begin, '15m');
  const snapshot = { updatedAt: '2026-12-03T15:20:00Z', lastMinute: at('18:20') };
  expect(remainingCandleSeconds(begin, close, snapshot, (close - 1) * 1000 + 950)).toBe(1);
  expect(remainingCandleSeconds(begin, close, snapshot, close * 1000)).toBe(0);
  expect(remainingCandleSeconds(begin, close, snapshot, (begin - 1) * 1000)).toBe(0);
  expect(remainingCandleSeconds(begin, close, { ...snapshot, closed: true }, at('18:21') * 1000)).toBe(0);
  const week = msk('2026-11-30T00:00:00');
  expect(remainingCandleSeconds(week, candleCloseTime(week, 'W'), snapshot, at('23:50') * 1000)).toBe(0);
  expect(remainingCandleSeconds(week, candleCloseTime(week, 'W'), snapshot, msk('2026-12-04T08:00:00') * 1000)).toBe(0);
});

test('Обратный отсчёт показывает часы, минуты, секунды и дни для длинных интервалов', () => {
  expect(formatCandleCountdown(65)).toBe('00:01:05');
  expect(formatCandleCountdown(19320)).toBe('05:22:00');
  expect(formatCandleCountdown(2 * 86400 + 19320)).toBe('2д 05:22:00');
});
