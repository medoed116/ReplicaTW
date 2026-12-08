import { test, expect } from 'bun:test';
import { findDivergences } from '../src/chart/ao-divergence';

const candles = (values: number[], side: 'low' | 'high') => values.map((value, i) => ({
  time: i * 60, open: value, high: side === 'high' ? value : value + 1,
  low: side === 'low' ? value : value - 1, close: value, volume: 1,
}));
const ao = (values: number[]) => values.map((value, i) => ({ time: i * 60, value }));

test('AO: бычья и медвежья дивергенции', () => {
  const bull = findDivergences(candles([5, 2, 5, 1, 5], 'low'), ao([5, -3, 5, -2, 5]), 1);
  expect(bull).toEqual([{ kind: 'bullish', price: [{ time: 60, value: 2 }, { time: 180, value: 1 }],
    ao: [{ time: 60, value: -3 }, { time: 180, value: -2 }] }]);
  const bear = findDivergences(candles([1, 5, 1, 6, 1], 'high'), ao([0, 3, 0, 2, 0]), 1);
  expect(bear).toEqual([{ kind: 'bearish', price: [{ time: 60, value: 5 }, { time: 180, value: 6 }],
    ao: [{ time: 60, value: 3 }, { time: 180, value: 2 }] }]);
});

test('Дивергенция RSI: находит бычье расхождение цены и RSI', () => {
  const result = findDivergences(candles([5, 2, 5, 1, 5], 'low'), ao([50, 28, 50, 36, 50]), 1);
  expect(result).toEqual([{ kind: 'bullish', price: [{ time: 60, value: 2 }, { time: 180, value: 1 }],
    ao: [{ time: 60, value: 28 }, { time: 180, value: 36 }] }]);
});
