import { expect, test } from 'bun:test';
import { createDrawing } from '../src/drawings/model';
import { fibonacciLevels, parseLevels } from '../src/drawings/fibonacci';

test('Уровни Фибоначчи сохраняются отдельно и поддерживают старые рисунки', () => {
  const points = [{ time: 1, price: 1 }, { time: 2, price: 2 }];
  const correction = createDrawing('fib-retracement', points);
  const extension = createDrawing('fib-extension', [...points, { time: 3, price: 1 }]);
  expect(fibonacciLevels(correction)).toContain(5.618);
  expect(fibonacciLevels(extension)).toContain(5.618);
  expect(fibonacciLevels({ ...correction, levels: [-0.5, 0, 3.14] })).toEqual([-0.5, 0, 3.14]);
  expect(fibonacciLevels(extension)).toContain(0.618);
});

test('Разбор пользовательских уровней проверяет ввод и убирает повторы', () => {
  expect(parseLevels('1,618\n-0.5;1.618\n0')).toEqual([-0.5, 0, 1.618]);
  expect(parseLevels('1\nошибка')).toBeUndefined();
  expect(parseLevels('')).toBeUndefined();
  expect(parseLevels('Infinity')).toBeUndefined();
});
