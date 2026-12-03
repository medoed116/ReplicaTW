import { expect, test } from 'bun:test';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { createProjection } from '../src/drawings/geometry';
import { createDrawing } from '../src/drawings/model';
import { steps, validAnchors } from '../src/drawings/placement';
import { pickShape, projectShape, translateDrawing } from '../src/drawings/shapes';
import { calculateVolumeProfile } from '../src/drawings/volume-profile';

const friday = Date.UTC(2026, 10, 27, 15) / 1000;
const monday = friday + 3 * 86400;
const bars = [friday, friday + 3600, ...Array.from({ length: 8 }, (_, i) => monday + i * 3600)]
  .map((time, i) => ({ time, open: 80, high: 85, low: 80, close: 85, volume: 10 * (i + 1) }));
const chart = {
  timeScale: () => ({ logicalToCoordinate: (logical: number) => 20 + logical * 25 }),
  paneSize: () => ({ width: 320, height: 300 }),
} as unknown as IChartApi;
const series = {
  priceToCoordinate: (price: number) => 200 - price,
  coordinateToPrice: (y: number) => 200 - y,
} as unknown as ISeriesApi<'Candlestick'>;
const projection = createProjection(chart, series);
projection.setData(bars, '1h');
projection.setTicker('IRUS.P');
const transform = projection.transform()!;
const point = (index: number, price: number) => ({ time: bars[index].time, price });

test('Линия с данными показывает шаг цены, свечи без выходных, календарную длительность и угол', () => {
  const drawing = createDrawing('info-line', [point(0, 80), point(2, 90)]);
  const shape = projectShape(drawing, transform)!;
  expect(shape.overlay?.labels.map(label => label.text)).toEqual(['Δ +10 · +12,5 % · +20 тиков', '2 свеч. · 3 д · +11,31°']);
  const target = pickShape([drawing], drawing.id, shape.anchors[1], transform)!;
  const moved = translateDrawing(target, transform, 25, -5);
  expect(moved.points).toEqual([point(0, 80), point(3, 95)]);
  expect(projectShape(moved, transform)?.overlay?.labels[0].text).toBe('Δ +15 · +18,75 % · +30 тиков');
});

test('Медиана вил проходит через середину двух разворотов, зубцы ей параллельны', () => {
  const points = [point(0, 80), point(2, 105), point(4, 85)];
  const shape = projectShape(createDrawing('pitchfork', points), transform)!;
  const [a, b, c] = shape.anchors;
  const medianSlope = ((b.y + c.y) / 2 - a.y) / ((b.x + c.x) / 2 - a.x);
  expect(shape.overlay?.strokes.slice(0, 3).map(line => line[0])).toEqual([a, b, c]);
  for (const [start, end] of shape.overlay!.strokes.slice(0, 3)) {
    expect((end.y - start.y) / (end.x - start.x)).toBeCloseTo(medianSlope, 10);
  }
  expect(validAnchors('pitchfork', [point(0, 90), point(2, 90), point(4, 90)], transform)).toBe(false);
});

test('Пять моделей Эллиотта сохраняют начальную точку и нужные подписи вершин', () => {
  const models = {
    'elliott-impulse': ['0', '1', '2', '3', '4', '5'],
    'elliott-correction': ['A', 'B', 'C'],
    'elliott-triangle': ['A', 'B', 'C', 'D', 'E'],
    'elliott-double': ['W', 'X', 'Y'],
    'elliott-triple': ['W', 'X', 'Y', 'X', 'Z'],
  } as const;
  for (const tool of Object.keys(models) as (keyof typeof models)[]) {
    const points = Array.from({ length: steps[tool].length }, (_, i) => point(i, i % 2 ? 85 : 80));
    expect(validAnchors(tool, points)).toBe(true);
    const shape = projectShape(createDrawing(tool, points), transform)!;
    expect(shape.overlay?.strokes[0]).toHaveLength(models[tool].length + Number(tool !== 'elliott-impulse'));
    expect(shape.overlay?.labels.map(label => label.text)).toEqual([...models[tool]]);
    expect(validAnchors(tool, [...points].reverse())).toBe(false);
  }
});

test('Профиль сохраняет весь объём, включает обе границы и считает POC и зону стоимости', () => {
  const input = [
    { ...bars[0], low: 80, high: 84, volume: 12 },
    { ...bars[1], low: 81.5, high: 81.5, volume: 8 },
  ];
  const profile = calculateVolumeProfile(input, 1)!;
  expect(profile.bins).toEqual([3, 11, 3, 3]);
  expect(profile.volume).toBe(20);
  expect(profile.poc).toBe(1);
  expect([profile.bottom, profile.top]).toEqual([0, 1]);
  expect(calculateVolumeProfile([input[1]], 1)?.bins).toEqual([8]);
  expect(calculateVolumeProfile([{ ...input[0], volume: 0 }], 1)).toBeUndefined();
  const drawing = createDrawing('range-volume', [point(4, 82), point(2, 83)]);
  const overlay = projectShape(drawing, transform)?.overlay;
  expect(overlay?.labels.map(label => label.text)).toContain('Объём 120');
  expect(overlay?.fills.length).toBeGreaterThan(1);
});
