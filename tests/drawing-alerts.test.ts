import { expect, test } from 'bun:test';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { createProjection } from '../src/drawings/geometry';
import { projectShape } from '../src/drawings/shapes';
import { alertCursor, alertPrice, checkAlert, supportsAlert } from '../src/drawings/alert-rules';
import { createDrawing } from '../src/drawings/model';

const candle = (time: number, low: number, high: number, close = high) =>
  ({ time, low, high, open: low, close, volume: 100 });

test('Горизонтальный сигнал обнаруживает касание фитилём и скачок через уровень', () => {
  const line = createDrawing('horizontal-line', [{ time: 0, price: 100 }]);
  expect(checkAlert(line, candle(60, 90, 100, 95))).toEqual({ time: 60, price: 100 });
  expect(checkAlert(line, candle(120, 101, 110), candle(60, 90, 99))).toEqual({ time: 120, price: 100 });
  expect(checkAlert(line, candle(120, 101, 110), candle(60, 101, 109))).toBeUndefined();
});

test('Включение оповещения сохраняет отрезок любой ориентации на графике с перерывом торгов', () => {
  const projection = createProjection(
    { timeScale: () => ({ logicalToCoordinate: (index: number) => 40 * index }), paneSize: () => ({ width: 400, height: 300 }) } as unknown as IChartApi,
    { priceToCoordinate: (price: number) => 300 - price } as ISeriesApi<'Candlestick'>,
  );
  projection.setData([candle(60, 90, 100), candle(3600, 91, 110), candle(3660, 95, 110)], '1m');
  const transform = projection.transform()!;
  const first = { time: 60, price: 100 };
  const alert = { enabled: true, activation: 'test', since: 0 };
  for (const second of [{ time: 3660, price: 120 }, { time: 3660, price: 100 }, { time: 60, price: 120 }]) {
    const line = createDrawing('trend-line', [first, second]);
    expect(supportsAlert(line)).toBe(true);
    const original = projectShape(line, transform);
    expect(original?.path).toHaveLength(2);
    expect(projectShape({ ...line, alert }, transform)?.path).toEqual(original?.path);
    expect(projectShape({ ...line, alert: { ...alert, enabled: false } }, transform)?.path).toEqual(original?.path);
  }
});

test('Сигнал наклонного отрезка использует шкалу графика и заканчивается в последней точке', () => {
  const points = [{ time: 60, price: 100 }, { time: 3660, price: 120 }];
  const scale = (time: number) => time <= 3600 ? (time - 60) / 3540 : 1 + (time - 3600) / 60;
  for (const anchors of [points, [...points].reverse()]) {
    const line = createDrawing('trend-line', anchors);
    expect(alertPrice(line, 3600, scale)).toBe(110);
    expect(checkAlert(line, candle(3600, 109, 111), undefined, scale)).toEqual({ time: 3600, price: 110 });
    expect(checkAlert(line, candle(0, 95, 130))).toBeUndefined();
    expect(checkAlert(line, candle(3720, 95, 130), candle(3660, 85, 95))).toBeUndefined();
  }
});

test('Вертикальный отрезок срабатывает в своей минуте в пределах цен между точками', () => {
  const line = createDrawing('trend-line', [{ time: 90, price: 100 }, { time: 90, price: 110 }]);
  expect(checkAlert(line, candle(60, 85, 105))).toEqual({ time: 60, price: 100 });
  expect(checkAlert(line, candle(60, 85, 99))).toBeUndefined();
  expect(checkAlert(line, candle(120, 85, 105))).toBeUndefined();
});

test('Задержанные свечи проверяются после последней увиденной минуты, включая сохранённые оповещения', () => {
  const legacy = { enabled: true, activation: 'test', since: 3600 };
  expect(alertCursor({ ...legacy, afterMinute: 1560 }, 1620)).toBe(1560);
  expect(alertCursor({ ...legacy, afterMinute: null }, 1620)).toBe(1620);
  expect(alertCursor(legacy, 1620)).toBe(1620);
  expect(alertCursor(legacy, 3660)).toBe(3540);
  expect(alertCursor(legacy, 3660, 1620)).toBe(1620);
});
