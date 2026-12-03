import { expect, test } from 'bun:test';
import { parseTradeJson } from '../src/data/moex';
import { tradeAccumulator } from '../scripts/market-trades';
import { groupTape, priceBins } from '../src/data/footprint';

test('Сделки учитываются однократно по цене, стороне, минуте МСК и границам бара', () => {
  const columns = ['TRADENO', 'SYSTIME', 'TRADETIME', 'PRICE', 'QUANTITY', 'BUYSELL'];
  const data = [
    [1, '2026-12-03 00:00:01', '23:59:59', 50, 8, 'B'],
    [2, '2026-12-03 00:00:04', '00:00:01', 50, 3, 'S'],
    [3, '2026-12-03 00:00:04', '00:00:02', 50, 5, null],
    [4, '2026-12-03 00:01:20', '00:01:20', 50.5, 7, 'B'],
  ];
  const acc = tradeAccumulator();
  acc.add({ columns, data });
  acc.add({ columns, data: data.slice(1) });
  const midnight = Date.parse('2026-12-03T00:00:00+03:00') / 1000;
  expect(acc.count()).toBe(4);
  expect(acc.levels()).toEqual([[midnight-60,50,0,8,0], [midnight,50,3,0,5], [midnight+60,50.5,0,7,0]]);
  const bars = groupTape(acc.levels(), '4h');
  expect(bars.size).toBe(2);
  expect([...priceBins(bars.get(midnight)!, 0.5, 2).values()]).toEqual([[50,3,7,5]]);
  expect(groupTape(acc.levels(), 'D').get(midnight)).toEqual(bars.get(midnight));
});

test('Исходное торговое время имеет приоритет над датой обработки', () => {
  const acc = tradeAccumulator();
  acc.add({ columns: ['TRADENO', 'TRADEDATE', 'TRADETIME', 'PRICE', 'QUANTITY'],
    data: [[1, '2026-12-01', '16:10:55', 10, 2]] });
  expect(acc.levels()).toEqual([[Date.parse('2026-12-01T16:10:00+03:00') / 1000, 10, 0, 0, 2]]);
});

test('Соседние длинные номера MOEX сохраняют точность', () => {
  expect(parseTradeJson('[[9007199254740992,9007199254740993,"TRADENO",2.55]]'))
    .toEqual([['9007199254740992', '9007199254740993', 'TRADENO', 2.55]]);
});
