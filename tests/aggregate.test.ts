import { expect, test } from 'bun:test';
import { aggregateCandles } from '../src/data/aggregate';

const at = (clock: string, day = '02') => Date.parse(`2026-12-${day}T${clock}:00+03:00`) / 1000;
const makeBar = (time: number, price: number, volume: number) => ({
  time, open: price, high: price + 2, low: price - 1, close: price + 1, volume,
});

test('Минуты на границе попадают только в следующий интервал, объём сохраняется', () => {
  const minutes = [makeBar(at('18:59'), 10, 2), makeBar(at('19:00'), 12, 5),
    makeBar(at('19:04'), 15, 3), makeBar(at('19:05'), 11, 7), makeBar(at('19:15'), 17, 11)];
  const cases = [
    ['5m', 5, ['18:55', '19:00', '19:05', '19:15']],
    ['10m', 10, ['18:50', '19:00', '19:10']],
    ['15m', 15, ['18:45', '19:00', '19:15']],
    ['30m', 30, ['18:30', '19:00']],
    ['1h', 60, ['18:00', '19:00']],
  ] as const;
  for (const [frame, width, starts] of cases) {
    const grouped = aggregateCandles(minutes, frame);
    expect(grouped.map(bar => bar.time)).toEqual(starts.map(clock => at(clock)));
    for (const minute of minutes) {
      expect(grouped.filter(bar => minute.time >= bar.time && minute.time < bar.time + width * 60)).toHaveLength(1);
    }
    expect(grouped.reduce((sum, bar) => sum + bar.volume, 0)).toBe(28);
  }
  expect(aggregateCandles(minutes, '15m')[1]).toEqual({ time: at('19:00'),
    open: 12, high: 17, low: 10, close: 12, volume: 15 });
});

test('Группировка 3h и 4h по-прежнему отсчитывается с московской полуночи', () => {
  const hours = [makeBar(at('20:00'), 10, 2), makeBar(at('23:00'), 12, 5), makeBar(at('00:00', '03'), 15, 3)];
  expect(aggregateCandles(hours, '3h').map(bar => [bar.time, bar.volume]))
    .toEqual([[at('18:00'), 2], [at('21:00'), 5], [at('00:00', '03'), 3]]);
  expect(aggregateCandles(hours, '4h').map(bar => [bar.time, bar.volume]))
    .toEqual([[at('20:00'), 7], [at('00:00', '03'), 3]]);
});
