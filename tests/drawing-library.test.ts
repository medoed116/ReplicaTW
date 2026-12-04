import { expect, test } from 'bun:test';
import { inputTime, moscowInput } from '../src/drawings/coordinates';
import { alertPrice, checkAlert } from '../src/drawings/alert-rules';
import { figureOverlay } from '../src/drawings/figure-overlay';
import { createDrawing } from '../src/drawings/model';
import { waveOverlay } from '../src/drawings/elliott';

const points = [{ time: 120, price: 10 }, { time: 240, price: 20 }];
const pixels = [{ x: 4, y: 6 }, { x: 10, y: 14 }, { x: 3, y: 13 }];
test('Редактор принимает секунды МСК, в том числе при смене даты', () => {
  const time = Date.parse('2026-12-04T22:10:29Z') / 1000;
  expect(moscowInput(time)).toBe('2026-12-05T01:10:29');
  expect(inputTime(moscowInput(time))).toBe(time);
});

test('Луч в обоих направлениях и удлинённая линия учитывают именно изображённый диапазон', () => {
  for (const [anchors, direction] of [[points, 1], [[...points].reverse(), -1]] as const) {
    const ray = createDrawing('ray', anchors);
    expect(alertPrice(ray, direction > 0 ? 360 : 0)).toBe(direction > 0 ? 30 : 0);
    expect(alertPrice(ray, direction > 0 ? 0 : 360)).toBeUndefined();
    const line = createDrawing('extended-line', anchors);
    expect(alertPrice(line, 0)).toBe(0);
    expect(alertPrice(line, 360)).toBe(30);
    const trend = { ...createDrawing('trend-line', anchors), extendEnd: true };
    expect(alertPrice(trend, 0)).toBe(alertPrice(ray, 0));
    expect(alertPrice(trend, 360)).toBe(alertPrice(ray, 360));
  }
  const level = createDrawing('horizontal-ray', [points[0]]);
  expect(alertPrice(level, 119)).toBeUndefined();
  expect(alertPrice(level, 120)).toBe(10);
  const bar = { time: 120, low: 1, high: 3, open: 2, close: 2, volume: 1 };
  expect(checkAlert(createDrawing('vertical-line', [points[0]]), bar)).toEqual({ time: 120, price: 2 });
});

test('Вращающийся прямоугольник имеет прямые углы, эллипс проходит через концы оси', () => {
  const shape = (type: 'rotated-rectangle' | 'ellipse') => figureOverlay(createDrawing(type, []), pixels).strokes[0];
  const [a,b,c,d,end] = shape('rotated-rectangle');
  expect(a).toEqual(end);
  expect((b.x-a.x)*(d.x-a.x)+(b.y-a.y)*(d.y-a.y)).toBeCloseTo(0);
  expect(c.x-b.x).toBeCloseTo(d.x-a.x);
  const ellipse = shape('ellipse');
  expect(ellipse[0]).toEqual(pixels[1]);
  expect(ellipse[48].x).toBeCloseTo(pixels[0].x);
  expect(ellipse[48].y).toBeCloseTo(pixels[0].y);
});

test('Минуэт меняет подписи волн, сохраняя опорные точки и пустое начало', () => {
  const output = waveOverlay('elliott-impulse', pixels, 10);
  expect(output.labels.map(item => item.text)).toEqual(['(i)', '(ii)']);
  expect(output.strokes[0]).toEqual(pixels);
  expect(waveOverlay('elliott-correction', pixels, 10).labels.map(item => item.text)).toEqual(['(a)', '(b)']);
});


test('Канал срабатывает на каждой из границ и пропускает свечу внутри канала', () => {
  const channel = createDrawing('channel', [{ time: 60, price: 10 }, { time: 240, price: 10 }, { time: 180, price: 30 }]);
  const candle = (price: number) => ({ time: 120, open: price, high: price, low: price, close: price, volume: 1 });
  expect(checkAlert(channel, candle(10))?.price).toBe(10);
  expect(checkAlert(channel, candle(30))?.price).toBe(30);
  expect(checkAlert(channel, candle(20))).toBeUndefined();
});
