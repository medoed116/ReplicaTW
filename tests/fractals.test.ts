import { test, expect } from 'bun:test';
import { fractals } from '../src/chart/williams';

test('Верхние фракталы направлены вверх, нижние — вниз', () => {
  const candles = [
    [3, 1], [4, 2], [8, 0], [5, 2], [4, 3],
  ].map(([high, low], index) => ({
    time: index * 60,
    open: (high + low) / 2,
    high,
    low,
    close: (high + low) / 2,
    volume: 1,
  }));

  expect(fractals(candles)).toEqual([
    { time: 120, position: 'aboveBar', color: '#ef7083', shape: 'arrowUp' },
    { time: 120, position: 'belowBar', color: '#36c8a5', shape: 'arrowDown' },
  ]);
});
