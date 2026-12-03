import { expect, test } from 'bun:test';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { createProjection } from '../src/drawings/geometry';
import { createDrawing } from '../src/drawings/model';
import type { DrawingPoint, DrawingTool } from '../src/drawings/model';
import { pickShape, projectShape, translateDrawing } from '../src/drawings/shapes';
import { validAnchors } from '../src/drawings/placement';

const friday = Date.UTC(2026, 10, 27, 15) / 1000;
const monday = friday + 3 * 86400;
const times = [friday, friday + 3600, monday, monday + 3600];
const bars = times.map(time => ({ time, open: 50, high: 90, low: 30, close: 65, volume: 10 }));
const chart = {
  timeScale: () => ({ logicalToCoordinate: (logical: number) => logical * 20 }),
  paneSize: () => ({ width: 320, height: 300 }),
} as unknown as IChartApi;
const series = {
  priceToCoordinate: (price: number) => 300 - price * 2,
  coordinateToPrice: (y: number) => (300 - y) / 2,
} as unknown as ISeriesApi<'Candlestick'>;
const projection = createProjection(chart, series);
projection.setData(bars, '1h');
const transform = projection.transform()!;
const point = (index: number, price: number): DrawingPoint => ({ time: times[index], price });
function shape(type: Exclude<DrawingTool, 'text-note'>, ...points: DrawingPoint[]) {
  return projectShape(createDrawing(type, points), transform)!;
}

test('Коррекция идёт от конца движения, расширение отсчитывается от третьей точки', () => {
  for (const sign of [-1, 1]) {
    const a = point(0, 70), b = point(1, 70 + sign * 20), c = point(2, 70 + sign * 8);
    const retrace = shape('fib-retracement', a, b).overlay!;
    const extension = shape('fib-extension', a, b, c).overlay!;
    const priceAt = (y: number) => series.coordinateToPrice(y);
    expect(priceAt(retrace.labels[0].point.y)).toBeCloseTo(b.price);
    expect(priceAt(retrace.labels[4].point.y)).toBeCloseTo(b.price - sign * 20 * 0.618);
    expect(priceAt(retrace.labels.at(-1)!.point.y)).toBeCloseTo(a.price);
    expect(priceAt(extension.labels[0].point.y)).toBeCloseTo(c.price);
    expect(priceAt(extension.labels[4].point.y)).toBeCloseTo(c.price + sign * 20 * 1.618);
  }
});

test('Канал сохраняет параллельность и проходит через третью точку', () => {
  const a = point(0, 60), b = point(1, 70), c = point(3, 105);
  const [base, parallel] = shape('channel', a, b, c).overlay!.strokes;
  expect(base[1].y - base[0].y).toBeCloseTo(parallel[1].y - parallel[0].y);
  expect(parallel[1]).toEqual(transform.point(c)!);
  expect(validAnchors('channel', [a, b, point(2, 80)], transform)).toBe(false);
});

test('Линейка считает шаги между свечами через выходные и учитывает направление цены', () => {
  const ruler = shape('ruler', point(2, 80), point(0, 60)).overlay!;
  expect(ruler.labels[0].text).toBe('Δ -20 · -25 % · Свечей 2');
  expect(transform.candleSpan(friday, friday)).toEqual({ count: 0, estimated: false });
  expect(transform.candleSpan(monday, monday + 7200)).toEqual({ count: 2, estimated: true });
  expect(shape('ruler', point(0, 0), point(2, 60)).overlay!.labels[0].text).toContain('—');
});

test('Подписи Фибоначчи и линейки используют шаг цены без изменения координат', () => {
  const projected = createProjection(chart, series);
  projected.setData(bars, '1h');
  projected.setTicker('IRUS.P');
  const moscowIndex = projected.transform()!;
  const first = point(0, 2396.0334);
  const second = point(1, 2396.49);
  const fib = projectShape(createDrawing('fib-retracement', [first, second]), moscowIndex)!.overlay!;
  expect(fib.labels.at(-1)!.text).toBe('1 · 2\u00a0396');
  expect(fib.labels.at(-1)!.point.y).toBe(series.priceToCoordinate(first.price)!);
  const ruler = createDrawing('ruler', [first, second]);
  expect(projectShape(ruler, moscowIndex)!.overlay!.labels[0].text).toContain('Δ +0,5');

  projected.setTicker('USDRUB.P');
  expect(projectShape(ruler, projected.transform()!)!.overlay!.labels[0].text).toContain('Δ +0,46');
});

test('Длинная и короткая позиции различают риск и прибыль, защищают стоп при переносе', () => {
  for (const sign of [1, -1]) {
    const type = sign === 1 ? 'long-position' : 'short-position';
    const points = [point(0, 60), point(1, 60 + sign * 20), point(2, 60 - sign * 10)];
    expect(validAnchors(type, points, transform)).toBe(true);
    expect(validAnchors(type, [points[0], points[2], points[1]], transform)).toBe(false);
    const position = shape(type, ...points);
    expect(position.overlay!.labels[0].text).toContain('П/Р 2');
    expect(position.overlay!.fills.length).toBe(2);
    expect(translateDrawing({ shape: position, handle: 2 }, transform, 0, -sign * 40)).toBe(position.drawing);
  }
});

test('Слабый магнит выбирает OHLC в пределах 14 пикселей', () => {
  for (const price of [50, 90, 30, 65]) {
    const pixel = { x: 42, y: 300 - price * 2 + 3 };
    expect(transform.unproject(pixel, 'weak')).toEqual(point(2, price));
    expect(transform.unproject(pixel, 'off')).not.toEqual(point(2, price));
  }
  for (const pixel of [{ x: 42, y: 20 }, { x: 120, y: 200 }]) {
    expect(transform.unproject(pixel, 'weak')).toEqual(transform.unproject(pixel));
  }
  const line = shape('trend-line', point(0, 50), point(1, 65));
  const moved = translateDrawing({ shape: line, handle: 1 }, transform, 22, -47, 'weak');
  expect(moved.points).toEqual([line.drawing.points[0], point(2, 90)]);
});

test('Сильный магнит привязывает точку к OHLC той же свечи при любом расстоянии по цене', () => {
  const x = 42;
  expect(transform.unproject({ x, y: 286 }, 'strong')).toEqual(point(2, 30));
  expect(transform.unproject({ x, y: 20 }, 'strong')).toEqual(point(2, 90));
  for (const price of [50, 90, 30, 65]) {
    expect(transform.unproject({ x, y: 300 - price * 2 + 4 }, 'strong')).toEqual(point(2, price));
  }
  expect(transform.unproject({ x, y: 106 }, 'weak')).toEqual(point(2, 90));
  expect(transform.unproject({ x, y: 105 }, 'weak')).toEqual(transform.unproject({ x, y: 105 }));
  for (const pixel of [{ x: -20, y: 240 }, { x: 100, y: 120 }]) {
    expect(transform.unproject(pixel, 'strong')).toEqual(transform.unproject(pixel, 'off'));
  }
  const line = shape('trend-line', point(0, 50), point(1, 65));
  const handle = { shape: line, handle: 1 };
  expect(translateDrawing(handle, transform, 22, -110, 'strong').points[1]).toEqual(point(2, 90));
  expect(translateDrawing(handle, transform, 22, -110, 'weak').points[1]).not.toEqual(point(2, 90));
  expect(translateDrawing({ shape: line }, transform, 2, 19, 'strong').points)
    .toEqual(translateDrawing({ shape: line }, transform, 2, 19, 'off').points);
});

test('Ручку можно взять первым касанием, при выходе за график точка остаётся на границе', () => {
  const line = shape('trend-line', point(0, 50), point(1, 65));
  const end = line.anchors[1];
  const target = pickShape([line.drawing], undefined, { x: end.x + 9, y: end.y }, transform);
  expect(target?.handle).toBe(1);
  const moved = translateDrawing(target!, transform, 400, -400);
  expect(moved.points[0]).toEqual(line.drawing.points[0]);
  const pixel = transform.point(moved.points[1])!;
  expect(pixel.x).toBeCloseTo(transform.size.width - 1);
  expect(pixel.y).toBeCloseTo(0);
});
