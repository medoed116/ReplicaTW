import type { Drawing } from './model';

const correction = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2, 2.618, 3.618, 4.236, 4.618, 5, 5.618];
const extension = [0, 0.618, 1, 1.272, 1.618, 2, 2.618, 3.618, 4.236, 4.618, 5, 5.618];

export function isFibonacci(drawing: Drawing): boolean {
  return drawing.type === 'fib-retracement' || drawing.type === 'fib-extension';
}

export function fibonacciLevels(drawing: Drawing): readonly number[] {
  return drawing.levels ?? (drawing.type === 'fib-extension' ? extension : correction);
}

export function parseLevels(text: string): number[] | undefined {
  const entries = text.split(/[;\n]+/).map(value => value.trim()).filter(Boolean);
  if (!entries.length || entries.length > 100) return;
  const numbers = entries.map(value => {
    const normalized = value.replace(',', '.');
    return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized) ? Number(normalized) : NaN;
  });
  if (numbers.some(number => !Number.isFinite(number) || Math.abs(number) > 1000)) return;
  return [...new Set(numbers)].sort((a, b) => a - b);
}
