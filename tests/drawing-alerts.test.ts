import { expect, test } from 'bun:test';
import { alertPrice, checkAlert } from '../src/drawings/alert-rules';
import { createDrawing } from '../src/drawings/model';

const candle = (time: number, low: number, high: number, close = high) =>
  ({ time, low, high, open: low, close, volume: 100 });

test('Горизонтальный сигнал обнаруживает касание фитилём и скачок через уровень', () => {
  const line = createDrawing('horizontal-line', [{ time: 0, price: 100 }]);
  expect(checkAlert(line, candle(60, 90, 100, 95))).toEqual({ time: 60, price: 100 });
  expect(checkAlert(line, candle(120, 101, 110), candle(60, 90, 99))).toEqual({ time: 120, price: 100 });
  expect(checkAlert(line, candle(120, 101, 110), candle(60, 101, 109))).toBeUndefined();
});

test('Трендовое оповещение учитывает линию во времени и её продолжение в обеих ориентациях рисования', () => {
  const points = [{ time: 60, price: 100 }, { time: 180, price: 110 }];
  for (const anchors of [points, [...points].reverse()]) {
    const line = createDrawing('trend-line', anchors);
    expect(alertPrice(line, 120)).toBe(105);
    expect(checkAlert(line, candle(0, 85, 110))).toBeUndefined();
    expect(checkAlert(line, candle(240, 114, 116))).toEqual({ time: 240, price: 115 });
    expect(checkAlert(line, candle(240, 109, 114))).toBeUndefined();
  }
});
